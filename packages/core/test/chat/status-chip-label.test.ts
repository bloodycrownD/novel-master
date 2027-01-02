/**
 * T-CHIP1 / T-CR1（Core）：AttachmentChip.fromAttachment。
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AttachmentChip } from "../../src/api/model/chat/presentation/attachment-chip.js";
import type { MessageAttachment } from "../../src/api/model/message/message-attachment.schema.js";
import type { AnnotateDraft } from "../../src/api/model/chat/annotate-draft.schema.js";
import { CORE_CATALOGS } from "../../src/api/common/i18n/index.js";
import { createTranslator } from "../../src/api/common/i18n/translator.js";

const zhT = createTranslator(CORE_CATALOGS, "zh-CN");

function label(d: ReturnType<typeof AttachmentChip.fromAttachment>): string | null {
    return d == null ? null : (zhT(d as never) as string);
}

function annotate(overrides: Partial<AnnotateDraft> = {}): AnnotateDraft {
    return {
        kind: "annotate",
        id: "a1",
        path: "/note.md",
        originalText: "短原文",
        userAnnotation: "说明",
        ...overrides,
    };
}

describe("AttachmentChip.fromAttachment 批注", () => {
    it("优先说明，空说明回落原文", () => {
        assert.equal(label(AttachmentChip.fromAttachment(annotate())), "批注:说明");
        assert.equal(label(AttachmentChip.fromAttachment(annotate({ userAnnotation: "  说明  " }))), "批注:说明");
        assert.equal(label(AttachmentChip.fromAttachment(annotate({ userAnnotation: "" }))), "批注:短原文");
        assert.equal(label(AttachmentChip.fromAttachment(annotate({ userAnnotation: "   " }))), "批注:短原文");
    });

    it("超长截断 20 字 + 省略号；多行压空格", () => {
        const long = "这是一段很长的划词原文内容超过二十个字符就会被截断掉哦";
        assert.equal(
            label(AttachmentChip.fromAttachment(annotate({ userAnnotation: "", originalText: long }))),
            "批注:" + long.slice(0, 20) + "…",
        );
        assert.equal(
            label(AttachmentChip.fromAttachment(annotate({ userAnnotation: "", originalText: "第一行\n第二行" }))),
            "批注:第一行 第二行",
        );
    });

    it("批注恒进状态 chip（忽略 attachPrefixed）", () => {
        assert.equal(label(AttachmentChip.fromAttachment(annotate(), { attachPrefixed: true })), "批注:说明");
    });
});

describe("AttachmentChip.fromAttachment 引用", () => {
    it("引用类附件默认返回 null；attachPrefixed 下输出 @路径 / $技能名", () => {
        const refs: MessageAttachment[] = [
            { kind: "file", path: "/a.md" },
            { kind: "image", path: "/b.png" },
            { kind: "dir", path: "/notes/" },
            { kind: "skill", name: "demo" },
        ];
        const expected = ["@/a.md", "@/b.png", "@/notes/", "$demo"];
        refs.forEach((a, index) => {
            assert.equal(AttachmentChip.fromAttachment(a), null);
            assert.equal(label(AttachmentChip.fromAttachment(a, { attachPrefixed: true })), expected[index]);
        });
    });
});
