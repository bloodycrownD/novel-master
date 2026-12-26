/**
 * Step 5：attachments_json + MessageService.append round-trip。
 */

import {  outcomeValue  } from "../helpers/outcome-value.js";
import {  unwrap  } from "../helpers/result-unwrap.js";
import {  AppErrorOps  } from "../../src/api/common/errors/app-error.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { TextBlocks, NovelMasterChatMessage } from '@novel-master/core/model/message';
import type { MessageAttachment } from "../../src/api/model/message/message.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";

novelMasterTestFixture();

describe("message attachments round-trip (Step 5)", () => {
    it("append + list 读写 attachments_json；缺附件为 undefined", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));

        const plain = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("hello")).build()));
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
        const withAtt = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("你好")).merge({ attachments }).build()));
        assert.equal(withAtt.content[0]?.type, "text");
        if (withAtt.content[0]?.type === "text") {
            assert.equal(withAtt.content[0].text, "你好");
            assert.equal(withAtt.content[0].text.includes("<attachment>"), false);
        }
        assert.deepEqual(withAtt.attachments, attachments);

        const listed = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        const reloaded = listed.find((m) => m.id === withAtt.id);
        assert.ok(reloaded);
        assert.deepEqual(reloaded!.attachments, attachments);
        assert.equal(
            reloaded!.content[0]?.type === "text"
                ? reloaded!.content[0].text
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
        const msg = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("body")).merge({ attachments }).build()));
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
        const msg = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("old")).merge({ attachments }).build()));
        const updated = unwrap(await ctx.messages.updateContent(
            msg.id,
            TextBlocks.fromText("new"),
        ));
        assert.equal(
            updated.content[0]?.type === "text"
                ? updated.content[0].text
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
        const msg = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("正文")).merge({ attachments: legal }).build()));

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

    it("非法附件形状走 Result.err（不抛异常），空数组当作没有附件", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const invalidAttachments = [{ name: 123 }] as unknown as MessageAttachment[];

        const appendResult = await ctx.messages.append(
            session.id,
            NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("bad")).attachments(invalidAttachments).build(),
        );
        assert.equal(appendResult.ok, false);
        if (!appendResult.ok) {
            assert.ok(AppErrorOps.is(appendResult.error, "CHAT_INVALID_ARGUMENT"));
        }

        const beginResult = await ctx.messages.begin(
            session.id,
            NovelMasterChatMessage.builder().role("assistant").content(TextBlocks.fromText("bad-stream")).attachments(invalidAttachments).build(),
        );
        assert.equal(beginResult.ok, false);
        if (!beginResult.ok) {
            assert.ok(AppErrorOps.is(beginResult.error, "CHAT_INVALID_ARGUMENT"));
        }

        const after = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.equal(after.length, 0, "校验失败不得落库");

        const empty = unwrap(await ctx.messages.append(
            session.id,
            NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("empty")).attachments([]).build(),
        ));
        assert.equal(empty.attachments, undefined);
        const emptyRead = unwrap(await ctx.messages.queryById(empty.id));
        assert.equal(emptyRead.attachments, undefined);
    });
});
