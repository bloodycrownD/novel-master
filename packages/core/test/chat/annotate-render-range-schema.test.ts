/**
 * T-RG1：AnnotateDraftSchema `renderStart`/`renderEnd` 半开语义、XML 对称、缺省旧草稿兼容。
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AttachmentXmlCodec } from "../../src/internal/domain/component/chat/attachment/attachment-xml-codec.js";
import { AnnotateDraftSchema, type AnnotateDraft } from "../../src/api/model/chat/annotate-draft.schema.js";
import { MessageAttachmentSchema } from "../../src/api/model/message/message-attachment.schema.js";

const BASE = {
    path: "/x.md",
    originalText: "t",
    userAnnotation: "u",
};

describe("T-RG1 AnnotateDraftSchema renderStart/renderEnd", () => {
    it("接受合法半开渲染坐标；缺省旧草稿仍合法且补 kind", () => {
        const withRender = AnnotateDraftSchema.decode({
            id: "r1",
            ...BASE,
            renderStart: 0,
            renderEnd: 4,
        });
        assert.equal(withRender.ok, true);
        if (withRender.ok) {
            assert.equal(withRender.value.kind, "annotate");
            assert.equal(withRender.value.renderStart, 0);
            assert.equal(withRender.value.renderEnd, 4);
        }

        const legacy = AnnotateDraftSchema.decode({
            id: "r2",
            ...BASE,
            originalText: "旧",
            userAnnotation: "说明",
        });
        assert.equal(legacy.ok, true);
        if (legacy.ok) {
            assert.equal(legacy.value.kind, "annotate");
            assert.equal(legacy.value.renderStart, undefined);
            assert.equal(legacy.value.renderEnd, undefined);
        }

        const bare = AnnotateDraftSchema.decode({
            id: "r3",
            ...BASE,
            originalText: "三字段",
            userAnnotation: "旧",
        });
        assert.equal(bare.ok, true);
        if (bare.ok) {
            assert.equal(bare.value.renderStart, undefined);
            assert.equal(bare.value.renderEnd, undefined);
        }
    });

    it("拒绝 start≥end、非整数、负值、成对残缺", () => {
        const bad: ReadonlyArray<Record<string, unknown>> = [
            { ...BASE, renderStart: 5, renderEnd: 5 },
            { ...BASE, renderStart: 6, renderEnd: 3 },
            { ...BASE, renderStart: -1, renderEnd: 3 },
            { ...BASE, renderStart: 1.5, renderEnd: 3 },
            { ...BASE, renderStart: 1 },
            { ...BASE, renderEnd: 4 },
            { ...BASE, renderStart: 1.5 },
        ];
        for (const raw of bad) {
            const result = AnnotateDraftSchema.decode({ id: "b", ...raw });
            assert.equal(result.ok, false, JSON.stringify(raw));
        }
        const pair = AnnotateDraftSchema.decode({ id: "b", ...BASE, renderStart: 1 });
        assert.equal(pair.ok, false);
        if (!pair.ok) {
            assert.equal(pair.error.messageKey, "error.chat.annotate_render_range_pair_required");
        }
        const order = AnnotateDraftSchema.decode({ id: "b", ...BASE, renderStart: 5, renderEnd: 5 });
        assert.equal(order.ok, false);
        if (!order.ok) {
            assert.equal(order.error.messageKey, "error.chat.annotate_render_range_order");
        }
    });

    it("encodeAnnotate 保留 renderStart/renderEnd；旧附件 decode 不挂", () => {
        const draft: AnnotateDraft = {
            kind: "annotate",
            id: "orig",
            path: "/round.md",
            originalText: "hello",
            userAnnotation: "请改",
            renderStart: 12,
            renderEnd: 17,
        };
        const att = AttachmentXmlCodec.encodeAnnotate(draft);
        assert.match(att, /<action name="annotate">/);
        assert.match(att, /"renderStart": 12/);
        assert.match(att, /"renderEnd": 17/);
        assert.match(att, /"originalText": "hello"/);
        assert.match(att, /"userAnnotation": "请改"/);

        const legacy = MessageAttachmentSchema.decode({
            name: "/legacy.md",
            source: "user_ops",
            type: "text",
            content:
                '<action name="annotate">\n{"path":"/legacy.md","originalText":"三字段","userAnnotation":"旧","startOffset":2,"endOffset":5}\n</action>',
            path: "/legacy.md",
            action: "annotate",
        });
        assert.equal(legacy.ok, true);
        if (legacy.ok) {
            assert.ok(legacy.value != null);
            assert.equal(legacy.value.kind, "annotate");
            assert.ok(legacy.value.kind === "annotate");
            assert.equal(legacy.value.renderStart, undefined);
            assert.equal(legacy.value.renderEnd, undefined);
        }
    });

    it("残缺 render 对的旧 annotate 附件 decode 失败", () => {
        const broken = MessageAttachmentSchema.decode({
            name: "/broken.md",
            source: "user_ops",
            type: "text",
            content:
                '<action name="annotate">\n{"path":"/broken.md","originalText":"x","userAnnotation":"y","renderStart":9}\n</action>',
            path: "/broken.md",
            action: "annotate",
        });
        assert.equal(broken.ok, false);
        if (!broken.ok) {
            assert.equal(broken.error.messageKey, "error.chat.annotate_render_range_pair_required");
        }
    });
});
