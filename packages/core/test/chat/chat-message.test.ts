/**
 * 消息查询函数与消息编辑合并（T-CB3）。
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ChatMessageClassifier } from "../../src/internal/domain/component/message/chat-message.classifier.js";
import { DefaultChatPartsService } from "../../src/api/service/chat/impl/chat-parts.service.js";
import type { NovelMasterChatMessage } from "../../src/api/model/message/message.js";
import { Result } from "../../src/api/common/errors/result.js";
import { TextBlocks } from "@novel-master/core/model/message";

function makeMsg(role: string, blocks: NovelMasterChatMessage["content"]["blocks"], attachments?: NovelMasterChatMessage["attachments"]): NovelMasterChatMessage {
    return {
        id: "m1",
        sessionId: "s1",
        seq: 1,
        role,
        content: { blocks },
        ...(attachments != null ? { attachments } : {}),
        provider: null,
        createdAtMs: 0,
        hidden: false,
    };
}

describe("ChatMessageClassifier 查询函数（T-CB3）", () => {
    it("role=user + 纯 text → isUserInput true / hasToolResult false", () => {
        const msg = makeMsg("user", [{ type: "text", text: "你好" }]);
        assert.equal(ChatMessageClassifier.isUserInput(msg), true);
        assert.equal(ChatMessageClassifier.hasToolResult(msg), false);
    });

    it("role=user + 含 tool_result → isUserInput false / hasToolResult true", () => {
        const msg = makeMsg("user", [{ type: "tool_result", toolUseId: "tu_1", tool: "read", result: Result.ok("result") }]);
        assert.equal(ChatMessageClassifier.isUserInput(msg), false);
        assert.equal(ChatMessageClassifier.hasToolResult(msg), true);
    });

    it("role=assistant → isUserInput false", () => {
        const msg = makeMsg("assistant", [{ type: "text", text: "我回复" }]);
        assert.equal(ChatMessageClassifier.isUserInput(msg), false);
    });

    it("toolUseCount 只数 tool_use 块；新增 signature 不影响计数", () => {
        const msg = makeMsg("assistant", [
            { type: "text", text: "先看文件" },
            { type: "tool_use", id: "tu1", name: "read", input: { path: "/a.md" } },
            { type: "tool_use", id: "tu2", name: "grep", input: { pattern: "x" }, signature: "sig" },
            { type: "tool_result", toolUseId: "tu1", tool: "read", result: { ok: true, value: "x" } },
        ]);
        assert.equal(ChatMessageClassifier.toolUseCount(msg), 2);
    });

    it("MA-5: 部分非法附件下批注仍被识别 → isPlainUserText true", () => {
        // 宽容读法（逐条 safeParse 丢弃非法项）已退役为一次性迁移剪枝（chat-message-attachments-prune-v1），
        // 行读口 fromRow 对 attachments_json 是严格口径；这里直接钉分类器语义：含批注附件的 user 消息仍是 plain。
        const attachments = [
            { name: "/bad.md", source: "user_ops", type: "text", content: null, path: "/bad.md", action: "annotate" },
            { name: "__no_path__", source: "user_ops", type: "text", content: null, action: "annotate" },
        ] as unknown as NovelMasterChatMessage["attachments"];
        const msg = makeMsg("user", [{ type: "text", text: "" }], attachments);
        assert.equal(
            ChatMessageClassifier.isPlainUserText(msg),
            true,
            "只有批注的 user 消息仍应按 plain user 处理（连续 user 守卫依赖它）",
        );
    });

    it("editableText 多 text 块以双换行拼接；纯 tool_result / 空白 text 返回 null", () => {
        const multi = makeMsg("user", [
            { type: "text", text: "  hello  " },
            { type: "text", text: "world" },
        ]);
        assert.equal(ChatMessageClassifier.editableText(multi), "hello\n\nworld");
        const toolOnly = makeMsg("user", [{ type: "tool_result", toolUseId: "tu1", tool: "read", result: Result.ok("ok") }]);
        assert.equal(ChatMessageClassifier.editableText(toolOnly), null);
        const blank = makeMsg("user", [{ type: "text", text: "   " }]);
        assert.equal(ChatMessageClassifier.editableText(blank), null);
    });
});

describe("ChatPartsService.applyTextEdit（T-CB3）", () => {
    const chatParts = new DefaultChatPartsService();

    it("替换首个 text 块为 editedText；非文本块保序，后续 text 块丢弃", () => {
        const toolUse = { type: "tool_use" as const, id: "tu1", name: "read", input: { path: "/a.md" } };
        const toolResult = { type: "tool_result" as const, toolUseId: "tu1", tool: "read", result: Result.ok("content") };
        const message = makeMsg("assistant", [
            { type: "text", text: "旧正文" },
            toolUse,
            { type: "text", text: "第二段" },
            toolResult,
        ]);
        const edited = chatParts.applyTextEdit(message, "新正文");
        assert.ok(edited.ok);
        assert.equal(edited.value.content.blocks.length, 3);
        // 返回块是 TextBlock 类实例，deepStrictEqual 会比原型；按字段钉住内容即可。
        assert.equal(edited.value.content.blocks[0]?.type, "text");
        assert.equal(edited.value.content.blocks[0]?.text, "新正文");
        assert.equal(edited.value.content.blocks[1], toolUse, "非文本块引用原样保留");
        assert.equal(edited.value.content.blocks[2], toolResult, "非文本块引用原样保留");
        assert.equal(edited.value.id, message.id);
        assert.equal(edited.value.role, message.role);
    });

    it("没有 text 块时只保留非文本块（不凭空插入 text）", () => {
        const toolUse = { type: "tool_use" as const, id: "tu1", name: "read", input: {} };
        const message = makeMsg("assistant", [toolUse]);
        const edited = chatParts.applyTextEdit(message, "新正文");
        assert.ok(edited.ok);
        assert.deepEqual(edited.value.content.blocks, [toolUse]);
        assert.equal(edited.value.content.blocks[0], toolUse);
    });

    it("原消息对象与块数组不被改动", () => {
        const blocks = [{ type: "text" as const, text: "旧正文" }];
        const message = makeMsg("user", blocks);
        const edited = chatParts.applyTextEdit(message, "新正文");
        assert.ok(edited.ok);
        assert.equal(blocks[0]?.text, "旧正文");
        assert.notEqual(edited.value.content.blocks, blocks);
    });

    it("TextBlocks.of 的正文可被替换并保持 role", () => {
        const message = makeMsg("user", new TextBlocks("你好").blocks);
        const edited = chatParts.applyTextEdit(message, "你好呀");
        assert.ok(edited.ok);
        assert.equal(edited.value.content.blocks.length, 1);
        assert.equal(edited.value.content.blocks[0]?.type, "text");
        assert.equal(edited.value.content.blocks[0]?.text, "你好呀");
    });
});
