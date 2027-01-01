/**
 * 批注：输入框里的未发送草稿，随 ComposerDraft 持久化（由 ComposerDraftService 统一读写 session kkv）；
 * 发送后原样成为消息上 `kind: "annotate"` 的附件。
 * 只读认识的键，其余键一律忽略；结构不符与区间规则失败沿 `Result.err` 返回，不抛。
 *
 * @module domain/model/chat/annotate-draft.schema
 */

import {AppError} from "@/api/common/errors/app-error.js";
import {Result} from "@/api/common/errors/result.js";
import {SerializationDecode} from "@/api/common/serialization/serialization-decode.js";
import {Guards} from "@/api/common/util/guards.js";

type AnnotateDraftFields = {id: string; path: string; originalText: string; userAnnotation: string; renderStart?: number; renderEnd?: number; startLine?: number; endLine?: number};

/**
 * 单条工作区（真 VFS path）批注。
 *
 * **预览投影权威**（新稿）：半开 `renderStart` / `renderEnd`（`[start, end)`），
 * 相对 MD 渲染后、Recogito 所挂容器的可见正文（UTF-16，与 Recogito `target.selector` 一致）。
 * 缺省的是没有渲染区间的旧草稿，这类草稿不投影高亮，但发送照常。
 * nm-style: keep-public — AnnotateDraft 类型源与单测入口。
 */
export class AnnotateDraft {
    declare readonly kind: "annotate";
    declare readonly id: string;
    declare readonly path: string;
    /** Recogito quote（划词原文）。 */
    declare readonly originalText: string;
    declare readonly userAnnotation: string;
    /**
     * MD 渲染正文 / Recogito 容器坐标系半开起点（UTF-16 code unit；`[renderStart, renderEnd)`）。
     * 新稿必写；缺省兼容仅有旧 VFS offset 的存量草稿。
     */
    declare readonly renderStart?: number;
    /** MD 渲染正文 / Recogito 容器坐标系半开终点（不含）；须严格大于 `renderStart`。 */
    declare readonly renderEnd?: number;
    /** 批注所在的源文件行窗口（1-based，含）。发送时由核心按划词原文反查补上，给模型读附件时多一个位置提示。 */
    declare readonly startLine?: number;
    declare readonly endLine?: number;

    constructor(fields: AnnotateDraftFields) {
        Object.assign(this, {kind: "annotate" as const}, fields);
    }
}

export const AnnotateDraftSchema = {
    /** 草稿解码；`prefix` 是外层容器里的路径前缀（根上为空串）。 */
    decode(raw: unknown, prefix = ""): Result<AnnotateDraft, AppError> {
        if (!Guards.isRecord(raw)) {
            return Result.err(SerializationDecode.invalid(prefix, "object"));
        }
        if (raw.kind !== undefined && raw.kind !== "annotate") {
            return Result.err(SerializationDecode.invalid(prefix === "" ? "kind" : `${prefix}.kind`, '"annotate"'));
        }
        if (!Guards.isNonEmptyString(raw.id)) {
            return Result.err(SerializationDecode.invalid(prefix === "" ? "id" : `${prefix}.id`, "non-empty string"));
        }
        if (!Guards.isNonEmptyString(raw.path)) {
            return Result.err(SerializationDecode.invalid(prefix === "" ? "path" : `${prefix}.path`, "non-empty string"));
        }
        if (typeof raw.originalText !== "string") {
            return Result.err(SerializationDecode.invalid(prefix === "" ? "originalText" : `${prefix}.originalText`, "string"));
        }
        if (typeof raw.userAnnotation !== "string") {
            return Result.err(SerializationDecode.invalid(prefix === "" ? "userAnnotation" : `${prefix}.userAnnotation`, "string"));
        }
        if (raw.renderStart !== undefined && !(typeof raw.renderStart === "number" && Number.isInteger(raw.renderStart) && raw.renderStart >= 0)) {
            return Result.err(SerializationDecode.invalid(prefix === "" ? "renderStart" : `${prefix}.renderStart`, "non-negative integer"));
        }
        if (raw.renderEnd !== undefined && !(typeof raw.renderEnd === "number" && Number.isInteger(raw.renderEnd) && raw.renderEnd >= 0)) {
            return Result.err(SerializationDecode.invalid(prefix === "" ? "renderEnd" : `${prefix}.renderEnd`, "non-negative integer"));
        }
        if (raw.startLine !== undefined && !(typeof raw.startLine === "number" && Number.isInteger(raw.startLine) && raw.startLine >= 1)) {
            return Result.err(SerializationDecode.invalid(prefix === "" ? "startLine" : `${prefix}.startLine`, "positive integer"));
        }
        if (raw.endLine !== undefined && !(typeof raw.endLine === "number" && Number.isInteger(raw.endLine) && raw.endLine >= 1)) {
            return Result.err(SerializationDecode.invalid(prefix === "" ? "endLine" : `${prefix}.endLine`, "positive integer"));
        }
        if ((raw.renderStart === undefined) !== (raw.renderEnd === undefined)) {
            return Result.err(new AppError("CHAT_INVALID_ARGUMENT", {descriptor: {key: "error.chat.annotate_render_range_pair_required"}}));
        }
        if (raw.renderStart !== undefined && raw.renderEnd !== undefined && raw.renderStart >= raw.renderEnd) {
            return Result.err(new AppError("CHAT_INVALID_ARGUMENT", {descriptor: {key: "error.chat.annotate_render_range_order"}}));
        }
        return Result.ok(new AnnotateDraft({id: raw.id, path: raw.path, originalText: raw.originalText, userAnnotation: raw.userAnnotation, renderStart: raw.renderStart, renderEnd: raw.renderEnd, startLine: raw.startLine, endLine: raw.endLine}));
    },
} as const;
