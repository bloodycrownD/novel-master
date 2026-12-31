import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { AppError } from "../../src/api/common/errors/app-error.js";
import type { Result } from "../../src/api/common/errors/result.js";
import { AnnotateDraftSchema } from "../../src/api/model/chat/annotate-draft.schema.js";
import { ComposerDraftSchema } from "../../src/api/model/chat/composer-draft.schema.js";
import { MessageAttachmentSchema } from "../../src/api/model/message/message-attachment.schema.js";

const ATTACHMENT = {
    name: "/notes/a.md",
    source: "attach" as const,
    type: "text" as const,
    content: null,
    path: "/notes/a.md",
    action: "userAttach" as const,
};

const ANNOTATE = {
    id: "a1",
    path: "/ch.md",
    originalText: "原文",
    userAnnotation: "批注",
    renderStart: 0,
    renderEnd: 4,
    startOffset: 10,
    endOffset: 14,
    startLine: 2,
    endLine: 2,
    startCol: 1,
    endCol: 4,
};

const DRAFT = {
    text: "草稿正文",
    attachments: [ATTACHMENT],
    tokenRanges: [{ start: 0, end: 3 }],
    annotates: [ANNOTATE],
};

function failureOf<T>(decoded: Result<T, AppError>): AppError {
    assert.equal(decoded.ok, false, `expected decode failure, got ${JSON.stringify(decoded.ok ? decoded.value : null)}`);
    assert.ok(!decoded.ok);
    return decoded.error;
}

function successOf<T>(decoded: Result<T, AppError>): T {
    assert.equal(decoded.ok, true, `expected decode success, got ${JSON.stringify(decoded.ok ? null : decoded.error.message)}`);
    assert.ok(decoded.ok);
    return decoded.value;
}

function assertBusinessError(decoded: Result<unknown, AppError>, messageKey: string): AppError {
    const error = failureOf(decoded);
    assert.equal(error.key, "CHAT_INVALID_ARGUMENT");
    assert.equal(error.messageKey, messageKey);
    return error;
}

describe("chat wire decoders: unknown keys", () => {
    it("三份格式都忽略未知键，未知键不进产物", () => {
        const attachment = successOf(MessageAttachmentSchema.decode({ ...ATTACHMENT, extra: 1, legacy: "x" }));
        assert.deepEqual(attachment, ATTACHMENT);

        const annotate = successOf(AnnotateDraftSchema.decode({ ...ANNOTATE, extra: 1, legacy: "x" }));
        assert.deepEqual(annotate, ANNOTATE);

        const draft = successOf(
            ComposerDraftSchema.decode({
                ...DRAFT,
                extra: 1,
                attachments: [{ ...ATTACHMENT, extra: 2 }],
                tokenRanges: [{ start: 0, end: 3, extra: 3 }],
                annotates: [{ ...ANNOTATE, extra: 4 }],
            }),
        );
        assert.deepEqual(draft, DRAFT);
    });

    it("composer 解码剥掉非 attach 的附件；tokenRanges 缺省时不带自有键", () => {
        const { tokenRanges: _tokenRanges, ...draftWithoutRanges } = DRAFT;
        const draft = successOf(
            ComposerDraftSchema.decode({
                ...draftWithoutRanges,
                attachments: [{ name: "/w.md", source: "workplace", type: "text", content: null, path: "/w.md" }, ATTACHMENT],
            }),
        );
        assert.deepEqual(draft.attachments, [ATTACHMENT]);
        assert.equal(Object.prototype.hasOwnProperty.call(draft, "tokenRanges"), false);
    });
});

describe("chat wire decoders: structural errors carry paths", () => {
    it("消息附件字段类型不符带路径", () => {
        const cases: ReadonlyArray<readonly [Record<string, unknown>, string]> = [
            [{ name: 1 }, "name: expected non-empty string"],
            [{ source: "skill" }, 'source: expected "workplace" | "attach" | "user_ops"'],
            [{ type: "video" }, 'type: expected "text" | "image" | "dir"'],
            [{ content: 1 }, "content: expected string | null"],
            [{ path: 1 }, "path: expected string"],
            [{ skillName: 1 }, "skillName: expected string"],
            [
                { action: "copy" },
                'action: expected "delete" | "write" | "edit" | "mkdir" | "rename" | "move" | "workplaceChange" | "userAttach" | "annotate" | "skillAttach"',
            ],
        ];
        for (const [patch, expectedDetail] of cases) {
            const error = failureOf(MessageAttachmentSchema.decode({ ...ATTACHMENT, ...patch }));
            assert.equal(error.key, "CONFIG_DECODE_INVALID_SCHEMA");
            assert.equal(error.message, expectedDetail);
        }
        const root = failureOf(MessageAttachmentSchema.decode("not-an-object"));
        assert.equal(root.message, "expected object");
    });

    it("批注草稿字段类型不符带路径", () => {
        const cases: ReadonlyArray<readonly [Record<string, unknown>, string]> = [
            [{ id: "" }, "id: expected non-empty string"],
            [{ path: 1 }, "path: expected non-empty string"],
            [{ originalText: 1 }, "originalText: expected string"],
            [{ userAnnotation: 1 }, "userAnnotation: expected string"],
            [{ renderStart: -1 }, "renderStart: expected non-negative integer"],
            [{ renderEnd: 1.5 }, "renderEnd: expected non-negative integer"],
            [{ startOffset: "10" }, "startOffset: expected non-negative integer"],
            [{ startLine: 0 }, "startLine: expected positive integer"],
            [{ endCol: 0 }, "endCol: expected positive integer"],
        ];
        for (const [patch, expectedDetail] of cases) {
            const error = failureOf(AnnotateDraftSchema.decode({ ...ANNOTATE, ...patch }));
            assert.equal(error.key, "CONFIG_DECODE_INVALID_SCHEMA");
            assert.equal(error.message, expectedDetail);
        }
        const root = failureOf(AnnotateDraftSchema.decode(null));
        assert.equal(root.message, "expected object");
    });

    it("composer 草稿字段与嵌套元素错误带完整路径", () => {
        const cases: ReadonlyArray<readonly [unknown, string]> = [
            ["not-an-object", "expected object"],
            [{ ...DRAFT, text: 1 }, "text: expected string"],
            [{ ...DRAFT, attachments: "x" }, "attachments: expected array"],
            [{ ...DRAFT, attachments: [{ ...ATTACHMENT, name: 1 }] }, "attachments.0.name: expected non-empty string"],
            [{ ...DRAFT, tokenRanges: "x" }, "tokenRanges: expected array"],
            [{ ...DRAFT, tokenRanges: [{ start: -1, end: 2 }] }, "tokenRanges.0.start: expected non-negative integer"],
            [{ ...DRAFT, tokenRanges: [{ start: 0, end: 1.5 }] }, "tokenRanges.0.end: expected non-negative integer"],
            [{ ...DRAFT, annotates: "x" }, "annotates: expected array"],
            [{ ...DRAFT, annotates: [{ ...ANNOTATE, id: 1 }] }, "annotates.0.id: expected non-empty string"],
            [{ text: "缺 annotates", attachments: [] }, "annotates: expected array"],
        ];
        for (const [raw, expectedDetail] of cases) {
            const error = failureOf(ComposerDraftSchema.decode(raw));
            assert.equal(error.key, "CONFIG_DECODE_INVALID_SCHEMA");
            assert.equal(error.message, expectedDetail);
        }
    });
});

describe("chat wire decoders: preserved business errors", () => {
    it("附件专门业务错误保留 i18n descriptor", () => {
        assertBusinessError(
            MessageAttachmentSchema.decode({ name: "demo", source: "attach", type: "text", content: null, action: "skillAttach" }),
            "error.chat.attachment_skill_name_required",
        );
        assertBusinessError(
            MessageAttachmentSchema.decode({ name: "demo", source: "attach", type: "text", content: null, skillName: "", action: "skillAttach" }),
            "error.chat.attachment_skill_name_required",
        );
        assertBusinessError(
            MessageAttachmentSchema.decode({ ...ATTACHMENT, name: "write:/a.md", action: "write" }),
            "error.chat.attachment_name_display_tag_forbidden",
        );
        const mismatch = assertBusinessError(
            MessageAttachmentSchema.decode({ ...ATTACHMENT, name: "/wrong.md", path: "/right.md" }),
            "error.chat.attachment_name_storage_mismatch",
        );
        assert.deepEqual(mismatch.messageParams, { expected: "/right.md" });
    });

    it("批注区间业务错误保留 i18n descriptor", () => {
        const { renderEnd: _renderEnd, ...withoutRenderEnd } = ANNOTATE;
        assertBusinessError(AnnotateDraftSchema.decode(withoutRenderEnd), "error.chat.annotate_render_range_pair_required");
        assertBusinessError(AnnotateDraftSchema.decode({ ...ANNOTATE, renderStart: 4, renderEnd: 4 }), "error.chat.annotate_render_range_order");

        const { endOffset: _endOffset, ...withoutEndOffset } = ANNOTATE;
        assertBusinessError(AnnotateDraftSchema.decode(withoutEndOffset), "error.chat.annotate_offset_pair_required");
        assertBusinessError(AnnotateDraftSchema.decode({ ...ANNOTATE, startOffset: 14, endOffset: 10 }), "error.chat.annotate_offset_order");
    });

    it("composer tokenRanges 顺序错误保留 i18n descriptor", () => {
        assertBusinessError(ComposerDraftSchema.decode({ ...DRAFT, tokenRanges: [{ start: 3, end: 3 }] }), "error.chat.composer_token_range_order");
        assertBusinessError(ComposerDraftSchema.decode({ ...DRAFT, tokenRanges: [{ start: 4, end: 1 }] }), "error.chat.composer_token_range_order");
    });
});

describe("ComposerDraftSchema 公开方法", () => {
    it("parseJson：空 / 非法输入降级空草稿", () => {
        const empty = { text: "", attachments: [], annotates: [] };
        for (const raw of [null, undefined, "", "not-json", "null", "123", "[1,2]"]) {
            assert.deepEqual(ComposerDraftSchema.parseJson(raw), empty);
        }
    });

    it("parseJson：坏附件/批注逐条丢弃、非 attach 剥掉、正文保留", () => {
        const draft = ComposerDraftSchema.parseJson(
            JSON.stringify({
                text: "正文",
                attachments: [
                    ATTACHMENT,
                    { name: "/w.md", source: "workplace", type: "text", content: null, path: "/w.md" },
                    { name: "/bad.md", source: "attach", type: "text", content: null, action: "userAttach" },
                    null,
                ],
                annotates: [ANNOTATE, { id: "", path: "/bad.md", originalText: "x", userAnnotation: "y" }],
                extra: 1,
            }),
        );
        assert.equal(draft.text, "正文");
        assert.deepEqual(draft.attachments, [ATTACHMENT]);
        assert.deepEqual(draft.annotates, [ANNOTATE]);
        assert.equal(Object.prototype.hasOwnProperty.call(draft, "tokenRanges"), false);
    });

    it("parseJson：tokenRanges 合法保留（含 []），非法整段丢弃且不留自有键", () => {
        const valid = ComposerDraftSchema.parseJson(JSON.stringify({ ...DRAFT, tokenRanges: [] }));
        assert.deepEqual(valid.tokenRanges, []);
        assert.equal(Object.prototype.hasOwnProperty.call(valid, "tokenRanges"), true);

        for (const badRanges of [[{ start: 3, end: 3 }], [{ start: -1, end: 2 }], [{ start: 0 }], "0-3", null]) {
            const draft = ComposerDraftSchema.parseJson(JSON.stringify({ text: "正文", attachments: [], tokenRanges: badRanges }));
            assert.equal(draft.text, "正文");
            assert.equal(Object.prototype.hasOwnProperty.call(draft, "tokenRanges"), false);
        }
    });

    it("serializeJson：空草稿 null、roundtrip、undefined 不写 / [] 照写", () => {
        assert.equal(ComposerDraftSchema.serializeJson(null), null);
        assert.equal(ComposerDraftSchema.serializeJson({ text: "", attachments: [], annotates: [] }), null);

        const json = ComposerDraftSchema.serializeJson(DRAFT);
        assert.ok(json != null);
        const parsed = JSON.parse(json) as { tokenRanges?: unknown };
        assert.deepEqual(parsed.tokenRanges, DRAFT.tokenRanges);
        assert.deepEqual(ComposerDraftSchema.parseJson(json), DRAFT);

        const withoutRanges = ComposerDraftSchema.serializeJson({ text: "正文", attachments: [] });
        assert.ok(withoutRanges != null);
        assert.equal(Object.prototype.hasOwnProperty.call(JSON.parse(withoutRanges) as object, "tokenRanges"), false);

        const emptyRanges = ComposerDraftSchema.serializeJson({ text: "正文", attachments: [], tokenRanges: [] });
        assert.ok(emptyRanges != null);
        assert.deepEqual((JSON.parse(emptyRanges) as { tokenRanges?: unknown }).tokenRanges, []);

        const annotateOnly = ComposerDraftSchema.serializeJson({ text: "", attachments: [], annotates: [ANNOTATE] });
        assert.ok(annotateOnly != null);
        assert.deepEqual(ComposerDraftSchema.parseJson(annotateOnly).annotates, [ANNOTATE]);
    });

    it("serializeJson：过滤非 attach 附件与非法区间/批注，坏区间全丢写 []", () => {
        const draft = {
            text: "正文",
            attachments: [{ name: "/w.md", source: "workplace" as const, type: "text" as const, content: null, path: "/w.md" }, ATTACHMENT],
            tokenRanges: [{ start: 0, end: 3 }, { start: 3, end: 3 }, { start: -1, end: 2 }, { start: 1.5, end: 2 }, null],
            annotates: [ANNOTATE, { id: "bad" }],
        };
        const json = ComposerDraftSchema.serializeJson(draft as never);
        assert.ok(json != null);
        assert.deepEqual(JSON.parse(json), {
            text: "正文",
            attachments: [ATTACHMENT],
            annotates: [ANNOTATE],
            tokenRanges: [{ start: 0, end: 3 }],
        });

        const allBad = ComposerDraftSchema.serializeJson({ text: "正文", attachments: [], tokenRanges: [{ start: 2, end: 1 }] as never });
        assert.ok(allBad != null);
        assert.deepEqual((JSON.parse(allBad) as { tokenRanges?: unknown }).tokenRanges, []);
    });

    it("storageName 与 isAttachment 公开方法保持原行为", () => {
        assert.equal(MessageAttachmentSchema.storageName("/a.md"), "/a.md");
        assert.equal(MessageAttachmentSchema.storageName(""), "__no_path__");
        assert.equal(MessageAttachmentSchema.storageName(undefined), "__no_path__");
        assert.equal(ComposerDraftSchema.isAttachment(ATTACHMENT), true);
        assert.equal(ComposerDraftSchema.isAttachment({ name: "/w.md", source: "workplace", type: "text", content: null, path: "/w.md" }), false);
    });
});
