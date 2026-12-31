/**
 * 批注回合态草稿（→ `runAgentTurn` 入参）。
 * 允许进程内随 ComposerDraft 持久化（由 ComposerDraftService 统一读写 session kkv）。
 * 只读认识的键，其余键一律忽略；结构不符与区间规则失败沿 `Result.err` 返回，不抛。
 *
 * @module domain/model/chat/annotate-draft.schema
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { SerializationDecode } from "@/api/common/serialization/serialization-decode.js";
import { Guards } from "@/api/common/util/guards.js";

/**
 * 单条未发送工作区（真 VFS path）批注草稿。
 *
 * **预览投影权威**（新稿）：半开 `renderStart` / `renderEnd`（`[start, end)`），
 * 相对 MD 渲染后、Recogito 所挂容器的可见正文（UTF-16，与 Recogito `target.selector` 一致）。
 *
 * `startOffset` / `endOffset` / 行列：旧 VFS soft offset 路径，可读可写以兼容存量；
 * **不再作为预览投影权威**（A12：仅有旧 offset 的草稿可不投影高亮，chip/详情/发送仍可用）。
 *
 * nm-style: keep-public — AnnotateDraft 类型源与单测入口。
 */
export interface AnnotateDraft {
    id: string;
    path: string;
    /** Recogito quote（划词原文）。 */
    originalText: string;
    userAnnotation: string;
    /**
     * MD 渲染正文 / Recogito 容器坐标系半开起点（UTF-16 code unit；`[renderStart, renderEnd)`）。
     * 新稿必写；缺省兼容仅有旧 VFS offset 的存量草稿。
     */
    renderStart?: number;
    /**
     * MD 渲染正文 / Recogito 容器坐标系半开终点（不含）；须严格大于 `renderStart`。
     */
    renderEnd?: number;
    /**
     * 旧 VFS soft offset 起点（UTF-16；相对 VFS 全文；`[startOffset, endOffset)`）。
     * 非预览投影权威；缺省兼容旧草稿。
     */
    startOffset?: number;
    /**
     * 旧 VFS soft offset 终点（不含）；须严格大于 `startOffset`。非预览投影权威。
     */
    endOffset?: number;
    /** 宽松窗口起始行（1-based，含）；由 offset 派生；非预览投影权威。 */
    startLine?: number;
    /** 宽松窗口结束行（1-based，含）；非预览投影权威。 */
    endLine?: number;
    /** 起始列（1-based，含）；缺省表示自行首；非预览投影权威。 */
    startCol?: number;
    /** 结束列（1-based，含）；缺省表示至行尾；非预览投影权威。 */
    endCol?: number;
}

/** 嵌套字段路径：根前缀为空时直接给字段名，否则点号分级。 */
function childPath(prefix: string, key: string): string {
    return prefix === "" ? key : `${prefix}.${key}`;
}

/** 非负整数（0-based offset）。 */
function isNonNegativeInteger(value: unknown): value is number {
    return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

/** 正整数（1-based 行列）。 */
function isPositiveInteger(value: unknown): value is number {
    return typeof value === "number" && Number.isInteger(value) && value >= 1;
}

export const AnnotateDraftSchema = {
    /** 草稿解码；`prefix` 是外层容器里的路径前缀（根上为空串）。 */
    decode(raw: unknown, prefix = ""): Result<AnnotateDraft, AppError> {
        if (!Guards.isRecord(raw)) {
            return Result.err(SerializationDecode.invalid(prefix, "object"));
        }
        if (!Guards.isNonEmptyString(raw.id)) {
            return Result.err(SerializationDecode.invalid(childPath(prefix, "id"), "non-empty string"));
        }
        if (!Guards.isNonEmptyString(raw.path)) {
            return Result.err(SerializationDecode.invalid(childPath(prefix, "path"), "non-empty string"));
        }
        if (typeof raw.originalText !== "string") {
            return Result.err(SerializationDecode.invalid(childPath(prefix, "originalText"), "string"));
        }
        if (typeof raw.userAnnotation !== "string") {
            return Result.err(SerializationDecode.invalid(childPath(prefix, "userAnnotation"), "string"));
        }
        if (raw.renderStart !== undefined && !isNonNegativeInteger(raw.renderStart)) {
            return Result.err(SerializationDecode.invalid(childPath(prefix, "renderStart"), "non-negative integer"));
        }
        if (raw.renderEnd !== undefined && !isNonNegativeInteger(raw.renderEnd)) {
            return Result.err(SerializationDecode.invalid(childPath(prefix, "renderEnd"), "non-negative integer"));
        }
        if (raw.startOffset !== undefined && !isNonNegativeInteger(raw.startOffset)) {
            return Result.err(SerializationDecode.invalid(childPath(prefix, "startOffset"), "non-negative integer"));
        }
        if (raw.endOffset !== undefined && !isNonNegativeInteger(raw.endOffset)) {
            return Result.err(SerializationDecode.invalid(childPath(prefix, "endOffset"), "non-negative integer"));
        }
        if (raw.startLine !== undefined && !isPositiveInteger(raw.startLine)) {
            return Result.err(SerializationDecode.invalid(childPath(prefix, "startLine"), "positive integer"));
        }
        if (raw.endLine !== undefined && !isPositiveInteger(raw.endLine)) {
            return Result.err(SerializationDecode.invalid(childPath(prefix, "endLine"), "positive integer"));
        }
        if (raw.startCol !== undefined && !isPositiveInteger(raw.startCol)) {
            return Result.err(SerializationDecode.invalid(childPath(prefix, "startCol"), "positive integer"));
        }
        if (raw.endCol !== undefined && !isPositiveInteger(raw.endCol)) {
            return Result.err(SerializationDecode.invalid(childPath(prefix, "endCol"), "positive integer"));
        }
        if ((raw.renderStart === undefined) !== (raw.renderEnd === undefined)) {
            return Result.err(new AppError("CHAT_INVALID_ARGUMENT", { descriptor: { key: "error.chat.annotate_render_range_pair_required" } }));
        }
        if (raw.renderStart !== undefined && raw.renderEnd !== undefined && raw.renderStart >= raw.renderEnd) {
            return Result.err(new AppError("CHAT_INVALID_ARGUMENT", { descriptor: { key: "error.chat.annotate_render_range_order" } }));
        }
        if ((raw.startOffset === undefined) !== (raw.endOffset === undefined)) {
            return Result.err(new AppError("CHAT_INVALID_ARGUMENT", { descriptor: { key: "error.chat.annotate_offset_pair_required" } }));
        }
        if (raw.startOffset !== undefined && raw.endOffset !== undefined && raw.startOffset >= raw.endOffset) {
            return Result.err(new AppError("CHAT_INVALID_ARGUMENT", { descriptor: { key: "error.chat.annotate_offset_order" } }));
        }
        const id = raw.id;
        const path = raw.path;
        const originalText = raw.originalText;
        const userAnnotation = raw.userAnnotation;
        const renderStart = raw.renderStart;
        const renderEnd = raw.renderEnd;
        const startOffset = raw.startOffset;
        const endOffset = raw.endOffset;
        const startLine = raw.startLine;
        const endLine = raw.endLine;
        const startCol = raw.startCol;
        const endCol = raw.endCol;
        return Result.ok({
            id,
            path,
            originalText,
            userAnnotation,
            ...(renderStart !== undefined ? { renderStart } : {}),
            ...(renderEnd !== undefined ? { renderEnd } : {}),
            ...(startOffset !== undefined ? { startOffset } : {}),
            ...(endOffset !== undefined ? { endOffset } : {}),
            ...(startLine !== undefined ? { startLine } : {}),
            ...(endLine !== undefined ? { endLine } : {}),
            ...(startCol !== undefined ? { startCol } : {}),
            ...(endCol !== undefined ? { endCol } : {}),
        });
    },

    /** `path.includes('__message__:')` → 历史消息批注伪 path（Undo 恢复须跳过）。 */
    isMessagePath(path: string | null | undefined): boolean {
        return typeof path === "string" && path.includes("__message__:");
    },
} as const;
