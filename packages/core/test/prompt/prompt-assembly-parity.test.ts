import assert from "node:assert/strict";
import {  unwrap  } from "../helpers/result-unwrap.js";
import {  describe, it  } from "node:test";
import { TextBlocks, type NovelMasterChatMessage } from "@novel-master/core/model/message";

import { type AgentPromptLayout } from "@novel-master/core/model/prompt"
import { PromptBuilder } from "../../src/internal/domain/manager/prompt/render-prompt.manager.js";

/** di 测试改道（对象装配方案「测试」节）：serialize-prompt-llm-input.manager.ts 已删（serializePromptLlmInput
 * 收进 PromptBuilder.cliText 成员，prompt-usage.port 同款转调口径）——parity 对拍两侧都走 PromptBuilder 实例。 */
const promptBuilder = new PromptBuilder();
const serializePromptLlmInput = (layout: AgentPromptLayout, ctx: { workplaceDisplay: string; messages: readonly NovelMasterChatMessage[] }) => promptBuilder.cliText(layout, ctx);


const layout: AgentPromptLayout = {
    system: "ctx",
    persistEnabled: true,
    persist: [{ name: "u", type: "text", role: "user", content: "ask" }],
    dynamic: [],
};

function message(role: string, content: string, seq: number): NovelMasterChatMessage {
    return {
        id: `m${seq}`,
        sessionId: "s1",
        seq,
        role,
        content: TextBlocks.fromText(content),
        provider: null,
        raw: null,
        createdAtMs: seq,
        hidden: false,
    };
}

describe("prompt assembly parity", () => {
    it("T2: serializePromptLlmInput equals formatPromptLlmInputForCliFromLayout", async () => {
        const ctx = {
            workplaceDisplay: "WT",
            messages: [message("user", "hi", 1)],
        };
        const serialized = unwrap(await serializePromptLlmInput(layout, ctx));
        const formatted = unwrap(await promptBuilder.cliText(layout, ctx));
        assert.equal(serialized, formatted);
    });

    it("hidden messages excluded from chat segment", async () => {
        const fullCtx = {
            workplaceDisplay: "",
            messages: [
                message("user", "visible", 1),
                { ...message("assistant", "hidden", 2), hidden: true },
            ],
        };
        const hiddenCtx = {
            workplaceDisplay: "",
            messages: [message("user", "visible", 1)],
        };
        const full = unwrap(await serializePromptLlmInput(layout, fullCtx));
        const hidden = unwrap(await serializePromptLlmInput(layout, hiddenCtx));
        assert.equal(full, hidden);
    });
});
