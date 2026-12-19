/**
 * 超预算工具输出落盘公共机制（overflow-sink）：curl / search / mcp 共用，
 * 外加 write 工具落盘后的 file_cache upsert。
 *
 * 工具输出序列化超过 `TOOL_OUTPUT_MAX_BYTES`（50KB）时，把**截断前的
 * 全文**写入会话 workplace 下的 tmp 段（统一路径坐标系下的绝对路径
 * `/projects/{pid}/sessions/{sid}/workplace/tmp/`，参与回滚），工具结果
 * 只回 `{savedPath, message}`——模型可经 read 分页读取完整内容。
 * 会话根由 `ctx` 的 projectId/sessionId 拼出（与 allowedPaths 同源），
 * 子代理沿用父会话的装配上下文，落盘即落父会话 workplace。
 *
 * 设计口径（路径坐标系为会话 workplace/tmp 段）：
 * - 文件名 `{workplace}/tmp/{tool}-{yyyyMMdd}-{rand4}.{ext}`：`tool` 是
 *   调用方工具名，`yyyyMMdd` 取本地日期，`rand4` 是 4 位十六进制随机后缀；
 *   `ext` 按调用方传入的 content-type 映射 html / json / txt（缺省 txt）。
 * - 落盘成功后照 write 工具口径执行配套动作：upsert `file_cache`
 *   `full:{path}`（同会话内后续 read 命中免重读盘）。这是辅助步骤：
 *   文件已落盘，失败不阻断（吞错留 debug trace，返回路径仍有意义）。
 * - `vfs.write` 失败会让本函数抛错，由调用方决定降级（curl 回落字节
 *   截断、search 回落完整输出）——不在这里吞，吞了调用方无从感知。
 *
 * 所属包 `tool/core`：工具机制本身——工具契约与类型、注册表、执行器、结果块拼装、输出格式化、溢出接收、内置工具共享上下文与内置工具装配总入口。
 *
 * @module domain/manager/tool/core/overflow-sink
 */

import type { SessionKkvService } from "@/api/model/session-kkv/session-kkv.js";
import type { VfsManager } from "@/internal/domain/manager/vfs/vfs.manager.js";

/** 落盘用的 VFS 写窄切片。 */
type OverflowSinkVfs = Pick<VfsManager, "write">;
import { SESSION_KKV_DOMAIN_FILE_CACHE } from "@/api/model/session-kkv/session-kkv-domains.js";
import { FileCacheCodec } from "@/internal/domain/component/session-kkv/file-cache-codec.js";
import { VfsRoots } from "@/api/model/vfs/vfs-roots.js";
import { Encoding } from "@/api/common/util/encoding.js";
import { Json } from "@/api/common/util/json.js";
import { Text } from "@/api/common/util/text.js";
import { Path } from "@/api/common/util/path.js";
import { assert } from "@/api/common/util/assert.js";
import { TOOL_OUTPUT_MAX_BYTES } from "../../../model/tool/tool-output-limits.js";
import { LogFactory } from "@/api/common/log/log-factory.js";

const log = LogFactory.create("tool.overflow-sink");

/**
 * sink 与写后配套动作读取的运行时上下文切片（`BuiltinToolContext` 的窄化，
 * 就地结构化定义——repo 层不引 manager）。装配点传入完整 ctx 时结构兼容。
 */
export interface OverflowSinkContext {
    readonly projectId: string;
    readonly sessionId: string;
    readonly vfs: OverflowSinkVfs;
    /** 可选：落盘 / write 成功后 upsert `file_cache` `full:{path}`。 */
    readonly sessionKkv?: Pick<SessionKkvService, "set">;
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
   * 把超预算输出全文落盘到会话 workplace 的 tmp 段（`…/workplace/tmp/`），
   * 返回 `{savedPath, message}`。
   *
   * @throws `vfs.write` 失败时原样抛出（调用方降级）；落盘成功后的
   * `file_cache` upsert 与目录规则补齐失败只吞错不阻断。
   */
    sink: async (ctx: OverflowSinkContext, input: SinkOversizedInput): Promise<OversizedSinkResult> => {
        const randHex = Math.floor(Math.random() * 0x10000).toString(16);
        const rand4 = randHex.padStart(4, "0");
        const now = new Date();
        const month = String(now.getMonth() + 1).padStart(2, "0");
        const day = String(now.getDate()).padStart(2, "0");
        const sinkRoot = Path.join(VfsRoots.sessionWorkplace(ctx.projectId, ctx.sessionId), OVERFLOW_SINK_DIR);
        // 根与 OVERFLOW_SINK_DIR 都是受控常量：join 失败属编程错误，走断言通道
        //（sink 的失败本就由调用方降级处理，不占业务错误码）。
        assert(sinkRoot.ok, "[invariant] overflow sink root join failed");
        // content-type → 扩展名（原 extensionForContentType 内联）：含 json → `json`，
        // 含 html → `html`，其余（text/plain、xml、缺省等）→ `txt`。
        const lowerType = input.contentType.toLowerCase();
        let extension: "html" | "json" | "txt";
        if (lowerType.includes("json")) {
            extension = "json";
        } else if (lowerType.includes("html")) {
            extension = "html";
        } else {
            extension = "txt";
        }
        const savedPathJoin = Path.join(sinkRoot.value, `${input.tool}-${now.getFullYear()}${month}${day}-${rand4}.${extension}`);
        // 工具名带路径段（如 `a/b`）按子目录拼入；含越权 `..` 段时拒绝落盘。
        assert(savedPathJoin.ok, `[invariant] overflow sink file name escapes sink dir: ${input.tool}`);
        const savedPath = savedPathJoin.value;
        // 落盘前整理成多行：read 按行分页、超长行尾部不可续读，单行文件只能读到前 50KB。
        const readable = Json.prettyJson(input.content, OVERFLOW_SINK_LINE_WIDTH) ?? Text.wrapLongLines(input.content, OVERFLOW_SINK_LINE_WIDTH);
        await ctx.vfs.write(savedPath, readable);
        // 配套动作失败不阻断（照 write 工具口径）：file_cache 是加速缓存，
        // 目录规则是辅助展示配置——文件已落盘，返回路径仍有效。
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

    /**
   * 整文件 write 成功后写入 session `file_cache` 的 `full:{path}`。
   * 无 `sessionKkv` 时跳过（运行时未注入）。
   *
   * write 工具（vfs-tools）与 sink 落盘共用；方法体在本处是因为 file_cache
   * 行写入属 repo 载体动作，manager（工具层）→ repo（本模块）方向合法。
   */
    async upsertFileCacheAfterWrite(ctx: OverflowSinkContext, logicalPath: string, content: string): Promise<void> {
        if (ctx.sessionKkv == null) {
            return;
        }
        const key = FileCacheCodec.fileCacheKey("full", logicalPath);
        const saved = await ctx.sessionKkv.set(ctx.sessionId, SESSION_KKV_DOMAIN_FILE_CACHE, key, FileCacheCodec.serializeFileCachePayload({ body: content, mtimeMs: Date.now() }));
        if (!saved.ok) {
            log.debug(`file_cache upsert 失败（${logicalPath}）`, { error: saved.error });
        }
    },
} as const;
