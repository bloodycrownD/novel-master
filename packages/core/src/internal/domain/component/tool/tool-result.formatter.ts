/**
 * 工具结果展示入口（ToolResultFormatter）：按工具名把原始输出转成给模型看的文本与
 * 界面一行短话，并把工具失败转成 `Error:` 文案。
 *
 * 本节点入口签名是 `(tool, value)`：旧块上没有工具名；调用方从 meta 取工具名传入。
 *
 * @module domain/component/tool/tool-result.formatter
 */

import { AppErrorOps } from "@/api/common/errors/app-error.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { ErrorGuards } from "@/api/common/errors/error-guards.js";
import { TdbcError } from "@/api/driver/tdbc.js";
import { isVfsError } from "@/internal/domain/component/common/error-domain-guards.js";
import { VfsErrorForLlm } from "@/internal/domain/component/vfs/vfs-llm-error-formatter.js";
import type { ZodIssue } from "zod";
import { ToolResultFormats, type ToolResultFormatsRegistry } from "./tool-result-formats.registry.js";

export const ToolResultFormatter = {
    /** 原始输出 → 给模型看的文本：字符串原样返回；登记表命中走工具解析器；未登记工具序列化 JSON。 */
    forLlm(tool: string, value: unknown): string {
        if (typeof value === "string") {
            return value;
        } else if (value == null || typeof value !== "object" || Array.isArray(value)) {
            return JSON.stringify(value, null, 2);
        } else {
            const format = (ToolResultFormats as ToolResultFormatsRegistry)[tool];
            return format != null ? format.forLlm(value) : JSON.stringify(value, null, 2);
        }
    },

    /** 原始输出 → 界面一行短话：字符串原样返回；未登记工具或没有该形态摘要时返回 undefined。 */
    summarize(tool: string, value: unknown): string | undefined {
        if (typeof value === "string") {
            return value;
        } else {
            const format = (ToolResultFormats as ToolResultFormatsRegistry)[tool];
            if (format == null || value == null || typeof value !== "object" || Array.isArray(value)) {
                return undefined;
            } else {
                return format.summarize(value);
            }
        }
    },

    /** 工具失败 → 给模型看的 `Error:` 文案；取消（TOOL_CANCELLED）是控制流信号，文案不带前缀。 */
    error(error: unknown): string {
        // 取消是控制流信号不是错误（TOOL_CANCELLED）：文案不带 `Error:` 前缀，不产出 summary。
        if (AppErrorOps.is(error, "TOOL_CANCELLED")) {
            return "工具调用已取消";
        } else {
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
        }
    },
} as const;
