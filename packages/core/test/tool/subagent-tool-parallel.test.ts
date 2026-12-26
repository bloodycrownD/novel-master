import assert from "node:assert/strict";
import {  describe, it  } from "node:test";

import type { AgentDefinition } from "../../src/api/model/agent/agent-definition.js";
import type { AgentRunResult } from "../../src/api/model/agent/agent-run-result.js";
import type { NovelMasterChatMessage } from "../../src/api/model/message/message.js";
import {  subagentTool  } from "../../src/internal/domain/manager/tool/subagent/subagent-tool.manager.js";
import type {
    BuiltinToolContext,
    BuiltinToolSubagentContext,
} from "../../src/internal/domain/manager/tool/core/builtin-tool-context.manager.js";
import {  ToolRunner  } from "../../src/internal/domain/manager/tool/core/tool-runner.manager.js";
import { mountToolRegistry } from "../helpers/split-tool-registry.js";
import {  Result  } from "../../src/api/common/errors/result.js";
import {  Agent  } from "../../src/api/model/agent/agent.js";

const generalDef: AgentDefinition = {
    name: "general",
    prompts: { persist: [], dynamic: [] },
};

interface SetupOpts {
    readonly stopReason?: AgentRunResult["stopReason"];
    readonly parentSignal?: AbortSignal;
}

function setupParallel(opts: SetupOpts = {}): {
    readonly ctx: BuiltinToolContext;
    readonly subagent: BuiltinToolSubagentContext;
    readonly runChildAgentCalls: { childSessionId: string; signal: AbortSignal }[];
    readonly createdSessions: { id: string; title: string }[];
} {
    const stopReason = opts.stopReason ?? "completed";
    const runChildAgentCalls: { childSessionId: string; signal: AbortSignal }[] = [];
    const createdSessions: { id: string; title: string }[] = [];
    const childMsgs = new Map<string, NovelMasterChatMessage[]>();
    let counter = 0;
    const defs = [generalDef];
    // DI 改道：task 工具经 AgentManager.queryMergedByProjectId 拿合并清单（旧 AgentRegistryService 口已退役）。
    const agentManager = {
        queryMergedByProjectId: async () =>
            Result.ok(defs.map((d, i) => new Agent(`agent-${i}`, "global", null, 0, `name: ${d.name}`, Result.ok(d)))),
    } as unknown as BuiltinToolSubagentContext["agentManager"];
    const messages = {
        // 错误通道迁移八期后 task 工具读口：queryByParams（sessionId/role/limit/descending 四条件）。
        queryByParams: async (params: { sessionId?: string; role?: string; limit?: number; descending?: boolean }) => {
            let rows = [...(childMsgs.get(params.sessionId ?? "") ?? [])];
            if (params.role != null) {
                rows = rows.filter((m) => m.role === params.role);
            }
            if (params.descending === true) {
                rows = [...rows].reverse();
            }
            if (params.limit != null) {
                rows = rows.slice(0, Math.max(1, Math.floor(params.limit)));
            }
            return Result.ok(rows);
        },
    } as unknown as BuiltinToolSubagentContext["messages"];
    const createSubSession = async (_parent: string, _proj: string, title?: string | null) => {
        counter += 1;
        const id = `child-${counter}`;
        createdSessions.push({ id, title: title ?? "" });
        childMsgs.set(id, [
            { role: "assistant", content: { blocks: [{ type: "text", text: `子代理 ${id} 的回复` }] } } as unknown as NovelMasterChatMessage,
        ]);
        return { id, parentSessionId: _parent, projectId: _proj };
    };
    const sessions = {
        // 续用读口（DI 改道）：并行用例不续用，queryById 不会被消费。
        queryById: async () => Result.ok(null),
    } as unknown as BuiltinToolSubagentContext["sessions"];

    const subagent: BuiltinToolSubagentContext = {
        agentManager,
        messages,
        sessions,
        depth: 0,
        callableAgents: [{ name: "general" }],
        parentSignal: opts.parentSignal ?? new AbortController().signal,
        createChildSession: async (title) => {
            const s = await createSubSession("p", "proj", title);
            return Result.ok(s.id);
        },
        // 续用校验用（spec G4）：与 createSubSession 的父 id 保持一致。
        parentSessionId: "p",
        isSessionRunActive: () => false,
        resolveChildModelId: (def) =>
            Result.ok({
                savedModelId: def.model ?? "parent-saved",
                workspaceModelId: "ws-model",
            }),
        runChildAgent: async (_def, childSessionId, runOpts) => {
            runChildAgentCalls.push({ childSessionId, signal: runOpts.signal });
            // 模拟延迟，让 abort 有时间生效。
            await new Promise((r) => setTimeout(r, 20));
            return Result.ok({
                stepsExecuted: 1,
                finished: stopReason === "completed",
                stopReason,
                rounds: [],
            });
        },
    };

    const ctx: BuiltinToolContext = {
        vfs: {} as never,
        projectId: "proj",
        sessionId: "parent",
        subagent,
    };
    return { ctx, subagent, runChildAgentCalls, createdSessions };
}

describe("task 工具并行派生与 abort 级联", () => {
    it("T-T4: 单消息 2 个 task tool_use 并发执行，各自独立子 session 与回流", async () => {
        const { ctx } = setupParallel();
        const registry = mountToolRegistry();
        registry.register(subagentTool);
        const runner = new ToolRunner();

        const outcomes = await runner.runParallel([
                {
                    name: "task",
                    input: {
                        description: "任务 A",
                        prompt: "请处理 A",
                        subagentName: "general",
                    },
                },
                {
                    name: "task",
                    input: {
                        description: "任务 B",
                        prompt: "请处理 B",
                        subagentName: "general",
                    },
                },
            ],
            ctx,
        );

        assert.equal(outcomes.length, 2);
        assert.ok(outcomes[0]!.ok && outcomes[1]!.ok);
        const out1 = outcomes[0]!.ok ? (outcomes[0] as { output: { text: string; subagentSessionId: string } }).output : null;
        const out2 = outcomes[1]!.ok ? (outcomes[1] as { output: { text: string; subagentSessionId: string } }).output : null;
        assert.ok(out1 && out2);
        assert.notEqual(out1.subagentSessionId, out2.subagentSessionId);
        assert.ok(out1.text.includes(out1.subagentSessionId));
        assert.ok(out2.text.includes(out2.subagentSessionId));
    });

    it("T-T5: abort 级联 — 父 signal abort 后子 runChildAgent 收到 abort 信号（task 自身不阻断）", async () => {
        const parentController = new AbortController();
        const { ctx, runChildAgentCalls } = setupParallel({
            parentSignal: parentController.signal,
        });
        const registry = mountToolRegistry();
        registry.register(subagentTool);
        const runner = new ToolRunner();

        // 启动 task 后立即 abort 父 signal。
        const promise = runner.runParallel([
                {
                    name: "task",
                    input: {
                        description: "x",
                        prompt: "p",
                        subagentName: "general",
                    },
                },
            ],
            ctx,
        );
        parentController.abort();
        await promise;

        assert.equal(runChildAgentCalls.length, 1);
        // 子 agent run 收到的 signal 应反映父 abort（task 工具把 parentSignal 直接透传）。
        assert.ok(
            runChildAgentCalls[0]!.signal.aborted,
            "父 abort 后子 runChildAgent 收到的 signal 应已 aborted",
        );
    });

    it("T-T5: addEventListener('abort', ..., { once: true }) 仅触发一次（多 abort 不重复）", async () => {
        const parentController = new AbortController();
        let abortCount = 0;
        parentController.signal.addEventListener(
            "abort",
            () => {
                abortCount += 1;
            },
            { once: true },
        );
        parentController.abort();
        // 二次 abort 无效（已 aborted，不会再次触发 listener）。
        parentController.abort();
        assert.equal(abortCount, 1);
    });
});
