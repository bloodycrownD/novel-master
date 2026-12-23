/**
 * 工具结果展示入口（ToolResultFormatter）：读取 tool_result 块里的原始 Result，
 * 按工具名算出给模型看的文本与界面一行短话，并把错误转成 `Error:` 文案。
 *
 * @module domain/component/tool/tool-result.formatter
 */

import { AppErrorOps } from "@/api/common/errors/app-error.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { ErrorGuards } from "@/api/common/errors/error-guards.js";
import { DOMAIN_RANGES } from "@/api/common/errors/error-domain.js";
import type { ToolResultBlock } from "@/api/model/message/content-block.js";
import { TdbcError } from "@/api/driver/tdbc.js";
import { isVfsError } from "@/internal/domain/component/common/error-domain-guards.js";
import { VfsErrorForLlm } from "@/internal/domain/component/vfs/vfs-llm-error-formatter.js";
import type { ZodIssue } from "zod";
import { ToolResultFormats, type ToolResultFormatsRegistry } from "./tool-result-formats.registry.js";

/** 错误在内存实例与线上普通对象两种形态下的共同字段视图。 */
interface ToolErrorView {
    readonly key?: unknown;
    readonly name?: unknown;
    readonly code?: unknown;
    readonly message?: unknown;
    readonly details?: unknown;
    readonly cause?: unknown;
}

export const ToolResultFormatter = {
    /** tool_result 块 → 给模型看的文本：字符串原样；登记表命中走工具解析器；未登记序列化 JSON。 */
    forLlm(block: ToolResultBlock): string {
        let text: string;
        if (block.result.ok) {
            const value = block.result.value;
            if (typeof value === "string") {
                text = value;
            } else if (value != null && typeof value === "object" && !Array.isArray(value)) {
                const format = Object.hasOwn(ToolResultFormats, block.tool) ? (ToolResultFormats as ToolResultFormatsRegistry)[block.tool] : undefined;
                text = format != null ? format.forLlm(value) : JSON.stringify(value, null, 2);
            } else {
                text = JSON.stringify(value, null, 2);
            }
        } else {
            text = ToolResultFormatter.error(block.result.error);
        }
        return text;
    },

    /** tool_result 块 → 界面一行短话：成功时字符串输出与未登记/无摘要形态返回 undefined，失败返回 error 的 message。 */
    summarize(block: ToolResultBlock): string | undefined {
        if (block.result.ok) {
            const value = block.result.value;
            if (value != null && typeof value === "object" && !Array.isArray(value)) {
                const format = Object.hasOwn(ToolResultFormats, block.tool) ? (ToolResultFormats as ToolResultFormatsRegistry)[block.tool] : undefined;
                return format != null ? format.summarize(value) : undefined;
            }
            return undefined;
        }
        const error = block.result.error;
        let message = String(error);
        if (typeof error === "object" && error !== null && typeof (error as { readonly message?: unknown }).message === "string") {
            message = (error as { readonly message: string }).message;
        }
        return message;
    },

    /** 工具失败 → 给模型看的 `Error:` 文案；取消（TOOL_CANCELLED）是控制流信号，文案不带前缀。 */
    error(error: unknown): string {
        const record = typeof error === "object" && error !== null ? (error as ToolErrorView) : undefined;
        // 取消是控制流信号不是错误（TOOL_CANCELLED）：运行时实例与读回的线上形态都判，文案不带 `Error:` 前缀。
        const cancelled = AppErrorOps.is(error, "TOOL_CANCELLED") || record?.key === "TOOL_CANCELLED" || record?.name === "TOOL_CANCELLED";
        if (!cancelled) {
            const code = typeof record?.code === "number" ? record.code : undefined;
            const inToolDomain = ErrorGuards.inDomain(error, "TOOL") || (code != null && code >= DOMAIN_RANGES.TOOL[0] && code <= DOMAIN_RANGES.TOOL[1]);
            let message: string;
            if (inToolDomain) {
                let details: { readonly issues?: unknown; readonly cause?: unknown } | undefined;
                if (record?.details != null && typeof record.details === "object") {
                    details = record.details as { readonly issues?: unknown; readonly cause?: unknown };
                }
                if (record?.key === "TOOL_INVALID_ARGUMENT" && Array.isArray(details?.issues)) {
                    const issues = details.issues as readonly ZodIssue[];
                    const summary = issues.map((i) => i.message).join("; ");
                    message = summary.length > 0 ? summary : String(record.message ?? "");
                } else {
                    const cause = record?.cause ?? details?.cause;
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
                        let causeRecord: { readonly key?: unknown; readonly message?: unknown } | undefined;
                        if (typeof cause === "object" && cause !== null) {
                            causeRecord = cause as { readonly key?: unknown; readonly message?: unknown };
                        }
                        if (vfsError != null) {
                            message = VfsErrorForLlm.format(vfsError);
                        } else if (AppErrorOps.is(cause) || (typeof causeRecord?.key === "string" && typeof causeRecord.message === "string")) {
                            message = VfsErrorForLlm.format(cause as AppError);
                        } else if (cause instanceof Error) {
                            message = cause.message;
                        } else if (typeof causeRecord?.message === "string") {
                            message = causeRecord.message;
                        } else {
                            message = String(cause);
                        }
                    } else {
                        message = typeof record?.message === "string" ? record.message : String(error);
                    }
                }
            } else if (typeof record?.message === "string") {
                message = record.message;
            } else if (error instanceof Error) {
                message = error.message;
            } else {
                message = String(error);
            }
            return `Error: ${message}`;
        }
        return "工具调用已取消";
    },
} as const;
