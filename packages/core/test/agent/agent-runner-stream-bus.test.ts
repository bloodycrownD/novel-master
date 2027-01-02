import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  EVENT_AGENT_STREAM_TOOL_USE, EVENT_AGENT_STREAM_USAGE, type AgentStreamToolUsePayload, type AgentStreamUsagePayload  } from "../../src/api/model/events/event-types.js";
import {  SimpleEventBus  } from "../../src/api/common/events/simple-event-bus.js";
import { ToolUseBlock } from "../../src/api/model/message/content-block.js";
import {  AgentRunner  } from "../../src/internal/domain/manager/agent/agent-turn.manager.js";

const RUN_ID = "run-test-uuid";

/**
 * 把当前 microtask 队列彻底抽干。`await Promise.resolve()` 只能 drain 一格，
 * 改造后的 wrapStreamForBus 用单条 queueMicrotask 合并刷新，跑一次就够；
 * 为了在多批次场景也稳妥，循环几次把链式调度的尾巴也吃掉。
 */
async function drainMicrotasks(depth = 4): Promise<void> {
    for (let i = 0; i < depth; i++) {
        await Promise.resolve();
    }
}

describe("agent-runner stream bus", () => {
    // 文本与思考增量不走 wrapStreamForBus（走流式行按拍发，见 agent-stream-row.test.ts）；这里只管工具调用与用量。
    it("同批次工具调用事件合并到单条 microtask 刷新，userOnStream 先于 publish", async () => {
        const bus = new SimpleEventBus();
        const sessionId = "sess-1";
        const published: string[] = [];
        let userCalled = 0;

        bus.subscribe(EVENT_AGENT_STREAM_TOOL_USE, () => {
            published.push("tool-use");
        });

        const onStream = AgentRunner.wrapStreamForBus({
            bus,
            sessionId,
            runId: RUN_ID,
            userOnStream: () => {
                userCalled += 1;
                // userOnStream 在 publish 之前同步触发，所以这里 published 必须仍是空的——
                // bus.publish 永远被推迟到 microtask 里跑，避免订阅者重入发布方。
                assert.equal(published.length, 0, "userOnStream 必须先于 bus.publish，publish 不能同步执行");
            },
        });
        assert.ok(onStream);

        onStream!({ type: "CHAT:BLOCK_END", index: 2, block: new ToolUseBlock("t1", "read", { path: "a.txt" }) });
        onStream!({ type: "CHAT:BLOCK_END", index: 3, block: new ToolUseBlock("t2", "write", { path: "b.txt" }) });
        assert.equal(userCalled, 2);
        // 两条 event 都已入队，但还在同一同步批次内，bus.publish 仍未触发。
        assert.equal(published.length, 0);

        await drainMicrotasks();
        assert.deepEqual(published, ["tool-use", "tool-use"]);
    });

    it("没有 userOnStream 时仍走合并 microtask 刷新", async () => {
        const bus = new SimpleEventBus();
        const published: string[] = [];

        bus.subscribe(EVENT_AGENT_STREAM_TOOL_USE, () => {
            published.push("tool-use");
        });

        const onStream = AgentRunner.wrapStreamForBus({ bus, sessionId: "sess-2", runId: RUN_ID });
        assert.ok(onStream);

        onStream!({ type: "CHAT:BLOCK_END", index: 2, block: new ToolUseBlock("t1", "read", {}) });
        assert.equal(published.length, 0);

        await drainMicrotasks();
        assert.deepEqual(published, ["tool-use"]);
    });

    it("STREAM_TOOL_USE payload 携带 runId 与工具字段", async () => {
        const bus = new SimpleEventBus();
        const sessionId = "sess-run-id";
        const payloads: AgentStreamToolUsePayload[] = [];

        bus.subscribe(EVENT_AGENT_STREAM_TOOL_USE, (p: AgentStreamToolUsePayload) => payloads.push(p));

        const onStream = AgentRunner.wrapStreamForBus({ bus, sessionId, runId: RUN_ID });
        onStream!({ type: "CHAT:BLOCK_END", index: 2, block: new ToolUseBlock("t1", "read", { path: "x" }) });

        await drainMicrotasks();

        assert.equal(payloads.length, 1);
        assert.equal(payloads[0]!.sessionId, sessionId);
        assert.equal(payloads[0]!.runId, RUN_ID);
        assert.equal(payloads[0]!.id, "t1");
        assert.equal(payloads[0]!.name, "read");
        assert.deepEqual(payloads[0]!.input, { path: "x" });
    });

    it("T-M4: usage 事件透传走合并 microtask，step 口径经 usageBase 换算 run 级累计", async () => {
        const bus = new SimpleEventBus();
        const sessionId = "sess-usage";
        const payloads: AgentStreamUsagePayload[] = [];
        bus.subscribe(EVENT_AGENT_STREAM_USAGE, (p: AgentStreamUsagePayload) => payloads.push(p));

        // run 级基线：前序 step 已并入 100（step done 补发推进后的形态）
        const usageBase = { completionTokens: 100 };
        const onStream = AgentRunner.wrapStreamForBus({ bus, sessionId, runId: RUN_ID, usageBase });

        onStream!({ type: "CHAT:USAGE", usage: { completionTokens: 7 } });
        // usage 缺输出侧（completionTokens undefined）→ 不发
        onStream!({ type: "CHAT:USAGE", usage: { promptTokens: 5 } });
        assert.equal(payloads.length, 0, "publish 仍推迟到 microtask");

        await drainMicrotasks();
        assert.equal(payloads.length, 1);
        assert.equal(payloads[0]!.sessionId, sessionId);
        assert.equal(payloads[0]!.runId, RUN_ID);
        // step 口径 7 + 基线 100 = run 级 107（消费端零算术）
        assert.equal(payloads[0]!.completionTokens, 107);
        assert.equal(payloads[0]!.source, "usage");
    });

    it("T-M4: 未注入 usageBase 时 step 累计值原样作为 run 级值（缺省兼容）", async () => {
        const bus = new SimpleEventBus();
        const payloads: AgentStreamUsagePayload[] = [];
        bus.subscribe(EVENT_AGENT_STREAM_USAGE, (p: AgentStreamUsagePayload) => payloads.push(p));

        const onStream = AgentRunner.wrapStreamForBus({ bus, sessionId: "sess-usage-2", runId: RUN_ID });
        onStream!({ type: "CHAT:USAGE", usage: { completionTokens: 9 } });

        await drainMicrotasks();
        assert.equal(payloads.length, 1);
        assert.equal(payloads[0]!.completionTokens, 9);
    });
});
