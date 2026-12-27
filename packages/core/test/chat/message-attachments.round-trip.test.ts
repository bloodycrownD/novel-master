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
        const forked = unwrap(await ctx.sessions.fork(session.id, msg.id));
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
        // 旧 messages.updateContent(id, content) 已并入 updateByParams(sessionId, id, changes)；
        // 返回改到与否的布尔，消息体经 queryById 回读。
        unwrap(await ctx.messages.updateByParams(
            session.id,
            msg.id,
            { content: TextBlocks.fromText("new") },
        ));
        const updated = unwrap(await ctx.messages.queryById(msg.id));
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

    it("空数组附件当作没有附件（写侧附件校验已随 bef554dcb 移除）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));

        // 「非法附件形状走 Result.err」断言已删：写侧附件 zod 校验已随 bef554dcb
        // （append 不再对附件做 zod 校验，与主线拍板一致）整体移除——现行契约是
        // 写侧原样落库、读侧只做 JSON 解析（本文件 MA-4 用例守存量行），不存在
        // 「校验失败不落库」的行为可守。

        const empty = unwrap(await ctx.messages.append(
            session.id,
            NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("empty")).attachments([]).build(),
        ));
        // append 返回的内存实体原样带空数组；落库时空数组归一成 attachments_json NULL
        //（repository toParams），读回即无附件字段。
        assert.deepEqual(empty.attachments, []);
        const emptyRead = unwrap(await ctx.messages.queryById(empty.id));
        assert.equal(emptyRead.attachments, undefined);
    });
});
