import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AgentStreamRowManager } from "../../src/internal/domain/manager/agent/agent-stream-row.manager.js";
import { freshCore, registerInternalRow } from "../helpers/fresh-core.js";
import { AgentStreamRowState } from "../../src/internal/domain/model/agent/agent-stream-row-state.js";
import { Result } from "../../src/api/common/errors/result.js";
import { BlockEndStreamEvent, TextDeltaStreamEvent, ThinkingDeltaStreamEvent, type LlmProtocolKind } from "../../src/api/model/llm/index.js";
import { NovelMasterChatMessage } from "../../src/api/model/message/message.js";
import type { MessageStreamChanges } from "../../src/api/model/message/message-changes.js";
import { RedactedThinkingBlock, ThinkingBlock, ToolUseBlock } from "../../src/api/model/message/content-block.js";
import { EVENT_AGENT_STREAM_TEXT_DELTA, EVENT_AGENT_STREAM_THINKING_DELTA, type AgentStreamTextDeltaPayload, type AgentStreamThinkingDeltaPayload } from "../../src/api/model/events/event-types.js";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";

const core = freshCore({} as TdbcConnection);
const SESSION = { sessionId: "sess-stream-row", projectId: "proj-1", runId: "run-stream-row" };
const contextOf = (protocol: LlmProtocolKind) => ({ ...SESSION, protocol });
/** 推过至少一个发事件节拍（32ms）。 */
const nextTick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 80));

/** 记录每一次写库的假消息管理器：插行给一个固定 id，改行只记不写。 */
function wireMessageManager(): { updates: Array<{ id: string; changes: MessageStreamChanges }> } {
    const updates: Array<{ id: string; changes: MessageStreamChanges }> = [];
    registerInternalRow("messageManager", {
        append: async (_sessionId: string, message: NovelMasterChatMessage) => Result.ok(NovelMasterChatMessage.builder().id("row-1").sessionId("sess-stream-row").seq(7).role("assistant").content(message.content).build()),
        updateByParams: async (_sessionId: string, id: string, changes: MessageStreamChanges) => {
            updates.push({ id, changes });
            return Result.ok(true);
        },
    } as never);
    return { updates };
}

/** 订阅两种增量事件，按到达顺序记成 `种类:文本`。 */
function recordDeltas(): string[] {
    const order: string[] = [];
    core.get("eventBus").subscribe(EVENT_AGENT_STREAM_TEXT_DELTA, (p: AgentStreamTextDeltaPayload) => order.push(`text:${p.blockIndex}:${p.text}`));
    core.get("eventBus").subscribe(EVENT_AGENT_STREAM_THINKING_DELTA, (p: AgentStreamThinkingDeltaPayload) => order.push(`thinking:${p.blockIndex}:${p.text}`));
    return order;
}

const text = (index: number, delta: string, snapshot: string) => new TextDeltaStreamEvent(index, delta, snapshot);
const thinking = (index: number, delta: string, snapshot: string) => new ThinkingDeltaStreamEvent(index, delta, snapshot);

describe("agent-stream-row", () => {
    it("同一拍内同一块的增量合成一条事件，文本按顺序拼接，payload 带 sessionId 与 runId", async () => {
        wireMessageManager();
        const payloads: AgentStreamTextDeltaPayload[] = [];
        core.get("eventBus").subscribe(EVENT_AGENT_STREAM_TEXT_DELTA, (p: AgentStreamTextDeltaPayload) => payloads.push(p));
        const manager = new AgentStreamRowManager();
        const state = new AgentStreamRowState();
        const context = contextOf("openai");

        manager.push(context, state, text(1, "你", "你"));
        manager.push(context, state, text(1, "好", "你好"));
        manager.push(context, state, text(1, "呀", "你好呀"));
        assert.equal(payloads.length, 0, "拍内不发");

        await nextTick();
        assert.equal(payloads.length, 1, "一拍一条");
        assert.equal(payloads[0]!.text, "你好呀");
        assert.equal(payloads[0]!.blockIndex, 1);
        assert.equal(payloads[0]!.sessionId, SESSION.sessionId);
        assert.equal(payloads[0]!.runId, SESSION.runId);
    });

    it("换了块先把前面那块发出去，不同块的增量不交错", async () => {
        wireMessageManager();
        const order = recordDeltas();
        const manager = new AgentStreamRowManager();
        const state = new AgentStreamRowState();
        const context = contextOf("anthropic");

        manager.push(context, state, text(0, "a", "a"));
        manager.push(context, state, thinking(1, "b", "b"));
        assert.deepEqual(order, ["text:0:a"], "换块时前面那块立刻发出去");
        manager.push(context, state, thinking(1, "c", "bc"));

        await nextTick();
        assert.deepEqual(order, ["text:0:a", "thinking:1:bc"]);
    });

    it("工具调用定型前把前面的增量发完；收尾把剩余发完且只发一次", async () => {
        wireMessageManager();
        const order = recordDeltas();
        const manager = new AgentStreamRowManager();
        const state = new AgentStreamRowState();
        const context = contextOf("openai");

        manager.push(context, state, text(1, "ab", "ab"));
        manager.push(context, state, new BlockEndStreamEvent(2, new ToolUseBlock("t1", "read", {})));
        manager.flushPending(context, state);
        order.push("tool-use");
        manager.push(context, state, thinking(0, "c", "c"));
        await manager.settle(context, state, true);
        assert.deepEqual(order, ["text:1:ab", "tool-use", "thinking:0:c"]);

        await manager.settle(context, state, true);
        manager.push(context, state, text(1, "late", "ablate"));
        await nextTick();
        assert.deepEqual(order, ["text:1:ab", "tool-use", "thinking:0:c"], "收尾过就不再发");
    });

    it("写库内容是按块位置排好的快照块：扁协议思考在前、正文在后", async () => {
        const { updates } = wireMessageManager();
        const manager = new AgentStreamRowManager();
        const state = new AgentStreamRowState();
        const context = contextOf("openai");

        manager.push(context, state, text(1, "a", "a"));
        manager.push(context, state, thinking(0, "t", "t"));
        manager.push(context, state, text(1, "bc", "abc"));
        await nextTick();
        await manager.settle(context, state, true);

        assert.ok(updates.length >= 1, "至少写过一次库");
        for (const update of updates) {
            const content = update.changes.content!;
            assert.deepEqual(content.map((block) => (block.type === "text" || block.type === "thinking" ? block.text : block.type)), ["t", "abc"]);
        }
    });

    it("定型块替换快照块：带签名的思考块、加密思考块、工具调用块按真实块序进库，空位不留块", async () => {
        const { updates } = wireMessageManager();
        const manager = new AgentStreamRowManager();
        const state = new AgentStreamRowState();
        const context = contextOf("anthropic");

        manager.push(context, state, thinking(0, "t", "t"));
        manager.push(context, state, new BlockEndStreamEvent(0, new ThinkingBlock("t", { signature: "SIG" })));
        await nextTick();
        assert.deepEqual(updates.at(-1)!.changes.content!.map((block) => block.type), ["thinking"], "定型之前库里只有已经长出来的那一块");
        manager.push(context, state, text(1, "a", "a"));
        manager.push(context, state, new BlockEndStreamEvent(2, new RedactedThinkingBlock("opaque")));
        manager.push(context, state, new BlockEndStreamEvent(3, new ToolUseBlock("t9", "read", { path: "x" })));
        await nextTick();
        await manager.settle(context, state, true);

        const last = updates.at(-1)!.changes.content!;
        assert.deepEqual(last.map((block) => block.type), ["thinking", "text", "redacted_thinking", "tool_use"]);
        assert.equal(last[0]!.type === "thinking" ? last[0]!.signature : undefined, "SIG");
        assert.equal(last[3]!.type === "tool_use" ? last[3]!.id : undefined, "t9", "定型块原样进库");
    });

    it("只有正文时写库就只有一个正文块；空快照不进库", async () => {
        const { updates } = wireMessageManager();
        const manager = new AgentStreamRowManager();
        const state = new AgentStreamRowState();
        const context = contextOf("gemini");

        manager.push(context, state, text(1, "", ""));
        await nextTick();
        manager.push(context, state, text(1, "a", "a"));
        await nextTick();
        await manager.settle(context, state, true);

        assert.deepEqual(updates.at(-1)!.changes.content!.map((block) => block.type), ["text"], "思考块的位置 0 空着，不留块");
        const appended = await manager.complete(context, state, { content: [new ThinkingBlock("最终", { signature: "S" })] });
        assert.equal(appended.ok, true, "最终内容照常落库");
    });
});
