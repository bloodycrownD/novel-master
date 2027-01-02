/**
 * MessageAttachment 手写解码器单测：新 kind 联合、旧格式转换、旧操作记录得 null。
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MessageAttachmentSchema } from "../../src/api/model/message/message-attachment.schema.js";

function okValue(raw: unknown) {
    const decoded = MessageAttachmentSchema.decode(raw);
    assert.equal(decoded.ok, true, `expected decode success, got ${decoded.ok ? "" : decoded.error.message}`);
    assert.ok(decoded.ok);
    return decoded.value;
}

describe("MessageAttachmentSchema.decode 新格式", () => {
    it("按 kind 解码 file / image / dir / skill / annotate，并忽略未知键", () => {
        assert.deepEqual(okValue({ kind: "file", path: "/a.md", extra: 1 }), { kind: "file", path: "/a.md" });
        assert.deepEqual(okValue({ kind: "image", path: "/a.png" }), { kind: "image", path: "/a.png" });
        assert.deepEqual(okValue({ kind: "dir", path: "/notes/" }), { kind: "dir", path: "/notes/" });
        assert.deepEqual(okValue({ kind: "skill", name: "demo" }), { kind: "skill", name: "demo" });
        assert.deepEqual(
            okValue({
                kind: "annotate",
                id: "a1",
                path: "/ch.md",
                originalText: "原文",
                userAnnotation: "批注",
                renderStart: 0,
                renderEnd: 4,
                startLine: 2,
                endLine: 2,
            }),
            {
                kind: "annotate",
                id: "a1",
                path: "/ch.md",
                originalText: "原文",
                userAnnotation: "批注",
                renderStart: 0,
                renderEnd: 4,
                startLine: 2,
                endLine: 2,
            },
        );
    });

    it("结构不符带字段路径；未知 kind 与空 path/name 均拒绝", () => {
        const cases: ReadonlyArray<readonly [unknown, string]> = [
            [{ kind: "video", path: "/a.md" }, 'kind: expected "file" | "image" | "dir" | "skill" | "annotate"'],
            [{ kind: "file" }, "path: expected non-empty string"],
            [{ kind: "file", path: "" }, "path: expected non-empty string"],
            [{ kind: "skill", name: "" }, "name: expected non-empty string"],
            [{ kind: "annotate", id: "", path: "/a.md", originalText: "x", userAnnotation: "y" }, "id: expected non-empty string"],
        ];
        for (const [raw, expectedDetail] of cases) {
            const decoded = MessageAttachmentSchema.decode(raw, "attachments.0");
            assert.equal(decoded.ok, false);
            if (decoded.ok) continue;
            assert.equal(decoded.error.key, "CONFIG_DECODE_INVALID_SCHEMA");
            assert.equal(decoded.error.message, `attachments.0.${expectedDetail}`);
        }
        const root = MessageAttachmentSchema.decode("not-an-object");
        assert.equal(root.ok, false);
        if (!root.ok) {
            assert.equal(root.error.message, "expected object");
        }
    });
});

describe("MessageAttachmentSchema.decode 旧格式转换", () => {
    it("skillAttach → skill；缺 skillName 报错", () => {
        assert.deepEqual(
            okValue({ name: "demo", source: "attach", type: "text", content: null, skillName: "demo", action: "skillAttach" }),
            { kind: "skill", name: "demo" },
        );
        assert.deepEqual(
            okValue({ name: "demo", source: "attach", type: "text", content: null, skillName: "demo" }),
            { kind: "skill", name: "demo" },
        );
        const missing = MessageAttachmentSchema.decode({ name: "demo", source: "attach", type: "text", content: null, action: "skillAttach" });
        assert.equal(missing.ok, false);
        if (!missing.ok) {
            assert.equal(missing.error.message, "skillName: expected non-empty string");
        }
    });

    it("旧 annotate → 从 content XML 解出字段并现造 ann- id", () => {
        const decoded = okValue({
            name: "/legacy.md",
            source: "user_ops",
            type: "text",
            content: '<action name="annotate">\n{"path":"/legacy.md","originalText":"旧文","userAnnotation":"旧注","renderStart":2,"renderEnd":6}\n</action>',
            path: "/legacy.md",
            action: "annotate",
        });
        assert.ok(decoded != null);
        assert.equal(decoded.kind, "annotate");
        assert.ok(decoded.kind === "annotate");
        assert.match(decoded.id, /^ann-/);
        assert.equal(decoded.path, "/legacy.md");
        assert.equal(decoded.originalText, "旧文");
        assert.equal(decoded.userAnnotation, "旧注");
        assert.equal(decoded.renderStart, 2);
        assert.equal(decoded.renderEnd, 6);
    });

    it("旧 type:dir → dir；图片扩展名 → image；其余 → file", () => {
        assert.deepEqual(
            okValue({ name: "/notes", source: "attach", type: "dir", content: null, path: "/notes/" }),
            { kind: "dir", path: "/notes/" },
        );
        assert.deepEqual(
            okValue({ name: "/pic.png", source: "attach", type: "image", content: null, path: "/pic.png" }),
            { kind: "image", path: "/pic.png" },
        );
        assert.deepEqual(
            okValue({ name: "/notes/a.md", source: "attach", type: "text", content: null, path: "/notes/a.md" }),
            { kind: "file", path: "/notes/a.md" },
        );
    });

    it("旧操作记录（无 path）没有对应形态 → null", () => {
        for (const action of ["delete", "write", "edit", "mkdir", "rename", "move"]) {
            const decoded = MessageAttachmentSchema.decode({
                name: "ops",
                source: "user_ops",
                type: "text",
                content: `<action name="${action}">\n{}\n</action>`,
                action,
            });
            assert.equal(decoded.ok, true);
            assert.equal(decoded.ok ? decoded.value : "unexpected", null, `${action} 应得 null`);
        }
    });
});
