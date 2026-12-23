import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Result } from "../../src/api/common/errors/result.js";
import { MessageBodyText } from "../../src/internal/domain/component/message/message-body-text-formatter.js";

describe("MessageBodyText.fromBlocks", () => {
    it("text only → hello", () => {
        assert.equal(MessageBodyText.fromBlocks([{ type: "text", text: "hello" }]), "hello");
    });

    it("text + tool_use + tool_result without JSON blob", () => {
        const body = MessageBodyText.fromBlocks([
            { type: "text", text: "run tool" },
            { type: "tool_use", id: "tu_1", name: "grep", input: {} },
            { type: "tool_result", toolUseId: "tu_1", tool: "grep", result: Result.ok("hits") },
        ]);
        assert.ok(body.includes("run tool"));
        assert.match(body, /\[tool_use name=grep id=tu_1\]/);
        assert.match(body, /\[tool_result id=tu_1\]/);
        assert.ok(body.includes("hits"));
        assert.ok(!body.startsWith("{"));
    });

    it("thinking / redacted_thinking → 不进入正文", () => {
        assert.equal(MessageBodyText.fromBlocks([{ type: "thinking", text: "secret" }]), "");
        assert.equal(MessageBodyText.fromBlocks([{ type: "redacted_thinking", data: "cipher" }]), "");
    });
});
