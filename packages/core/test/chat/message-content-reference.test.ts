/**
 * 消息写入不改动传入的内容块对象（T-CB4）。
 *
 * `append` / `begin` / `updateContent` 把正文原样交给仓储，不改写块对象、
 * 不换块引用（内存模型与存储模型一对一）。
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Result } from "../../src/api/common/errors/result.js";
import { AppError } from "../../src/api/common/errors/app-error.js";
import type { ContentBlock, MessageContent } from "../../src/api/model/message/content-block.js";
import { MessageManager } from "../../src/internal/domain/manager/message/message.manager.js";
import { freshCore } from "../helpers/fresh-core.js";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";
import { NovelMasterChatMessage } from '@novel-master/core/model/message';

freshCore({} as TdbcConnection);

interface Captured {
    inserted?: NovelMasterChatMessage;
    updatedContent?: MessageContent;
}

function makeManager(): { readonly manager: MessageManager; readonly captured: Captured } {
    const captured: Captured = {};
    const session = { id: "s1", projectId: "p1" };
    const existing: NovelMasterChatMessage = {
        id: "m1",
        sessionId: "s1",
        seq: 1,
        role: "user",
        content: [],
        provider: null,
        createdAtMs: 0,
        hidden: false,
    };
    const repos = {
        sessionRepository: {
            queryById: async () => Result.ok(session),
            updateById: async () => Result.ok(true),
        },
        messageRepository: {
            maxSeqBySession: async () => Result.ok(0),
            insert: async (message: NovelMasterChatMessage) => {
                captured.inserted = message;
                return Result.ok(true);
            },
            updateByParams: async (_id: string, changes: { content?: MessageContent }) => {
                captured.updatedContent = changes.content;
                return Result.ok(true);
            },
            queryById: async () => Result.ok(existing),
        },
        usageRecordRepository: { insert: async () => Result.ok(true) },
        agentResolveManager: {
            resolveDefinitionForSession: async () => Result.err(new AppError("CHAT_NOT_FOUND", { detail: "stub" })),
            resolveApplicationModelIdForRun: async () => Result.err(new AppError("AGENT_MODEL_NOT_SET")),
        },
        sessionKkv: {
            set: async () => Result.ok(undefined),
            delete: async () => Result.ok(undefined),
        },
    };
    const manager = new MessageManager();
    manager.bindContainer({ get: (name: string) => (repos as Record<string, unknown>)[name] } as never);
    return { manager, captured };
}

function sampleContent(): { readonly content: MessageContent; readonly blocks: readonly ContentBlock[]; readonly before: string } {
    const blocks: readonly ContentBlock[] = [
        { type: "text", protocol: "openai", text: "原样正文" },
        { type: "thinking", protocol: "anthropic", text: "想一下", signature: "sig-1" },
        { type: "tool_use", protocol: "gemini", id: "tu1", name: "read", input: { path: "/a.md" }, signature: "sig-2" },
        { type: "tool_result", toolUseId: "tu1", tool: "read", result: Result.ok({ version: 1 }) },
    ];
    return { content: blocks, blocks, before: JSON.stringify(blocks) };
}

describe("MessageManager 不改写传入的块对象（T-CB4）", () => {
    it("append: 正文与块引用原样保留、块对象未被改动", async () => {
        const { manager, captured } = makeManager();
        const { content, blocks, before } = sampleContent();
        const appended = await manager.append("s1", NovelMasterChatMessage.builder().role("assistant").content(content).build());
        assert.ok(appended.ok);
        assert.equal(appended.value.content, content);
        assert.equal(appended.value.content, blocks);
        assert.equal(appended.value.content[0], blocks[0]);
        assert.equal(captured.inserted?.content, content);
        assert.equal(JSON.stringify(content), before);
    });

    it("begin: 流式插行同样原样引用、块对象未被改动", async () => {
        const { manager, captured } = makeManager();
        const { content, blocks, before } = sampleContent();
        const begun = await manager.begin("s1", NovelMasterChatMessage.builder().role("assistant").content(content).build());
        assert.ok(begun.ok);
        assert.equal(begun.value.content, content);
        assert.equal(begun.value.content, blocks);
        assert.equal(begun.value.content[0], blocks[0]);
        assert.equal(captured.inserted?.content, content);
        assert.equal(JSON.stringify(content), before);
    });

    it("updateContent: 传给仓储的正文就是传入对象、块对象未被改动", async () => {
        const { manager, captured } = makeManager();
        const { content, blocks, before } = sampleContent();
        const updated = await manager.updateContent("m1", content);
        assert.ok(updated.ok);
        assert.equal(captured.updatedContent, content);
        assert.equal(captured.updatedContent, blocks);
        assert.equal(captured.updatedContent[0], blocks[0]);
        assert.equal(JSON.stringify(content), before);
    });
});
