/**
 * 工具输出格式化（ToolOutput）：按输出形状守卫识别 read / grep / glob / search /
 * curl 等形态，生成给模型看的成功文本与失败文案，并整理落库内容的展示文本。
 */

import { VfsErrorForLlm } from "@/internal/domain/component/vfs/vfs-llm-error-formatter.js";
import { AppErrorOps } from "@/api/common/errors/app-error.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { ErrorGuards } from "@/api/common/errors/error-guards.js";
import { isVfsError } from "@/internal/domain/component/common/error-domain-guards.js";
import { TdbcError } from "@/api/driver/tdbc.js";
import type { ZodIssue } from "zod";

type GrepMatchShape = {
    readonly path: string;
    readonly line: number;
    readonly column: number;
    readonly excerpt: string;
};

type SearchResultShape = {
    readonly title: string;
    readonly url: string;
    readonly snippet: string;
};

/**
 * Tool output shape guards + LLM 侧格式化（本文件裸函数统一收口于此）。
 *
 * 守卫分派顺序即 {@link ToolOutput.formatForLlm} 的分派顺序：read → entries 列表 →
 * grep → glob → search → curl。
 */
export const ToolOutput = {
    /** Formats read output with 6-digit right-aligned line numbers. */
    formatReadOutput: (rec: Record<string, unknown>): string => {
        const content = rec.content as string;
        const offset = typeof rec.offset === "number" ? rec.offset : 1;
        const lines = content.split("\n");
        const numbered = lines.map((line, index) => `${String(offset + index).padStart(6, " ")}|${line}`);
        const parts = [numbered.join("\n")];

        if (rec.truncated === true) {
            const hints: string[] = ["Output truncated."];
            if (rec.lastLineTruncated === true) {
                hints.push("Last line was cut at the 50KB byte budget; its tail is not resumable (continue from the next line).");
            }
            if (typeof rec.totalLines === "number") {
                hints.push(`Total lines: ${rec.totalLines}.`);
            }
            if (typeof rec.nextOffset === "number") {
                hints.push(`Continue with offset=${rec.nextOffset}.`);
            }
            parts.push(hints.join(" "));
        }

        return parts.join("\n\n");
    },

    /** Detects read tool output (including truncated). */
    // nm-style: keep-public — read 形态契约谓词（path+content+totalLines+returnedLines+truncated 五字段同型才算 read）：formatForLlm 分派序首位，互斥性由 curl-tool.test 反向断言锁定；内联会把分派状态机的谓词层拆进格式化编排。
    isRead: (rec: Record<string, unknown>): boolean => typeof rec.path === "string" && typeof rec.content === "string" && typeof rec.totalLines === "number" && typeof rec.returnedLines === "number" && typeof rec.truncated === "boolean",

    /** Detects vfs grep tool output (excludes chat_grep). */
    // nm-style: keep-public — grep 形态契约谓词：matches 数组 + 排除 chat_grep 三字段（messageId/seq/hidden）是「vfs grep 与聊天 grep 输出互斥」的判定契约，curl-tool.test 反向断言锁定；多分支守卫内联进 formatForLlm 的 if 条件承载不了。
    isGrep: (rec: Record<string, unknown>): boolean => {
        if (!Array.isArray(rec.matches) || typeof rec.total !== "number" || typeof rec.truncated !== "boolean") {
            return false;
        }

        if (rec.matches.length === 0) {
            return !Array.isArray(rec.paths) && !Array.isArray(rec.entries);
        }

        const first = rec.matches[0];
        if (first == null || typeof first !== "object") {
            return false;
        }

        const match = first as Record<string, unknown>;
        if ("messageId" in match || "seq" in match || "hidden" in match) {
            return false;
        }

        return typeof match.path === "string" && typeof match.line === "number" && typeof match.column === "number" && typeof match.excerpt === "string";
    },

    /** Detects glob tool output. */
    // nm-style: keep-public — glob 形态契约谓词（paths 数组 + 排除 entries/matches 防与 fs ls / grep 形态误撞）：formatForLlm 分派序中的互斥判定，curl-tool.test 反向断言锁定。
    isGlob: (rec: Record<string, unknown>): boolean => Array.isArray(rec.paths) && typeof rec.total === "number" && typeof rec.truncated === "boolean" && !Array.isArray(rec.entries) && !Array.isArray(rec.matches),

    /**
     * Detects search tool output（正常 results 形态 / 超预算落盘 savedPath 形态）。
     *
     * 正常形态：`engine` 字符串 + `results` 数组（空结果集也算正常；非空时首元素须有
     * title/url/snippet）或 `results` 字符串（模板引擎透传的 JSON 文本）。
     * 落盘形态：`savedPath` + `message` + `engine`。纯字符串（未配置提示）不经过本守卫。
     */
    // nm-style: keep-public — search 双形态契约谓词（正常 results 形态 / savedPath 落盘形态 / results 字符串透传形态三选一）：search-tool.test 直接锁守卫真值（空结果集命中、curl 形态不误撞）；多分支守卫内联进 formatForLlm 承载不了。
    isSearch: (rec: Record<string, unknown>): boolean => {
        if (typeof rec.engine !== "string") {
            return false;
        }
        if (typeof rec.savedPath === "string" && typeof rec.message === "string") {
            return true;
        }
        if (typeof rec.results === "string") {
            return true;
        }
        if (!Array.isArray(rec.results)) {
            return false;
        }
        if (rec.results.length === 0) {
            return true;
        }
        const first = rec.results[0];
        if (first == null || typeof first !== "object") {
            return false;
        }
        const item = first as Record<string, unknown>;
        return typeof item.title === "string" && typeof item.url === "string" && typeof item.snippet === "string";
    },

    /** Detects curl tool output（url + finalUrl + status + body + truncated 同时类型匹配）。 */
    // nm-style: keep-public — curl 形态契约谓词（url+finalUrl+status+body+truncated 同型才算 curl）：与 read 形态的互斥性由 curl-tool.test / search-tool.test 双向反向断言锁定。
    isCurl: (rec: Record<string, unknown>): boolean => typeof rec.url === "string" && typeof rec.finalUrl === "string" && typeof rec.status === "number" && typeof rec.body === "string" && typeof rec.truncated === "boolean",

    /**
     * Compact tool success text for the model (e.g. write → `ok`).
     *
     * 分派顺序：read → entries 列表（fs ls / skill list / agent list）→ grep → glob →
     * search → curl → skill load → mutation 回执 → 泛化 version 形态。
     */
    formatForLlm: (out: unknown): string => {
        if (typeof out === "string") {
            return out;
        }
        if (out != null && typeof out === "object" && !Array.isArray(out)) {
            const rec = out as Record<string, unknown>;
            const keys = Object.keys(rec);

            if (ToolOutput.isRead(rec)) {
                return ToolOutput.formatReadOutput(rec);
            }

            // fs ls / skill list / agent list 共用的 entries+total 形态：条目字段自适应。
            if (Array.isArray(rec.entries) && typeof rec.total === "number") {
                const total = rec.total;
                const entries = rec.entries as Array<Record<string, unknown>>;
                const lines = entries.map((entry) => {
                    if (typeof entry.path === "string") {
                        return typeof entry.kind === "string" ? `${entry.path}\t${entry.kind}` : entry.path;
                    }
                    const name = typeof entry.name === "string" && entry.name !== "" ? entry.name : "(未命名)";
                    const description = typeof entry.description === "string" ? entry.description.trim() : "";
                    return description !== "" ? `${name}\t${description}` : name;
                });
                let displayed = lines.join("\n");
                if (rec.truncated === true) {
                    const omitted = typeof rec.omitted === "number" ? rec.omitted : total - entries.length;
                    displayed += `\n\nOutput truncated (${omitted} entries omitted; total ${total}).`;
                }
                return displayed;
            }

            if (ToolOutput.isGrep(rec)) {
                const matches = rec.matches as readonly GrepMatchShape[];
                let displayed = matches.map((match) => `${match.path}:${match.line}:${match.column}: ${match.excerpt}`).join("\n");
                if (rec.truncated === true) {
                    const omitted = typeof rec.total === "number" ? rec.total - matches.length : undefined;
                    const hint = omitted != null && omitted > 0 ? `\n\nOutput truncated (${omitted} more omitted; total ${rec.total}).` : `\n\nOutput truncated (total ${rec.total}).`;
                    displayed += hint;
                }
                return displayed;
            }

            if (ToolOutput.isGlob(rec)) {
                const paths = rec.paths as readonly string[];
                let displayed = paths.join("\n");
                if (rec.truncated === true) {
                    const omitted = typeof rec.total === "number" ? rec.total - paths.length : undefined;
                    const hint = omitted != null && omitted > 0 ? `\n\nOutput truncated (${omitted} more omitted; total ${rec.total}).` : `\n\nOutput truncated (total ${rec.total}).`;
                    displayed += hint;
                }
                return displayed;
            }

            if (ToolOutput.isSearch(rec)) {
                if (typeof rec.savedPath === "string") {
                    const message = typeof rec.message === "string" && rec.message.length > 0 ? `\n${rec.message}` : "";
                    return `已落盘 ${rec.savedPath}${message}`;
                }
                const engine = rec.engine as string;
                if (typeof rec.results === "string") {
                    const parts: string[] = [`search ${engine} · 响应文本`];
                    if (typeof rec.attempts === "string" && rec.attempts.length > 0) {
                        parts.push(`尝试轨迹: ${rec.attempts}`);
                    }
                    parts.push(rec.results);
                    return parts.join("\n");
                }
                const results = rec.results as ReadonlyArray<SearchResultShape>;
                const parts: string[] = [`search ${engine} · ${results.length} 条结果`];
                if (typeof rec.attempts === "string" && rec.attempts.length > 0) {
                    parts.push(`尝试轨迹: ${rec.attempts}`);
                }
                if (typeof rec.answer === "string" && rec.answer.length > 0) {
                    parts.push("", rec.answer);
                }
                for (const item of results) {
                    parts.push(`- ${item.title} — ${item.url} — ${item.snippet}`);
                }
                return parts.join("\n");
            }

            if (ToolOutput.isCurl(rec)) {
                const url = rec.url as string;
                const finalUrl = rec.finalUrl as string;
                const method = typeof rec.method === "string" && rec.method.length > 0 ? rec.method : "GET";
                const contentType = typeof rec.contentType === "string" ? rec.contentType : "";
                const requestLine = finalUrl !== url ? `curl ${method} ${url} → ${finalUrl}` : `curl ${method} ${url}`;
                const statusLine = contentType.length > 0 ? `Status: ${rec.status} · ${contentType}` : `Status: ${rec.status}`;
                if (typeof rec.savedPath === "string") {
                    const message = typeof rec.message === "string" && rec.message.length > 0 ? `\n${rec.message}` : "";
                    return `${requestLine}\n${statusLine}\n\n已落盘 ${rec.savedPath}${message}`;
                }
                return `${requestLine}\n${statusLine}\n\n${rec.body}`;
            }

            // skill load：read 同款行号 + 附属文件清单；alreadyReferenced 短提示直接返回正文。
            if (rec.action === "load" && typeof rec.content === "string" && typeof rec.version === "number") {
                if (rec.alreadyReferenced === true) {
                    return rec.content as string;
                }
                let displayed = ToolOutput.formatReadOutput(rec);
                if (rec.truncated === true) {
                    displayed += "\n续读请用 read 工具按技能文件的完整绝对路径与 offset/limit 读取。";
                }
                const files = Array.isArray(rec.files) ? rec.files.filter((f) => typeof f === "string") : [];
                if (files.length > 0) {
                    displayed += `\n\n附属文件（相对技能目录）：${files.join("、")}`;
                }
                return displayed;
            }

            // mutation-ack（skill write/edit、agent create/update）：保存回执对模型无后续决策价值，写成功即 ok。
            const action = rec.action;
            const isSkillMutationAck = (action === "write" || action === "edit") && typeof rec.version === "number" && typeof rec.content !== "string";
            const isAgentMutationAck = (action === "create" || action === "update") && typeof rec.name === "string" && typeof rec.agentId === "string" && typeof rec.content !== "string";
            if (isSkillMutationAck || isAgentMutationAck) {
                return "ok";
            }

            if (keys.length === 1 && typeof rec.version === "number") {
                return "ok";
            }
            if (keys.length === 2 && typeof rec.version === "number" && typeof rec.replacements === "number") {
                return "ok";
            }
            if (keys.length === 1 && rec.ok === true) {
                return "ok";
            }
        }
        return JSON.stringify(out, null, 2);
    },

    /**
     * Formats tool execution failures for LLM `tool_result` content.
     * Unwraps `TOOL_FAILED` 等 ToolError 形态错误的 `cause`（如 VFS 域 AppError）so the model sees actionable detail.
     */
    // nm-style: keep-public — 两个测试文件直接消费；且是 tool_result 错误文案的统一出口，内联进 ToolResultBlock.build 会把 13 处测试锁定的格式搬进装配器。
    formatErrorForLlm: (error: unknown): string => {
        // 取消是控制流信号不是错误（TOOL_CANCELLED）：文案不带 `Error:` 前缀，不产出 summary。
        if (AppErrorOps.is(error, "TOOL_CANCELLED")) {
            return "工具调用已取消";
        }
        let message: string;
        if (ErrorGuards.inDomain(error, "TOOL")) {
            if (error.key === "TOOL_INVALID_ARGUMENT" && error.details != null && "issues" in error.details) {
                const issues = error.details.issues as readonly ZodIssue[];
                const summary = issues.map((i) => i.message).join("; ");
                message = summary.length > 0 ? summary : error.message;
            } else {
                const cause = error.cause ?? (error.details as { cause?: unknown } | undefined)?.cause;
                if (cause != null) {
                    // TdbcError 可能层层包裹 VFS 失败：先剥到最内层 cause 找 VFS 分类；
                    // 找不到时仍按外层 cause 归类（AppError → VFS 文案，裸 Error → message）。
                    let unwrapped: unknown = cause;
                    while (unwrapped instanceof TdbcError && unwrapped.cause != null) {
                        unwrapped = unwrapped.cause;
                    }
                    let vfsError: AppError | undefined;
                    if (isVfsError(unwrapped)) {
                        vfsError = unwrapped;
                    } else if (isVfsError(cause)) {
                        vfsError = cause;
                    }
                    if (vfsError != null) {
                        message = VfsErrorForLlm.format(vfsError);
                    } else if (AppErrorOps.is(cause)) {
                        message = VfsErrorForLlm.format(cause);
                    } else {
                        message = cause instanceof Error ? cause.message : String(cause);
                    }
                } else {
                    message = error.message;
                }
            }
        } else if (error instanceof Error) {
            message = error.message;
        } else {
            message = String(error);
        }
        return `Error: ${message}`;
    },

    /** Prettify stored tool_result bodies (legacy rows may still be JSON). */
    formatContentForDisplay: (content: string): string => {
        const trimmed = content.trim();
        if (trimmed.startsWith("Error:")) {
            return content;
        }
        try {
            return ToolOutput.formatForLlm(JSON.parse(trimmed) as unknown);
        } catch {
            return content;
        }
    },
} as const;
