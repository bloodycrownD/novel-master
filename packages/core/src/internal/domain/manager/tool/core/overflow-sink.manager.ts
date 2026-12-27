/**
 * 超预算工具输出落盘（OverflowSink）：输出超过 `TOOL_OUTPUT_MAX_BYTES`（50KB）
 * 时把截断前的全文写入会话 workplace 的 tmp 段（参与回滚），返回 `{savedPath, message}`；
 * 另提供整文件 write 成功后 upsert `file_cache` `full:{path}` 的共用动作。
 */

import type { VfsManager } from "@/internal/domain/manager/vfs/vfs.manager.js";
import { FileCacheCodec } from "@/internal/domain/component/session-kkv/file-cache-codec.js";
import { VfsRoots } from "@/api/model/vfs/vfs-roots.js";
import type { Result } from "@/api/common/errors/result.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Encoding } from "@/api/common/util/encoding.js";
import { Json } from "@/api/common/util/json.js";
import { Text } from "@/api/common/util/text.js";
import { Path } from "@/api/common/util/path.js";
import { assert } from "@/api/common/util/assert.js";
import { TOOL_OUTPUT_MAX_BYTES } from "../../../model/tool/tool-output-limits.js";
import { LogFactory } from "@/api/common/log/log-factory.js";

/** 落盘用的 VFS 写窄切片。 */
type OverflowSinkVfs = Pick<VfsManager, "write">;

const log = LogFactory.create("tool.overflow-sink");

/** file_cache 写切片（fileCacheRepository 行的结构窄型；上下文里不引仓储端口类型）。 */
export type FileCacheWriteSlice = {
    set(sessionId: string, key: string, value: string): Promise<Result<void, AppError>>;
};

/** sink 与写后配套动作读取的运行时上下文切片（`BuiltinToolContext` 的窄化）。 */
export interface OverflowSinkContext {
    readonly projectId: string;
    readonly sessionId: string;
    readonly vfs: OverflowSinkVfs;
    /** 可选：落盘 / write 成功后 upsert `file_cache` `full:{path}`。 */
    readonly fileCache?: FileCacheWriteSlice;
}

/** 落盘子目录段（会话 workplace 根下的相对段；绝对落点由 sink 内拼装）。 */
const OVERFLOW_SINK_DIR = "/tmp";

/** 非 JSON 落盘内容的折行宽度（字符）；50KB 一页约可读 150 行。 */
const OVERFLOW_SINK_LINE_WIDTH = 300;

/** `OverflowSink.sink` 入参。 */
export interface SinkOversizedInput {
    /** 调用方工具名（文件名前缀，如 "curl" / "search"）。 */
    readonly tool: string;
    /** 截断前的完整输出正文（不做截断；落盘时 JSON 加缩进、其余按行宽 300 折行）。 */
    readonly content: string;
    /** 输出内容的 content-type（用于扩展名映射；缺省按 txt）。 */
    readonly contentType: string;
}

/** `OverflowSink.sink` 返回值。 */
export interface OversizedSinkResult {
    /** 落盘绝对路径（如 `/projects/{pid}/sessions/{sid}/workplace/tmp/curl-20260906-1f2e.html`）。 */
    readonly savedPath: string;
    /** 给模型看的落盘说明（含 read 读取指引）。 */
    readonly message: string;
}

export const OverflowSink = {
    /**
     * 把超预算输出全文落盘到会话 workplace 的 tmp 段，返回 `{savedPath, message}`。
     * `vfs.write` 抛错时交给调用方降级；落盘成功后的 `file_cache` upsert 失败只吞错记 debug。
     */
    sink: async (ctx: OverflowSinkContext, input: SinkOversizedInput): Promise<OversizedSinkResult> => {
        const rand4 = Math.floor(Math.random() * 0x10000).toString(16).padStart(4, "0");
        const now = new Date();
        const month = String(now.getMonth() + 1).padStart(2, "0");
        const day = String(now.getDate()).padStart(2, "0");
        const sinkRoot = Path.join(VfsRoots.sessionWorkplace(ctx.projectId, ctx.sessionId), OVERFLOW_SINK_DIR);
        // 根与 OVERFLOW_SINK_DIR 都是受控常量：join 失败属编程错误，走断言通道。
        assert(sinkRoot.ok, "[invariant] overflow sink root join failed");
        const lowerType = input.contentType.toLowerCase();
        let extension: "html" | "json" | "txt" = "txt";
        if (lowerType.includes("json")) {
            extension = "json";
        } else if (lowerType.includes("html")) {
            extension = "html";
        }
        const savedPathJoin = Path.join(sinkRoot.value, `${input.tool}-${now.getFullYear()}${month}${day}-${rand4}.${extension}`);
        // 工具名带路径段（如 `a/b`）按子目录拼入；含越权 `..` 段时拒绝落盘。
        assert(savedPathJoin.ok, `[invariant] overflow sink file name escapes sink dir: ${input.tool}`);
        const savedPath = savedPathJoin.value;
        // 落盘前整理成多行：read 按行分页、超长行尾部不可续读，单行文件只能读到前 50KB。
        const readable = Json.prettyJson(input.content, OVERFLOW_SINK_LINE_WIDTH) ?? Text.wrapLongLines(input.content, OVERFLOW_SINK_LINE_WIDTH);
        await ctx.vfs.write(savedPath, readable);
        try {
            await OverflowSink.upsertFileCacheAfterWrite(ctx, savedPath, readable);
        } catch (error) {
            log.debug(`file_cache upsert 失败（${savedPath}）`, { error });
        }
        const contentBytes = Encoding.utf8ByteLength(input.content);
        return {
            savedPath,
            message: `输出超过 ${TOOL_OUTPUT_MAX_BYTES / 1024}KB 预算（original ${contentBytes} bytes），全文已自动保存到会话工作区，可用 read 分页读取。`,
        };
    },

    /** 整文件 write 成功后写入 session `file_cache` 的 `full:{path}`；无 `fileCache` 切片时跳过。 */
    async upsertFileCacheAfterWrite(ctx: OverflowSinkContext, logicalPath: string, content: string): Promise<void> {
        if (ctx.fileCache == null) {
            return;
        }
        const key = FileCacheCodec.fileCacheKey("full", logicalPath);
        const saved = await ctx.fileCache.set(ctx.sessionId, key, FileCacheCodec.serializeFileCachePayload({ body: content, mtimeMs: Date.now() }));
        if (!saved.ok) {
            log.debug(`file_cache upsert 失败（${logicalPath}）`, { error: saved.error });
        }
    },
} as const;
