/**
 * MessageAttachment zod wire 单测（含 T-SCH1）。
 */

import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  MessageAttachmentSchema, messageAttachmentSchema  } from "../../src/api/model/message/message-attachment.schema.js";

describe("messageAttachmentSchema", () => {
    it("accepts workplace/attach/user_ops 合法条目", () => {
        const att = messageAttachmentSchema.parse({
            name: "/a.md",
            source: "attach",
            type: "text",
            content: null,
            path: "/a.md",
            action: "userAttach",
        });
        assert.equal(att.source, "attach");
        assert.equal(att.action, "userAttach");
    });

    it("T-SCH1: 新附件 action+path，name===path；空 path → __no_path__；禁 write:/ 展示 tag", () => {
        const withPath = messageAttachmentSchema.parse({
            name: "/b.md",
            source: "user_ops",
            type: "text",
            content: '<action name="write">\n{}\n</action>',
            path: "/b.md",
            action: "write",
        });
        assert.equal(withPath.name, withPath.path);
        assert.equal(withPath.action, "write");

        const emptyPath = messageAttachmentSchema.parse({
            name: MessageAttachmentSchema.storageName(undefined),
            source: "user_ops",
            type: "text",
            content: null,
            action: "mkdir",
        });
        assert.equal(emptyPath.name, "__no_path__");
        assert.equal(MessageAttachmentSchema.storageName(""), "__no_path__");
        assert.equal(MessageAttachmentSchema.storageName(undefined), "__no_path__");

        assert.throws(() =>
            messageAttachmentSchema.parse({
                name: "write:/x.md",
                source: "user_ops",
                type: "text",
                content: null,
                path: "/x.md",
                action: "write",
            }),
        );

        // 有 action 时 name 须 === MessageAttachmentSchema.storageName(path)
        assert.throws(() =>
            messageAttachmentSchema.parse({
                name: "/wrong.md",
                source: "user_ops",
                type: "text",
                content: null,
                path: "/right.md",
                action: "write",
            }),
        );
        assert.throws(() =>
            messageAttachmentSchema.parse({
                name: "自定义名",
                source: "user_ops",
                type: "text",
                content: null,
                action: "mkdir",
            }),
        );

        // 历史无 action：仍允许旧展示 name（不做批量迁移）
        const legacy = messageAttachmentSchema.parse({
            name: "write:/old.md",
            source: "user_ops",
            type: "text",
            content: null,
            path: "/old.md",
        });
        assert.equal(legacy.name, "write:/old.md");
        assert.equal(legacy.action, undefined);
    });

    it("rejects unknown source / extra keys", () => {
        assert.throws(() =>
            messageAttachmentSchema.parse({
                name: "x",
                source: "skill",
                type: "text",
                content: null,
            }),
        );
        assert.throws(() =>
            messageAttachmentSchema.parse({
                name: "x",
                source: "attach",
                type: "text",
                content: null,
                extra: 1,
            }),
        );
    });

    it("T-SK11: skillAttach 附件——skillName 必填、跳过 name===path 规则；严格模式仍拒未知键", () => {
        const att = messageAttachmentSchema.parse({
            name: "demo",
            source: "attach",
            type: "text",
            content: null,
            skillName: "demo",
            action: "skillAttach",
        });
        assert.equal(att.action, "skillAttach");
        assert.equal(att.skillName, "demo");
        assert.equal(att.path, undefined);

        // 缺 skillName → 拒绝（分支内必填校验）
        assert.throws(() =>
            messageAttachmentSchema.parse({
                name: "demo",
                source: "attach",
                type: "text",
                content: null,
                action: "skillAttach",
            }),
        );
        assert.throws(() =>
            messageAttachmentSchema.parse({
                name: "demo",
                source: "attach",
                type: "text",
                content: null,
                skillName: "",
                action: "skillAttach",
            }),
        );

        // messageAttachmentObjectSchema 是 .strict()：skillName 已声明可解，其余未知键仍拒
        assert.throws(() =>
            messageAttachmentSchema.parse({
                name: "demo",
                source: "attach",
                type: "text",
                content: null,
                skillName: "demo",
                action: "skillAttach",
                extra: 1,
            }),
        );
    });

    // parseJson 宽容读法（逐条 safeParse 丢弃非法项）已随附件治理退役为一次性迁移剪枝
    // （internal/bootstrap/schema-migrations/chat-message-attachments-prune-v1），
    // 行读口 NovelMasterChatMessage.fromRow 对 attachments_json 是严格口径（Json.parseArray + 非合法即 CHAT_MESSAGE_CORRUPT）。
});
