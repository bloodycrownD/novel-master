import assert from "node:assert/strict";
import { unwrap } from "../helpers/result-unwrap.js";
import { describe, it } from "node:test";
import { TextBlocks, type NovelMasterChatMessage } from "@novel-master/core/model/message";
import { type AgentPromptLayout, type PromptRenderContext } from "@novel-master/core/model/prompt";
import { PromptBuilder } from "../../src/internal/domain/manager/prompt/render-prompt.manager.js";
import { freshCore, getInternalRow } from "../helpers/fresh-core.js";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";

// di 测试改道（对象装配方案「测试」节）：PromptBuilder 补成类登记内部行，静态调用改取行后调实例方法。
freshCore({} as TdbcConnection);
const promptBuilder: PromptBuilder = getInternalRow("promptBuilder");

const fixedNow = new Date(2026, 4, 24, 9, 0, 0);

function message(role: string, content: string, seq: number): NovelMasterChatMessage {
    return { id: `m${seq}`, sessionId: "s1", seq, role, content: TextBlocks.fromText(content), provider: null, raw: null, createdAtMs: seq, hidden: false };
}

const fullLayout: AgentPromptLayout = {
    system: "sys",
    workplace: true,
    persist: [{ name: "persona", type: "text", role: "user", content: "人设" }],
    dynamic: [{ name: "state", type: "text", role: "user", content: "dyn" }],
};

const baseCtx: PromptRenderContext = {
    workplaceDisplay: "WT",
    messages: [message("user", "hi", 1)],
    now: fixedNow,
};

describe("T-SK9: 技能索引段已从提示词移除", () => {
    it("assembly 不产出技能索引段", async () => {
        const segments = unwrap(await promptBuilder.assemble(fullLayout, baseCtx));
        const ids = segments.map((s) => s.id);
        assert.ok(ids.includes("system"));
        assert.ok(ids.includes("prompt-workplace"));
        assert.ok(ids.every((id) => id !== "prompt-skills"));
    });

    it("llm input 不产出技能索引合成消息", async () => {
        const input = unwrap(await promptBuilder.llmInput(fullLayout, baseCtx));
        assert.deepEqual(input.messages.slice(0, 3).map((m) => m.id), ["prompt:workplace", "prompt:persona", "m1"]);
        assert.equal(input.messages.some((m) => m.id === "prompt:skills"), false);
    });

    it("zones：persistCount 只计 workplace 与 persist 文本（不再计技能索引）", () => {
        const withWorkplace = promptBuilder.zones(fullLayout, { workplaceDisplay: "WT" });
        assert.equal(withWorkplace.persistCount, 2);
        const withoutWorkplace = promptBuilder.zones(fullLayout, { workplaceDisplay: "" });
        assert.equal(withoutWorkplace.persistCount, 1);
    });

    it("zones 边界与 llm input 实际 messages 对齐（persist 前缀切片）", async () => {
        const input = unwrap(await promptBuilder.llmInput(fullLayout, baseCtx));
        const zones = promptBuilder.zones(fullLayout, { workplaceDisplay: "WT" });
        const persistIds = input.messages.slice(0, zones.persistCount).map((m) => m.id);
        assert.deepEqual(persistIds, ["prompt:workplace", "prompt:persona"]);
        assert.equal(input.messages[input.messages.length - 1]!.id, "prompt:state");
    });
});
