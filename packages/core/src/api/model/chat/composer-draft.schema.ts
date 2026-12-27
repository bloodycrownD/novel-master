/**
 * Composer 草稿 wire 类型与 zod 校验（session kkv `composer` 域 `draft` 键）。
 *
 * 形状 `{ text, attachments, tokenRanges?, annotates }`；attachments **仅** `source === 'attach'`
 *（解析时规范化剥掉 workplace / user_ops）；tokenRanges 为可选的确认胶囊区间，
 * 语义上 `undefined`（旧草稿，允许兜底扫描）≠ `[]`（确认无胶囊）；annotates 是
 * 未发送的批注草稿，随整份草稿一起持久化（由 ComposerDraftService 统一读写）。
 *
 * @module domain/model/chat/composer-draft.schema
 */

import { z } from "zod";
import { Guards } from "@/api/common/util/guards.js";
import { annotateDraftSchema, type AnnotateDraft } from "./annotate-draft.schema.js";
import { messageAttachmentObjectSchema, messageAttachmentSchema, type MessageAttachment } from "../message/message-attachment.schema.js";

/** Composer 草稿中允许持久的附件（仅 attach）。 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- 仅作为 ComposerDraftAttachment 的类型源，运行期由 messageAttachmentSchema 校验
const composerDraftAttachmentSchema = messageAttachmentObjectSchema.omit({ source: true }).extend({ source: z.literal("attach") });

type ComposerDraftAttachment = z.infer<typeof composerDraftAttachmentSchema>;

/**
 * 单个确认胶囊区间：`[start, end)`，UTF-16 码元偏移。
 *
 * 只校验形状（非负整数 + `start < end`）。**零长度区间一律拒收**：JS 侧 remap 会保留
 * 零长度区间、native 侧 `RangeEditAdjustment` 会剔除，两侧行为不一，不让它进 wire。
 * `text.length` 越界、区间有序性、重叠都不在 schema 层校验——越界由消费侧防御。
 */
const composerDraftTokenRangeShape = z.object({
    start: z.number().int().nonnegative(),
    end: z.number().int().nonnegative(),
});

const composerDraftTokenRangeSchema = composerDraftTokenRangeShape.refine((range) => range.start < range.end, { message: "error.chat.composer_token_range_order" });

const composerDraftTokenRangesSchema = z.array(composerDraftTokenRangeSchema);

/** Composer 草稿中的确认胶囊区间（storage 层与 UI 的 token-ranges 共用）。 */
export type ComposerDraftTokenRange = z.infer<typeof composerDraftTokenRangeSchema>;

/**
 * Composer 草稿对象。
 *
 * nm-style: keep-public — 草稿写侧 schema 与单测入口。
 */
export const composerDraftSchema = z.object({
    text: z.string(),
    attachments: z.array(messageAttachmentSchema).transform((items) => items.filter((item): item is ComposerDraftAttachment => item.source === "attach")),
    /**
   * 确认胶囊区间。**不设 default**：`undefined`（旧草稿，允许消费侧兜底扫描）
   * 与 `[]`（确认无胶囊，禁止扫描）语义不同，不能被默认值抹平。
   */
    tokenRanges: composerDraftTokenRangesSchema.optional(),
    /** 未发送的批注草稿；随整份草稿持久化，读侧缺省补 `[]`。 */
    annotates: z.array(annotateDraftSchema),
}).strict();

/**
 * Composer 草稿（`ComposerDraftSchema.parseJson` 返回类型）。
 *
 * nm-style: keep-public — parseJson 返回类型，两端输入框的草稿契约。
 */
export type ComposerDraft = z.infer<typeof composerDraftSchema>;

/** save 写侧入参：只改正文/附件/区间，annotates 由服务保留。 */
export type ComposerDraftSaveInput = {
    text: string;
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

export const ComposerDraftSchema = {
    /** 类型守卫：附件是否为 attach 源。 */
    isAttachment(item: MessageAttachment): item is ComposerDraftAttachment {
        return item.source === "attach";
    },

    /**
   * 解析草稿 JSON；NULL/空/非法 → 空草稿。含非 attach 的附件会被剥掉。
   *
   * 口径（逐条降级，与 `MessageAttachmentSchema.parseJson` 对齐）：**非法附件/非法批注
   * 逐条丢弃、正文永不因它们而丢**；只有顶层不是 record 形状时才整体降级为空草稿。
   * 附件形态跨版本演进过，整对象一次判废会让「一条坏附件」把用户写了一半的正文一起吃掉。
   * 写侧（serializeJson）保持严格，宽容不回灌。
   *
   * `tokenRanges` 同属「坏了只丢自己」：字段缺失或非法 → 结果对象**不含该自有键**
   * （等价于「旧草稿，允许兜底扫描」），text/attachments/annotates 照常保留。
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
        // 逐条降级，并在收窄时完成来源分档：非 attach 源直接丢掉，正文永不因附件而丢。
        const attachments = items.flatMap((item) => {
            const result = messageAttachmentSchema.safeParse(item);
            return result.success && ComposerDraftSchema.isAttachment(result.data) ? [result.data] : [];
        });
        // 批注逐条校验，非法项丢弃、合法项保序保留；缺省/非数组 → []。
        const annotateItems = Array.isArray(parsed.annotates) ? parsed.annotates : [];
        const annotates = annotateItems.flatMap((item) => {
            const result = annotateDraftSchema.safeParse(item);
            return result.success ? [result.data] : [];
        });
        // 逐字段重建而不直接回解析结果：tokenRanges 缺失/非法时**不写自有键**，
        // 否则 zod optional 自带的 `tokenRanges: undefined` 会让既有
        // `node:assert/strict` deepEqual 断言（`{ text, attachments, annotates }` 形状）翻红。
        const draft: ComposerDraft = { text, attachments, annotates };
        if (parsed.tokenRanges !== undefined) {
            const ranges = composerDraftTokenRangesSchema.safeParse(parsed.tokenRanges);
            if (ranges.success) draft.tokenRanges = ranges.data;
        }
        return draft;
    },

    /**
   * 序列化草稿；空正文、无附件且无批注 → `null`（等价清空，不写空对象；
   * 只有批注的草稿仍然写出 JSON）。写入前规范化：附件仅保留 `source === 'attach'`，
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
        const attachments = draft.attachments.filter(ComposerDraftSchema.isAttachment);
        const annotates = (draft.annotates ?? []).flatMap((item) => {
            const result = annotateDraftSchema.safeParse(item);
            return result.success ? [result.data] : [];
        });
        if (draft.text === "" && attachments.length === 0 && annotates.length === 0) {
            return null;
        }
        const normalized: ComposerDraft = { text: draft.text, attachments, annotates };
        if (draft.tokenRanges !== undefined) {
            normalized.tokenRanges = draft.tokenRanges.filter((range): range is ComposerDraftTokenRange => composerDraftTokenRangeSchema.safeParse(range).success);
        }
        return JSON.stringify(normalized);
    },
} as const;
