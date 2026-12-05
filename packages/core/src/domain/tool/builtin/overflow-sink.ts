/**
 * 超预算工具输出落盘公共机制（overflow-sink）：curl / search 共用。
 *
 * 工具输出序列化超过 `TOOL_OUTPUT_MAX_BYTES`（50KB）时，把**截断前的
 * 全文**写入会话 workplace 下的 tmp 段（统一路径坐标系下的绝对路径
 * `/projects/{pid}/sessions/{sid}/workplace/tmp/`，参与回滚），工具结果
 * 只回 `{savedPath, message}`——模型可经 read 分页读取完整内容。
 * 会话根由 `ctx` 的 projectId/sessionId 拼出（与 allowedPaths 同源），
 * 子代理沿用父会话的装配上下文，落盘即落父会话 workplace。
 *
 * 设计口径（SPEC web-search-tool Step 5；路径坐标系随 vfs-unified-path-rework
 * 变更点 18 改为会话 workplace/tmp 段）：
 * - 文件名 `{workplace}/tmp/{tool}-{yyyyMMdd}-{rand4}.{ext}`：`tool` 是
 *   调用方工具名，`yyyyMMdd` 取本地日期，`rand4` 是 4 位十六进制随机后缀；
 *   `ext` 按调用方传入的 content-type 映射 html / json / txt（缺省 txt）。
 * - 落盘成功后照 write 工具口径执行配套动作：upsert `file_cache`
 *   `full:{path}`（同会话内后续 read 命中免重读盘）+ 为 tmp 段补默认
 *   目录规则。两者是辅助步骤：文件已落盘，失败不阻断（吞错留 debug
 *   trace，返回路径仍有意义）。
 * - `vfs.write` 失败会让本函数抛错，由调用方决定降级（curl 回落字节
 *   截断、search 回落完整输出）——不在这里吞，吞了调用方无从感知。
 *
 * @module domain/tool/builtin/overflow-sink
 */

import type { BuiltinToolContext } from "./builtin-tool-context.js";
import { Encoding } from "@/common/encoding.js";
import { Json } from "@/common/json.js";
import { Text } from "@/common/text.js";
import { TOOL_OUTPUT_MAX_BYTES } from "../logic/tool-output-limits.js";
import { FileTools } from "./vfs-tools.js";
import { LogFactory } from "@/infra/log/logger.js";

const log = LogFactory.create("tool.overflow-sink");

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
   * content-type → 扩展名映射：含 json → `json`，含 html → `html`，
   * 其余（text/plain、xml、缺省等）→ `txt`。
   */
    extensionForContentType: (contentType: string): "html" | "json" | "txt" => {
        const lower = contentType.toLowerCase();
        if (lower.includes("json")) return "json";
        if (lower.includes("html")) return "html";
        return "txt";
    },

    /**
   * 把超预算输出全文落盘到会话 workplace 的 tmp 段（`…/workplace/tmp/`），
   * 返回 `{savedPath, message}`。
   *
   * @throws `vfs.write` 失败时原样抛出（调用方降级）；落盘成功后的
   * `file_cache` upsert 与目录规则补齐失败只吞错不阻断。
   */
    sink: async (ctx: BuiltinToolContext, input: SinkOversizedInput): Promise<OversizedSinkResult> => {
        const randHex = Math.floor(Math.random() * 0x10000).toString(16);
        const rand4 = randHex.padStart(4, "0");
        const now = new Date();
        const month = String(now.getMonth() + 1).padStart(2, "0");
        const day = String(now.getDate()).padStart(2, "0");
        const sinkDir = `/projects/${ctx.projectId}/sessions/${ctx.sessionId}/workplace${OVERFLOW_SINK_DIR}`;
        const savedPath = `${sinkDir}/${input.tool}-${now.getFullYear()}${month}${day}-${rand4}.${OverflowSink.extensionForContentType(input.contentType)}`;
        // 落盘前整理成多行：read 按行分页、超长行尾部不可续读，单行文件只能读到前 50KB。
        const readable = Json.prettyJson(input.content, OVERFLOW_SINK_LINE_WIDTH) ?? Text.wrapLongLines(input.content, OVERFLOW_SINK_LINE_WIDTH);
        await ctx.vfs.write(savedPath, readable);
        // 配套动作失败不阻断（照 write 工具口径）：file_cache 是加速缓存，
        // 目录规则是辅助展示配置——文件已落盘，返回路径仍有效。
        try {
            await FileTools.upsertFileCacheAfterWrite(ctx, savedPath, readable);
        } catch (error) {
            log.debug(`file_cache upsert 失败（${savedPath}）`, { error });
        }
        await FileTools.ensureDirRulesForNewPath(ctx, sinkDir);
        const contentBytes = Encoding.utf8ByteLength(input.content);
        return {
            savedPath,
            message: `输出超过 ${TOOL_OUTPUT_MAX_BYTES / 1024}KB 预算（original ${contentBytes} bytes），全文已自动保存到会话工作区，可用 read 分页读取。`,
        };
    },
} as const;
