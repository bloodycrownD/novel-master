/**
 * C1-3：subagent 取末条 assistant text 改走 tail+role 读口。
 *
 * 观测面 = **`MessageService` 层的桩**（不是 repository prototype）：本文件沿用既有
 * `makeMockSubagent` 形态（`runChildAgent` 是桩、不跑真 agent）。⚠️ 若改走真实 agent，
 * `listBySession` 的计数不可能为 0（agent 每 step 的 `session.list()` 走的仍是它），
 * 口径会整个变样。
 */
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
import {  Agent  } from "../../src/api/model/agent/agent.js";
import type { VfsManager } from "@/internal/domain/manager/vfs/vfs.manager.js";
import {  Result  } from "../../src/api/common/errors/result.js";
import {  unwrap  } from "../helpers/result-unwrap.js";

const generalDef: AgentDefinition = {
    name: "general",
    prompts: { persist: [], dynamic: [] },
};

function fakeVfs(): VfsManager {
    return {} as unknown as VfsManager;
}

interface Counts {
    /** queryByParams 不带 role 的调用（全量读口径）。 */
    fullRead: number;
    /** queryByParams 带 role 的调用（尾读口径）。 */
    tailRead: number;
}

function assistantText(text: string): NovelMasterChatMessage {
    return {
        role: "assistant",
        content: { blocks: [{ type: "text", text }] },
    } as unknown as NovelMasterChatMessage;
}

function assistantToolUseOnly(id: string): NovelMasterChatMessage {
    return {
        role: "assistant",
        content: {
            blocks: [{ type: "tool_use", id, name: "read", input: { path: "/a" } }],
        },
    } as unknown as NovelMasterChatMessage;
}

function toolResult(id: string): NovelMasterChatMessage {
    return {
        role: "user",
        content: {
            blocks: [{ type: "tool_result", toolUseId: id, tool: "read", result: Result.ok("...") }],
        },
    } as unknown as NovelMasterChatMessage;
}

/** 复刻既有 mock subagent，但把 `messages.queryByParams` 的两个读口径都装上计数器。 */
function makeMock(childMessages: readonly NovelMasterChatMessage[], counts: Counts): {
    readonly ctx: BuiltinToolSubagentContext;
} {
    // DI 改道：task 工具经 AgentManager.queryMergedByProjectId 拿合并清单（旧 AgentRegistryService 口已退役）。
    const agentManager = {
        queryMergedByProjectId: async () =>
            Result.ok([new Agent("agent-0", "global", null, 0, "name: general", Result.ok(generalDef))]),
    } as unknown as BuiltinToolSubagentContext["agentManager"];
    const messages = {
        // 错误通道迁移八期后 task 工具读口：queryByParams 一个口承载全量读与尾读
        // （role/limit/descending 参数区分）；计数按是否带 role 分口径。
        queryByParams: async (params: { sessionId?: string; role?: string; limit?: number; descending?: boolean }) => {
            if (params.role != null) {
                counts.tailRead += 1;
            } else {
                counts.fullRead += 1;
            }
            let rows = [...childMessages];
            if (params.role != null) {
                // 与 SqliteMessageRepository 同款：先按 role 过滤再取尾 limit 条
                // （夹在中间的其它 role 不占配额）。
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
    const sessions = {
        // 续用读口（DI 改道）：本文件用例都不带 sessionId 续用，queryById 不会被消费。
        queryById: async () => Result.ok(null),
    } as unknown as BuiltinToolSubagentContext["sessions"];
    const result: AgentRunResult = {
        stepsExecuted: 1,
        finished: true,
        stopReason: "completed",
        rounds: [],
    };
    return {
        ctx: {
            agentManager,
            messages,
            sessions,
            depth: 0,
            callableAgents: [{ name: "general" }],
            parentSignal: new AbortController().signal,
            parentSessionId: "parent",
            isSessionRunActive: () => false,
            createChildSession: async () => Result.ok("child-1"),
            resolveChildModelId: () =>
                Result.ok({
                    savedModelId: "m",
                    workspaceModelId: "m",
                }),
            runChildAgent: async () => Result.ok(result),
        },
    };
}

function toolCtx(subagent: BuiltinToolSubagentContext): BuiltinToolContext {
    return {
        vfs: fakeVfs(),
        projectId: "proj",
        sessionId: "parent",
        subagent,
    };
}

async function runTask(
    messages: readonly NovelMasterChatMessage[]
): Promise<{ text: string; counts: Counts }> {
    const counts: Counts = { fullRead: 0, tailRead: 0 };
    const { ctx } = makeMock(messages, counts);
    const output = unwrap(await subagentTool.run(
        { description: "d", prompt: "p", subagentName: "general" },
        toolCtx(ctx),
    ));
    return { text: output.text, counts };
}

describe("subagent 末条 assistant text：tail+role 读口", () => {
    it("T-SUB-TAIL1 零次全量读、取 tail(assistant,8)", async () => {
        const messages: NovelMasterChatMessage[] = [];
        // 41 条子会话夹具：20 轮 × (assistant tool_use + tool_result) = 40，再加
        // 末条 assistant text。（不是以前注释里写的 50 条——按循环实数就是 41。）
        for (let i = 0; i < 20; i++) {
            messages.push(assistantToolUseOnly(`tu-${i}`));
            messages.push(toolResult(`tu-${i}`));
        }
        messages.push(assistantText("末条正文"));

        const { text, counts } = await runTask(messages);
        assert.equal(text, "末条正文");
        assert.equal(counts.fullRead, 0, "不得触发全量读口");
        assert.equal(counts.tailRead, 1);
    });

    it("T-SUB-TAIL2 尾部夹 5 条 tool_result 仍取到末条 assistant 正文", async () => {
        const messages: NovelMasterChatMessage[] = [assistantText("目标正文")];
        for (let i = 0; i < 5; i++) {
            messages.push(toolResult(`tu-${i}`));
        }
        const { text, counts } = await runTask(messages);
        // limit=1 会被这 5 条 user/tool_result 吃掉 ⇒ role 过滤是必需的。
        assert.equal(text, "目标正文");
        assert.equal(counts.fullRead, 0);
    });

    it("T-SUB-TAIL3 连续 9 条 tool_use-only assistant → 已知差异：undefined + 兜底文案", async () => {
        const messages: NovelMasterChatMessage[] = [assistantText("更早的正文")];
        for (let i = 0; i < 9; i++) {
            messages.push(assistantToolUseOnly(`tu-x-${i}`));
            messages.push(toolResult(`tu-x-${i}`));
        }
        const { text, counts } = await runTask(messages);
        // limit=8 只覆盖不到更早那条 → 返回兜底文案（把已知差异钉成期望）。
        assert.match(text, /^\[子代理未完成任务: stopReason=completed\]$/);
        assert.equal(counts.tailRead, 1);
    });
});