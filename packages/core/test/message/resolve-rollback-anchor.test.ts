/**
 * Pure unit tests for rollback turn anchor resolution.
 */
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { type NovelMasterChatMessage } from "@novel-master/core/model/message";
import {  RollbackAnchor  } from "../../src/internal/domain/component/message/rollback-anchor-resolver.js";

function msg(
    id: string,
    role: string,
    blocks: NovelMasterChatMessage["content"]["blocks"],
    seq: number,
): NovelMasterChatMessage {
    return {
        id,
        sessionId: "s1",
        seq,
        role,
        content: { blocks },
        provider: null,
        createdAtMs: seq,
        hidden: false,
    };
}

describe("RollbackAnchor.resolve", () => {
    it("maps assistant with paired tool_result to tool_result message", () => {
        const messages = [
            msg("a1", "assistant", [
                { type: "tool_use", id: "tu1", name: "read", input: {} },
            ], 1),
            msg("u1", "user", [
                { type: "tool_result", toolUseId: "tu1", tool: "read", result: { ok: true, value: "ok" } },
            ], 2),
        ];
        const effective = RollbackAnchor.resolve(messages, "a1");
        assert.equal(effective?.id, "u1");
    });

    it("keeps user anchor unchanged", () => {
        const messages = [
            msg("u1", "user", [{ type: "text", text: "hi" }], 1),
            msg("a1", "assistant", [{ type: "text", text: "hello" }], 2),
        ];
        const effective = RollbackAnchor.resolve(messages, "u1");
        assert.equal(effective?.id, "u1");
    });

    it("keeps text-only assistant anchor unchanged", () => {
        const messages = [
            msg("a1", "assistant", [{ type: "text", text: "hello" }], 1),
        ];
        const effective = RollbackAnchor.resolve(messages, "a1");
        assert.equal(effective?.id, "a1");
    });

    it("keeps assistant without paired tool_result unchanged", () => {
        const messages = [
            msg("a1", "assistant", [
                { type: "tool_use", id: "tu1", name: "read", input: {} },
            ], 1),
        ];
        const effective = RollbackAnchor.resolve(messages, "a1");
        assert.equal(effective?.id, "a1");
    });
});
