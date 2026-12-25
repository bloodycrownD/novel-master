import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ChatMessageClassifier } from "../../src/internal/domain/component/message/chat-message.classifier.js";
import { TextBlocks } from "@novel-master/core/model/message";
import type { NovelMasterChatMessage, MessageAttachment } from "@novel-master/core/model/message";
import { Result } from "../../src/api/common/errors/result.js";

function stubMessage(overrides: Partial<NovelMasterChatMessage> & Pick<NovelMasterChatMessage, "role" | "content">): NovelMasterChatMessage {
    return {
        id: "msg-1",
        sessionId: "sess-1",
        seq: 1,
        provider: null,
        createdAtMs: 0,
        hidden: false,
        ...overrides,
    };
}

const toolResultBlock = { type: "tool_result" as const, toolUseId: "tu1", tool: "read", result: Result.ok("ok") };

describe("extractEditableTextFromMessage (T-CB3)", () => {
    it("T-C2: 多 text 块以双换行拼接", () => {
        const message = stubMessage({
            role: "user",
            content: { blocks: [{ type: "text", text: "  hello  " }, { type: "text", text: "world" }] },
        });
        assert.equal(ChatMessageClassifier.editableText(message), "hello\n\nworld");
    });

    it("纯 tool_result user 不可提取文本", () => {
        const message = stubMessage({ role: "user", content: { blocks: [toolResultBlock] } });
        assert.equal(ChatMessageClassifier.editableText(message), null);
    });

    it("空白 text 块返回 null", () => {
        const message = stubMessage({ role: "user", content: { blocks: [{ type: "text", text: "   " }] } });
        assert.equal(ChatMessageClassifier.editableText(message), null);
    });
});

describe("isPlainUserUndoSendEligible (T-CB3)", () => {
    it("T-C3: 纯 tool_result user 不可 Undo Send", () => {
        const message = stubMessage({ role: "user", content: { blocks: [toolResultBlock] } });
        assert.equal(ChatMessageClassifier.isUndoSendEligible(message), false);
    });

    it("plain user 文本 eligible", () => {
        const message = stubMessage({ role: "user", content: new TextBlocks("prompt") });
        assert.equal(ChatMessageClassifier.isUndoSendEligible(message), true);
    });

    it("assistant 不可 Undo Send", () => {
        const message = stubMessage({ role: "assistant", content: new TextBlocks("reply") });
        assert.equal(ChatMessageClassifier.isUndoSendEligible(message), false);
    });
});

/** 构造单个 annotate 批注附件（`source` 必为 `user_ops`）。 */
function annotateAttachment(path = "/x.md"): MessageAttachment {
    return { name: path, source: "user_ops", type: "text", content: null, path, action: "annotate" };
}

describe("Bug3: 批注附件补判 plain user 资格 (T-CB3)", () => {
    it("T-B3-01: 只有批注附件（无 text 块）→ isPlainUserText 返回 true", () => {
        const message = stubMessage({ role: "user", content: { blocks: [] }, attachments: [annotateAttachment()] });
        assert.equal(ChatMessageClassifier.isPlainUserText(message), true);
    });

    it("T-B3-02: 只有批注附件 → isUndoSendEligible 返回 true", () => {
        const message = stubMessage({ role: "user", content: { blocks: [] }, attachments: [annotateAttachment()] });
        assert.equal(ChatMessageClassifier.isUndoSendEligible(message), true);
    });

    it("T-B3-03: 只有批注附件 → editableText 返回 null（不改）", () => {
        const message = stubMessage({ role: "user", content: { blocks: [] }, attachments: [annotateAttachment()] });
        assert.equal(ChatMessageClassifier.editableText(message), null);
    });

    it("T-B3-04: 既有正文又有批注 → isUndoSendEligible 返回 true（不回归）", () => {
        const message = stubMessage({ role: "user", content: new TextBlocks("正文"), attachments: [annotateAttachment()] });
        assert.equal(ChatMessageClassifier.isUndoSendEligible(message), true);
    });

    it("T-B3-05: assistant 消息含批注 → isPlainUserText 返回 false（role 守卫不回归）", () => {
        const message = stubMessage({ role: "assistant", content: new TextBlocks("reply"), attachments: [annotateAttachment()] });
        assert.equal(ChatMessageClassifier.isPlainUserText(message), false);
    });

    it("T-B3-06: user 消息含 tool_result + 批注 → isPlainUserText 返回 false（hasToolResult 守卫不回归）", () => {
        const message = stubMessage({ role: "user", content: { blocks: [toolResultBlock] }, attachments: [annotateAttachment()] });
        assert.equal(ChatMessageClassifier.isPlainUserText(message), false);
    });

    it("T-B3-08: attachments 为空数组或 undefined 且无正文 → plain/Undo Send 均 false", () => {
        const emptyArray = stubMessage({ role: "user", content: { blocks: [] }, attachments: [] });
        assert.equal(ChatMessageClassifier.isPlainUserText(emptyArray), false);
        assert.equal(ChatMessageClassifier.isUndoSendEligible(emptyArray), false);
        const noField = stubMessage({ role: "user", content: { blocks: [] } });
        assert.equal(ChatMessageClassifier.isPlainUserText(noField), false);
        assert.equal(ChatMessageClassifier.isUndoSendEligible(noField), false);
    });
});
