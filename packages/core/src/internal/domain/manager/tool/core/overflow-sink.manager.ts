/**
 * 超预算工具输出落盘（OverflowSink）：输出超过 `TOOL_OUTPUT_MAX_BYTES`（50KB）
 * 时把截断前的全文写入会话 workplace 的 tmp 段（参与回滚），返回 `{savedPath, message}`。
 * 不碰 session `file_cache`：workplace 是常驻前缀，写文件后让缓存内容保持原样，服务商提示词缓存才不被打破。
 *
 * @module domain/manager/tool/core/overflow-sink
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { CoreSet } from "@/api/registry/core-set.port.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import type { ToolRunScope } from "@/internal/domain/model/tool/tool-context.js";
import { VfsRoots } from "@/api/model/vfs/vfs-roots.js";
import { Encoding } from "@/api/common/util/encoding.js";
import { Json } from "@/api/common/util/json.js";
import { Text } from "@/api/common/util/text.js";
import { Path } from "@/api/common/util/path.js";
import { TOOL_OUTPUT_MAX_BYTES } from "../../../model/tool/tool-output-limits.js";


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


export class OverflowSink extends BaseManager {
    protected readonly row = "overflowSink";

    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get vfsManager(): CoreSet["vfsManager"] { return this.container.get("vfsManager"); }

    /**
     * 把超预算输出全文落盘到会话 workplace 的 tmp 段，返回 `{savedPath, message}`。
     * 路径拼不出来（逃出会话工作区的 `..` 段）或 `vfs.write` 失败都走 `Result.err`，由调用方降级。
     */
    async sink(ctx: ToolRunScope, input: SinkOversizedInput): Promise<Result<OversizedSinkResult, AppError>> {
        const rand4 = Math.floor(Math.random() * 0x10000).toString(16).padStart(4, "0");
        const now = new Date();
        const month = String(now.getMonth() + 1).padStart(2, "0");
        const day = String(now.getDate()).padStart(2, "0");
        // 扩展名按内容类型挑：认 json / html，其余按 txt。
        const lowerType = input.contentType.toLowerCase();
        let extension: "html" | "json" | "txt" = "txt";
        if (lowerType.includes("json")) {
            extension = "json";
        } else if (lowerType.includes("html")) {
            extension = "html";
        }
        // 工具名带路径段（如 `a/b`）按子目录拼入。`..` 逃出会话工作区时 join 失败，按 Result 错误拒绝落盘；
        // 退一格（只离开 tmp、仍在工作区内）join 不拦，调用方的工具名是常量或已登记的 MCP 工具名，不会带 `..`。
        const savedPath = Path.join(VfsRoots.sessionWorkplace(ctx.session.projectId, ctx.session.sessionId), OVERFLOW_SINK_DIR, `${input.tool}-${now.getFullYear()}${month}${day}-${rand4}.${extension}`);
        if (!savedPath.ok) {
            return Result.err(savedPath.error);
        }
        // 落盘前整理成多行：read 按行分页、超长行尾部不可续读，单行文件只能读到前 50KB。
        const readable = Json.prettyJson(input.content, OVERFLOW_SINK_LINE_WIDTH) ?? Text.wrapLongLines(input.content, OVERFLOW_SINK_LINE_WIDTH);
        const written = await this.vfsManager.write(savedPath.value, readable);
        if (!written.ok) {
            return Result.err(written.error);
        }
        const contentBytes = Encoding.utf8ByteLength(input.content);
        return Result.ok({
            savedPath: savedPath.value,
            message: `输出超过 ${TOOL_OUTPUT_MAX_BYTES / 1024}KB 预算（original ${contentBytes} bytes），全文已自动保存到会话工作区，可用 read 分页读取。`,
        });
    }
}
