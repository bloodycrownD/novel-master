/**
 * 工具结果格式登记表（ToolResultFormats）：按工具名登记各内置工具原始输出的两个
 * 纯函数——给模型看的文本（`forLlm`）与界面一行短话（`summarize`）。
 *
 * 输出类型在本文件就地声明（组件层不引用管理器层）。
 *
 * @module domain/component/tool/tool-result-formats.registry
 */

import { Encoding } from "@/api/common/util/encoding.js";
import { Number } from "@/api/common/util/number.js";
import { TOOL_OUTPUT_MAX_BYTES } from "@/internal/domain/model/tool/tool-output-limits.js";

/** 单个工具的原始输出解析器。 */
interface ToolResultFormat<Output> {
    /** 原始输出 → 给模型看的工具结果文本。 */
    forLlm(value: Output): string;
    /** 原始输出 → 界面一行短话；该输出形态没有摘要时返回 undefined。 */
    summarize(value: Output): string | undefined;
}

/** 按工具名查登记表的宽形态（跨工具调用时使用）。 */
export type ToolResultFormatsRegistry = Readonly<Record<string, ToolResultFormat<unknown>>>;

/** `read` 工具原始输出（skill load 复用同一行号格式）。 */
interface ReadToolResultValue {
    readonly content: string;
    readonly offset?: number;
    readonly totalLines?: number;
    readonly returnedLines?: number;
    readonly truncated?: boolean;
    readonly lastLineTruncated?: boolean;
    readonly nextOffset?: number;
}

/** read 式行号文本的补充字段。 */
interface ReadLineHints {
    readonly offset?: number;
    readonly totalLines?: number;
    readonly truncated?: boolean;
    readonly lastLineTruncated?: boolean;
    readonly nextOffset?: number;
}

/** `write` 工具原始输出：空对象；兼容历史回执形态的 version / ok 字段。 */
type WriteToolResultValue = Readonly<Record<string, unknown>>;

/** `edit` 工具原始输出。 */
interface EditToolResultValue {
    readonly replacements: number;
    readonly version?: string | null;
}

/** `fs` 工具原始输出：ls 列表或突变回执。 */
interface FsEntryValue {
    readonly path: string;
    readonly kind: string;
}

interface FsToolResultValue {
    readonly entries?: readonly FsEntryValue[];
    readonly total?: number;
    readonly truncated?: boolean;
    readonly omitted?: number;
    readonly ok?: boolean;
}

/** `glob` 工具原始输出。 */
interface GlobToolResultValue {
    readonly paths: readonly string[];
    readonly total: number;
    readonly truncated: boolean;
}

/** `grep` 工具原始输出。 */
interface GrepMatchValue {
    readonly path: string;
    readonly line: number;
    readonly column: number;
    readonly excerpt: string;
}

interface GrepToolResultValue {
    readonly matches: readonly GrepMatchValue[];
    readonly total: number;
    readonly truncated: boolean;
}

/** `task` 工具原始输出。 */
interface TaskToolResultValue {
    readonly text: string;
    readonly subagentSessionId: string;
    readonly stopped?: boolean;
    readonly failureReason?: string;
}

/** `skill` 工具原始输出：当前只有 load 动作（其余动作形态回落 JSON）。 */
interface SkillToolResultValue {
    readonly action: string;
    readonly domain?: string;
    readonly name?: string;
    readonly content?: string;
    readonly version?: string | null;
    readonly truncated?: boolean;
    readonly alreadyReferenced?: boolean;
    readonly files?: readonly string[];
}

/** `curl` 工具原始输出。 */
interface CurlToolResultValue {
    readonly url: string;
    readonly finalUrl: string;
    readonly method?: string;
    readonly status?: number;
    readonly contentType?: string;
    readonly body?: string;
    readonly truncated?: boolean;
    readonly originalBytes?: number;
    readonly savedPath?: string;
    readonly message?: string;
}

/** `website` 工具原始输出（正文正常形态是字符串，由 formatter 早返回透传）。 */
interface WebsiteToolResultValue {
    readonly site?: string;
    readonly savedPath: string;
    readonly message?: string;
}

/** read 式行号格式化（read 与 skill load 共用）。 */
const ReadLines = {
    format(content: string, hints: ReadLineHints): string {
        const offset = typeof hints.offset === "number" ? hints.offset : 1;
        const lines = content.split("\n");
        const numbered = lines.map((line, index) => `${String(offset + index).padStart(6, " ")}|${line}`);
        const parts = [numbered.join("\n")];
        if (hints.truncated === true) {
            const hintParts: string[] = ["Output truncated."];
            if (hints.lastLineTruncated === true) {
                hintParts.push("Last line was cut at the 50KB byte budget; its tail is not resumable (continue from the next line).");
            }
            if (typeof hints.totalLines === "number") {
                hintParts.push(`Total lines: ${hints.totalLines}.`);
            }
            if (typeof hints.nextOffset === "number") {
                hintParts.push(`Continue with offset=${hints.nextOffset}.`);
            }
            parts.push(hintParts.join(" "));
        }
        return parts.join("\n\n");
    },
} as const;

/** 各内置工具的原始输出解析器，键为工具名。 */
export const ToolResultFormats = {
    read: {
        forLlm(value: ReadToolResultValue): string {
            return typeof value.content === "string" ? ReadLines.format(value.content, value) : JSON.stringify(value, null, 2);
        },
        summarize(value: ReadToolResultValue): string | undefined {
            const returned = value.returnedLines;
            const total = value.totalLines;
            if (typeof returned !== "number" || typeof total !== "number") {
                return undefined;
            } else {
                return value.truncated === true ? `truncated · ${returned}/${total} lines` : `${returned} lines`;
            }
        },
    },
    write: {
        forLlm(value: WriteToolResultValue): string {
            const keys = Object.keys(value);
            const version = value.version;
            if (keys.length === 1 && (typeof version === "string" || version === null)) {
                return "ok";
            }
            if (keys.length === 2 && (typeof version === "string" || version === null) && typeof value.replacements === "number") {
                return "ok";
            }
            return keys.length === 1 && value.ok === true ? "ok" : JSON.stringify(value, null, 2);
        },
        summarize(value: WriteToolResultValue): string | undefined {
            return typeof value.version === "string" || value.version === null || value.ok === true ? "ok" : undefined;
        },
    },
    edit: {
        forLlm(value: EditToolResultValue): string {
            const keys = Object.keys(value);
            if (keys.length === 1 && (typeof value.version === "string" || value.version === null)) {
                return "ok";
            }
            if (keys.length === 2 && (typeof value.version === "string" || value.version === null) && typeof value.replacements === "number") {
                return "ok";
            }
            return JSON.stringify(value, null, 2);
        },
        summarize(value: EditToolResultValue): string | undefined {
            const replacements = value.replacements;
            if (typeof replacements !== "number") {
                return undefined;
            } else {
                return replacements === 1 ? "ok" : `${replacements} replacements`;
            }
        },
    },
    fs: {
        forLlm(value: FsToolResultValue): string {
            const entries = value.entries;
            if (entries != null) {
                const total = typeof value.total === "number" ? value.total : entries.length;
                let displayed = entries.map((entry) => `${entry.path}\t${entry.kind}`).join("\n");
                if (value.truncated === true) {
                    const omitted = typeof value.omitted === "number" ? value.omitted : total - entries.length;
                    displayed += `\n\nOutput truncated (${omitted} entries omitted; total ${total}).`;
                }
                return displayed;
            }
            return Object.keys(value).length === 1 && value.ok === true ? "ok" : JSON.stringify(value, null, 2);
        },
        summarize(value: FsToolResultValue): string | undefined {
            if (value.ok === true) {
                return "ok";
            } else if (value.entries != null) {
                const count = value.entries.length;
                const total = typeof value.total === "number" ? value.total : count;
                return value.truncated === true ? `${count}/${total} entries` : `${count} entries`;
            } else {
                return undefined;
            }
        },
    },
    glob: {
        forLlm(value: GlobToolResultValue): string {
            let displayed = value.paths.join("\n");
            if (value.truncated === true) {
                const omitted = value.total - value.paths.length;
                if (omitted > 0) {
                    displayed += `\n\nOutput truncated (${omitted} more omitted; total ${value.total}).`;
                } else {
                    displayed += `\n\nOutput truncated (total ${value.total}).`;
                }
            }
            return displayed;
        },
        summarize(value: GlobToolResultValue): string | undefined {
            if (typeof value.total !== "number" || !Array.isArray(value.paths)) {
                return undefined;
            } else {
                const count = value.paths.length;
                return value.truncated === true ? `${count}/${value.total} paths` : `${count} paths`;
            }
        },
    },
    grep: {
        forLlm(value: GrepToolResultValue): string {
            let displayed = value.matches.map((match) => `${match.path}:${match.line}:${match.column}: ${match.excerpt}`).join("\n");
            if (value.truncated === true) {
                const omitted = value.total - value.matches.length;
                if (omitted > 0) {
                    displayed += `\n\nOutput truncated (${omitted} more omitted; total ${value.total}).`;
                } else {
                    displayed += `\n\nOutput truncated (total ${value.total}).`;
                }
            }
            return displayed;
        },
        summarize(value: GrepToolResultValue): string | undefined {
            if (typeof value.total !== "number" || !Array.isArray(value.matches)) {
                return undefined;
            } else {
                const count = value.matches.length;
                return value.truncated === true ? `${count}/${value.total} matches` : `${count} matches`;
            }
        },
    },
    task: {
        forLlm(value: TaskToolResultValue): string {
            return JSON.stringify(value, null, 2);
        },
        summarize(): string | undefined {
            return undefined;
        },
    },
    skill: {
        forLlm(value: SkillToolResultValue): string {
            if (value.action !== "load" || typeof value.content !== "string" || (value.version !== null && typeof value.version !== "string")) {
                return JSON.stringify(value, null, 2);
            } else if (value.alreadyReferenced === true) {
                return value.content;
            } else {
                let displayed = ReadLines.format(value.content, value);
                if (value.truncated === true) {
                    displayed += "\n续读请用 read 工具按技能文件的完整绝对路径与 offset/limit 读取。";
                }
                return displayed;
            }
        },
        summarize(value: SkillToolResultValue): string | undefined {
            if (value.action !== "load") {
                return undefined;
            } else {
                const parts: string[] = [];
                if (typeof value.domain === "string" && typeof value.name === "string") {
                    parts.push(`${value.domain}:${value.name}`);
                }
                if (value.alreadyReferenced === true) {
                    parts.push("已在提示词中");
                } else if (Array.isArray(value.files)) {
                    parts.push(`${value.files.length} files`);
                }
                return parts.length > 0 ? parts.join(" · ") : undefined;
            }
        },
    },
    curl: {
        forLlm(value: CurlToolResultValue): string {
            const url = value.url;
            const finalUrl = value.finalUrl;
            const method = typeof value.method === "string" && value.method.length > 0 ? value.method : "GET";
            const contentType = typeof value.contentType === "string" ? value.contentType : "";
            const requestLine = finalUrl !== url ? `curl ${method} ${url} → ${finalUrl}` : `curl ${method} ${url}`;
            const statusLine = contentType.length > 0 ? `Status: ${value.status} · ${contentType}` : `Status: ${value.status}`;
            if (typeof value.savedPath === "string") {
                const message = typeof value.message === "string" && value.message.length > 0 ? `\n${value.message}` : "";
                return `${requestLine}\n${statusLine}\n\n已落盘 ${value.savedPath}${message}`;
            } else {
                return `${requestLine}\n${statusLine}\n\n${value.body}`;
            }
        },
        summarize(value: CurlToolResultValue): string | undefined {
            if (typeof value.savedPath === "string") {
                return `已落盘 ${value.savedPath}`;
            } else {
                const status = value.status;
                const originalBytes = value.originalBytes;
                if (typeof status !== "number" || typeof originalBytes !== "number") {
                    return undefined;
                } else if (value.truncated === true) {
                    const bodyBytes = typeof value.body === "string" ? Encoding.utf8ByteLength(value.body) : undefined;
                    const kept = bodyBytes != null && bodyBytes < TOOL_OUTPUT_MAX_BYTES ? bodyBytes : TOOL_OUTPUT_MAX_BYTES;
                    return `truncated · ${Number.formatBytes(kept)}/${Number.formatBytes(originalBytes)}`;
                } else {
                    return `${status} · ${Number.formatBytes(originalBytes)}`;
                }
            }
        },
    },
    website: {
        forLlm(value: WebsiteToolResultValue): string {
            const message = typeof value.message === "string" && value.message.length > 0 ? `\n${value.message}` : "";
            return `已落盘 ${value.savedPath}${message}`;
        },
        summarize(value: WebsiteToolResultValue): string | undefined {
            return typeof value.savedPath === "string" ? `已落盘 ${value.savedPath}` : undefined;
        },
    },
} as const;
