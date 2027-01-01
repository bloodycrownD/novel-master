/**
 * Composer 草稿 wire 类型与手写校验（session kkv `composer` 域 `draft` 键）。
 *
 * 形状 `{ text, attachments, tokenRanges?, annotates }`；attachments 只有文件 / 目录 / 技能引用
 *（批注单独在 annotates 里，按 id 增删改）；tokenRanges 为可选的确认胶囊区间，
 * 语义上 `undefined`（旧草稿，允许兜底扫描）≠ `[]`（确认无胶囊）；annotates 是
 * 未发送的批注草稿，随整份草稿一起持久化（由 ComposerDraftService 统一读写）。
 * 只读认识的键，其余键一律忽略；结构不符与区间规则失败沿 `Result.err` 返回，不抛。
 *
 * @module domain/model/chat/composer-draft.schema
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { Guards } from "@/api/common/util/guards.js";
import { AnnotateDraftSchema, type AnnotateDraft } from "./annotate-draft.schema.js";
import { MessageAttachmentSchema, type MessageAttachment, type RefAttachment } from "../message/message-attachment.schema.js";

/** Composer 草稿 attachments 里允许的附件：除批注外的全部（批注单独在 annotates 里）。 */
export type ComposerDraftAttachment = RefAttachment;

/**
 * 单个确认胶囊区间：`[start, end)`，UTF-16 码元偏移。
 *
 * 只校验形状（非负整数 + `start < end`）。**零长度区间一律拒收**：JS 侧 remap 会保留
 * 零长度区间、native 侧 `RangeEditAdjustment` 会剔除，两侧行为不一，不让它进 wire。
 * `text.length` 越界、区间有序性、重叠都不在 schema 层校验——越界由消费侧防御。
 */
export interface ComposerDraftTokenRange {
    start: number;
    end: number;
}

/**
 * Composer 草稿对象。
 *
 * nm-style: keep-public — 草稿写侧 schema 与单测入口。
 */
export interface ComposerDraft {
    text: string;
    attachments: ComposerDraftAttachment[];
    /**
     * 确认胶囊区间。**不设 default**：`undefined`（旧草稿，允许消费侧兜底扫描）
     * 与 `[]`（确认无胶囊，禁止扫描）语义不同，不能被默认值抹平。
     */
    tokenRanges?: ComposerDraftTokenRange[];
    /** 未发送的批注草稿；随整份草稿持久化，读侧缺省补 `[]`。 */
    annotates: AnnotateDraft[];
}

/** save 写侧入参：只改正文/附件/区间，annotates 由服务保留。 */
export type ComposerDraftSaveInput = {
    text: string;
    /** 引用类附件；调用方混进来的批注由 serializeJson 剥掉。 */
    attachments: readonly MessageAttachment[];
    /** 确认胶囊区间；`undefined` 表示不写字段，见 D1 的 undefined ≠ `[]` 口径。 */
    tokenRanges?: readonly ComposerDraftTokenRange[];
};

/** 空草稿（等价于 kkv 键缺失）。 */
const EMPTY_COMPOSER_DRAFT: ComposerDraft = {
    text: "",
    attachments: [],
    annotates: [],
};

/** `composer_draft` JSON 写侧入参（`tokenRanges` 缺失表示不写该字段；`annotates` 缺省 `[]`）。 */
type ComposerDraftInput = ComposerDraftSaveInput & { annotates?: readonly AnnotateDraft[] };

/** 单个确认胶囊区间解码。 */
function decodeTokenRange(raw: unknown, prefix: string): Result<ComposerDraftTokenRange, AppError> {
    if (!Guards.isRecord(raw)) {
        return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: [prefix, `expected object`].filter(Boolean).join(": ")}));
    }
    if (!(typeof raw.start === "number" && Number.isInteger(raw.start) && raw.start >= 0)) {
        return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: [(prefix === "" ? "start" : `${prefix}.start`), `expected non-negative integer`].filter(Boolean).join(": ")}));
    }
    if (!(typeof raw.end === "number" && Number.isInteger(raw.end) && raw.end >= 0)) {
        return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: [(prefix === "" ? "end" : `${prefix}.end`), `expected non-negative integer`].filter(Boolean).join(": ")}));
    }
    if (raw.start >= raw.end) {
        return Result.err(new AppError("CHAT_INVALID_ARGUMENT", { descriptor: { key: "error.chat.composer_token_range_order" } }));
    }
    const start = raw.start;
    const end = raw.end;
    return Result.ok({ start, end });
}

/** 确认胶囊区间数组解码；元素错误路径带下标前缀。 */
function decodeTokenRanges(raw: unknown, prefix: string): Result<ComposerDraftTokenRange[], AppError> {
    if (Array.isArray(raw)) {
        const ranges: ComposerDraftTokenRange[] = [];
        for (const [index, item] of raw.entries()) {
            const decoded = decodeTokenRange(item, (prefix === "" ? String(index) : `${prefix}.${index}`));
            if (!decoded.ok) {
                return Result.err(decoded.error);
            }
            ranges.push(decoded.value);
        }
        return Result.ok(ranges);
    }
    return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: [prefix, `expected array`].filter(Boolean).join(": ")}));
}

export const ComposerDraftSchema = {
    /** 类型守卫：附件是否属于 attachments（批注不算，它单独在 annotates 里）。 */
    isRef(item: MessageAttachment): item is ComposerDraftAttachment {
        return item.kind !== "annotate";
    },

    /** 整份草稿解码；只读认识的键，非 attach 附件规范化剥掉。 */
    decode(raw: unknown): Result<ComposerDraft, AppError> {
        if (!Guards.isRecord(raw)) {
            return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `expected object`}));
        }
        if (typeof raw.text !== "string") {
            return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `text: expected string`}));
        }
        if (!Array.isArray(raw.attachments)) {
            return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `attachments: expected array`}));
        }
        if (raw.tokenRanges !== undefined && !Array.isArray(raw.tokenRanges)) {
            return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `tokenRanges: expected array`}));
        }
        if (!Array.isArray(raw.annotates)) {
            return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `annotates: expected array`}));
        }
        const text = raw.text;
        const attachments: ComposerDraftAttachment[] = [];
        for (const [index, item] of raw.attachments.entries()) {
            const decoded = MessageAttachmentSchema.decode(item, `attachments.${index}`);
            if (!decoded.ok) {
                return Result.err(decoded.error);
            }
            if (decoded.value !== null && ComposerDraftSchema.isRef(decoded.value)) {
                attachments.push(decoded.value);
            }
        }
        let tokenRanges: ComposerDraftTokenRange[] | undefined;
        if (raw.tokenRanges !== undefined) {
            const decoded = decodeTokenRanges(raw.tokenRanges, "tokenRanges");
            if (!decoded.ok) {
                return Result.err(decoded.error);
            }
            tokenRanges = decoded.value;
        }
        const annotates: AnnotateDraft[] = [];
        for (const [index, item] of raw.annotates.entries()) {
            const decoded = AnnotateDraftSchema.decode(item, `annotates.${index}`);
            if (!decoded.ok) {
                return Result.err(decoded.error);
            }
            annotates.push(decoded.value);
        }
        return Result.ok({ text, attachments, ...(tokenRanges !== undefined ? { tokenRanges } : {}), annotates });
    },

    /**
     * 解析草稿 JSON；NULL/空/非法 → 空草稿。批注和认不出的旧附件会被剥掉。
     *
     * 口径（逐条降级）：**非法附件/非法批注逐条丢弃、正文永不因它们而丢**；
     * 只有顶层不是 record 形状时才整体降级为空草稿。
     * 附件形态跨版本演进过，整对象一次判废会让「一条坏附件」把用户写了一半的正文一起吃掉。
     * 写侧（serializeJson）保持严格，宽容不回灌。
     *
     * `tokenRanges` 同属「坏了只丢自己」：字段缺失或非法 → 结果对象**不含该自有键**
     *（等价于「旧草稿，允许兜底扫描」），text/attachments/annotates 照常保留。
     * `annotates` 缺省/非数组 → `[]`（旧 JSON 没有该字段，读起来自然得到空数组）。
     */
    parseJson(raw: string | null | undefined): ComposerDraft {
        if (raw == null || raw === "") {
            return { ...EMPTY_COMPOSER_DRAFT, attachments: [], annotates: [] };
        }
        let parsed: unknown;
        try {
            parsed = JSON.parse(raw);
        } catch {
            return { ...EMPTY_COMPOSER_DRAFT, attachments: [], annotates: [] };
        }
        // 守卫：parsed 可能是 number / string / array / null，形状不对时无粒度可 salv。
        if (!Guards.isRecord(parsed)) {
            return { ...EMPTY_COMPOSER_DRAFT, attachments: [], annotates: [] };
        }
        // text 单独取，让「正文不因附件而丢」成为结构性保证，而不是靠运气。
        const text = typeof parsed.text === "string" ? parsed.text : "";
        const items = Array.isArray(parsed.attachments) ? parsed.attachments : [];
        // 逐条降级：认不出的附件直接丢掉，正文永不因附件而丢。
        const attachments = items.flatMap((item) => {
            const decoded = MessageAttachmentSchema.decode(item);
            return decoded.ok && decoded.value !== null && ComposerDraftSchema.isRef(decoded.value) ? [decoded.value] : [];
        });
        // 批注逐条校验，非法项丢弃、合法项保序保留；缺省/非数组 → []。
        const annotateItems = Array.isArray(parsed.annotates) ? parsed.annotates : [];
        const annotates = annotateItems.flatMap((item) => {
            const decoded = AnnotateDraftSchema.decode(item);
            return decoded.ok ? [decoded.value] : [];
        });
        // 逐字段重建而不直接回解析结果：tokenRanges 缺失/非法时不写自有键，
        // 否则带 undefined 的自有键会让既有 `node:assert/strict` deepEqual 断言翻红。
        const draft: ComposerDraft = { text, attachments, annotates };
        if (parsed.tokenRanges !== undefined) {
            const ranges = decodeTokenRanges(parsed.tokenRanges, "tokenRanges");
            if (ranges.ok) {
                draft.tokenRanges = ranges.value;
            }
        }
        return draft;
    },

    /**
     * 序列化草稿；空正文、无附件且无批注 → `null`（等价清空，不写空对象；
     * 只有批注的草稿仍然写出 JSON）。写入前规范化：attachments 里剥掉批注，
     * 批注逐条按 schema 过滤非法项（缺省 `[]`）。
     *
     * `tokenRanges` 有值时**过滤非法区间后透传**：丢掉 `start >= end`、负数、非整数等坏条目，
     * 其余照写；全被过滤写 `[]`，**不抛错**——落库链永不被 ranges 炸，与 parse 同口径。
     * `undefined`（旧草稿语义，允许兜底扫描）不写该字段；`[]`（确认无胶囊）照写。
     */
    serializeJson(draft: ComposerDraftInput | null | undefined): string | null {
        if (draft == null) {
            return null;
        }
        const attachments = draft.attachments.filter(ComposerDraftSchema.isRef);
        const annotates = (draft.annotates ?? []).flatMap((item) => {
            const decoded = AnnotateDraftSchema.decode(item);
            return decoded.ok ? [decoded.value] : [];
        });
        if (draft.text !== "" || attachments.length !== 0 || annotates.length !== 0) {
            const normalized: ComposerDraft = { text: draft.text, attachments, annotates };
            if (draft.tokenRanges !== undefined) {
                normalized.tokenRanges = draft.tokenRanges.filter((range): range is ComposerDraftTokenRange => decodeTokenRange(range, "tokenRanges").ok);
            }
            return JSON.stringify(normalized);
        }
        return null;
    },
} as const;
