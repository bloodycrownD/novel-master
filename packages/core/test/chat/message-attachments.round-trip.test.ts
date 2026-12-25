/**
 * Step 5：attachments_json + MessageService.append round-trip。
 */

import {  outcomeValue  } from "../helpers/outcome-value.js";
import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { TextBlocks } from "@novel-master/core/model/message";
import type { MessageAttachment } from "../../src/api/model/message/message.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";

novelMasterTestFixture();

describe("message attachments round-trip (Step 5)", () => {
    it("append + list 读写 attachments_json；缺附件为 undefined", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));

        const plain = unwrap(await ctx.messages.append(
            session.id,
            "user",
            new TextBlocks("hello"),
        ));
        assert.equal(plain.attachments, undefined);

        const attachments: MessageAttachment[] = [
            {
                name: "/notes/a.md",
                source: "attach",
                type: "text",
                content: null,
                path: "/notes/a.md",
            },
            {
                name: "ops",
                source: "user_ops",
                type: "text",
                content: `<action name="write">\n{"path":"/x.md","content":""}\n</action>`,
            },
        ];
        const withAtt = unwrap(await ctx.messages.append(
            session.id,
            "user",
            new TextBlocks("你好"),
            { attachments },
        ));
        assert.equal(withAtt.content.blocks[0]?.type, "text");
        if (withAtt.content.blocks[0]?.type === "text") {
            assert.equal(withAtt.content.blocks[0].text, "你好");
            assert.equal(withAtt.content.blocks[0].text.includes("<attachment>"), false);
        }
        assert.deepEqual(withAtt.attachments, attachments);

        const listed = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        const reloaded = listed.find((m) => m.id === withAtt.id);
        assert.ok(reloaded);
        assert.deepEqual(reloaded!.attachments, attachments);
        assert.equal(
            reloaded!.content.blocks[0]?.type === "text"
                ? reloaded!.content.blocks[0].text
                : "",
            "你好",
        );

        const byId = unwrap(await ctx.messages.queryById(withAtt.id));
        assert.deepEqual(byId.attachments, attachments);
    });

    it("fork 保留 attachments", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const attachments: MessageAttachment[] = [
            {
                name: "/a.md",
                source: "workplace",
                type: "text",
                content: null,
                path: "/a.md",
            },
        ];
        const msg = unwrap(await ctx.messages.append(
            session.id,
            "user",
            new TextBlocks("body"),
            { attachments },
        ));
        const forked = unwrap(await ctx.messages.fork(session.id, msg.id));
        const forkedMessages = unwrap(await ctx.messages.queryByParams({ sessionId: forked.id }));
        assert.equal(forkedMessages.length, 1);
        assert.deepEqual(forkedMessages[0]!.attachments, attachments);
    });

    it("updateContent 保留 attachments_json（P2）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const attachments: MessageAttachment[] = [
            {
                name: "/a.md",
                source: "attach",
                type: "text",
                content: null,
                path: "/a.md",
            },
        ];
        const msg = unwrap(await ctx.messages.append(
            session.id,
            "user",
            new TextBlocks("old"),
            { attachments },
        ));
        const updated = unwrap(await ctx.messages.updateContent(
            msg.id,
            new TextBlocks("new"),
        ));
        assert.equal(
            updated.content.blocks[0]?.type === "text"
                ? updated.content.blocks[0].text
                : "",
            "new",
        );
        assert.deepEqual(updated.attachments, attachments);
    });

    it("MA-4: 含不合规附件的消息读回原样返回（读侧只做 JSON 解析，存量由迁移清理）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));

        // 先用严格写侧落一条合法附件的消息
        const legal: MessageAttachment[] = [
            {
                name: "/keep.md",
                source: "attach",
                type: "text",
                content: null,
                path: "/keep.md",
            },
        ];
        const msg = unwrap(await ctx.messages.append(
            session.id,
            "user",
            new TextBlocks("正文"),
            { attachments: legal },
        ));

        // 直接把 attachments_json 改成「一条合法 + 一条含未知键的非法」，
        // 模拟历史行里今天不再接受的附件形态（append-only，不可重写）
        await ctx.conn.execute(
            `UPDATE chat_message
    SET attachments_json = ?
    WHERE id = ?`,
            [
                JSON.stringify([
                    legal[0],
                    { ...legal[0], name: "/bad.md", path: "/bad.md", extra: 1 },
                ]),
                msg.id,
            ],
        );

        const listed = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        const reloaded = listed.find((m) => m.id === msg.id);
        assert.ok(reloaded, "消息应能读回");
        // 行为变更（88fed988f）：附件读侧只做 JSON 解析、不再逐条 schema 过滤，
        // 存量不合规附件由迁移 chat-message-attachments-prune-v1 清理
        // （见 test/bootstrap/chat-message-attachments-prune-migration.test.ts）。
        // 所以这里断言的是「读侧不丢数据、整数组原样返回」——旧断言「一条非法
        // 不牵连合法那条」对应已删除的逐条过滤行为。
        assert.ok(reloaded.attachments != null, "消息不应丢光附件字段");
        assert.equal(reloaded.attachments.length, 2, "读侧不逐条过滤，整数组原样返回");
        assert.equal(reloaded.attachments[0]?.path, "/keep.md");
    });
});
