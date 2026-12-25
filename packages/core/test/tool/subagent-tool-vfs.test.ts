import assert from "node:assert/strict";
import {  describe, it  } from "node:test";

import type { AgentDefinition } from "../../src/api/model/agent/agent-definition.js";
import type { AgentRunResult } from "../../src/api/model/agent/agent-run-result.js";
import type { AppError } from "../../src/api/common/errors/app-error.js";
import {  Result  } from "../../src/api/common/errors/result.js";
import type { NovelMasterChatMessage } from "../../src/api/model/message/message.js";
import {  subagentTool, type TaskToolInput, type TaskToolOutput  } from "../../src/internal/domain/manager/tool/subagent/subagent-tool.manager.js";
import type {
    BuiltinToolContext,
    BuiltinToolSubagentContext,
    RunChildAgentOptions,
} from "../../src/internal/domain/manager/tool/core/builtin-tool-context.manager.js";
import type { AgentRegistryService } from "../../src/api/service/agent/port/agent-registry.port.js";
import {  unwrap  } from "../helpers/result-unwrap.js";

const generalDef: AgentDefinition = {
    name: "general",
    prompts: { persist: [], dynamic: [] },
};

/**
 * T-T9 / P0-4：task 工具在父 agent 上下文中的 ctx.vfs 是父 session 的 VFS。
 *
 * 注意：本测试验证的是 **task 工具本身** 在父 agent 上下文中的 ctx.vfs——它是
 * 父 agent 的 VFS 视图。子 agent 运行时的 toolCtx.vfs 同样指向父 session
 * （共享父工作区语义），那条路径由 `subsession-workspace-isolation.test.ts`
 * 的 T-SS-3/4 覆盖。本测试里的 `runChildAgent` 是 mock，不跑真实装配。
 */
describe("子代理 VFS 可见性（T-T9 / P0-4）", () => {
    it("task 工具 ctx.vfs 是父 session VFS（预置文件可读）", async () => {
        // 父 session VFS 视图（mock）：含 /outline.md。这是父 agent 上下文的 VFS；
        // 子 agent 装配的 VFS 同样指向父 session（共享父工作区，见 T-SS-3/4）。
        const parentVfs = {
            read: async () => ({ content: "# 大纲\n主角：林白" }),
        } as never;

        let observedVfsInRunChild: unknown = undefined;
        let observedProjectId: string | undefined;
        let observedParentSessionId: string | undefined;

        const agentRegistry = {
            listAgentIds: async () => Result.ok(["id-1"]),
            list: async () => Result.ok([generalDef].map((d, i) => ({ kind: "valid" as const, fileName: `agent-${i}`, filePath: `/meta/agents/agent-${i}.yaml`, layer: "global" as const, def: d }))),
            get: async () => Result.ok(generalDef),
            getRawWire: async () => Result.ok(null),
            upsert: async () => Result.ok(undefined),
            delete: async () => Result.ok(undefined),
        } as unknown as AgentRegistryService;
        const messages = {
            listBySession: async () => ({
                kind: "completed",
                value: [{ role: "assistant", content: { blocks: [{ type: "text", text: "ok" }] } } as unknown as NovelMasterChatMessage],
            }),
            // tail+role 读口（subagent-tool 现在的消费方）：先按 role 过滤再取末 limit 条。
            listBySessionTailOfRole: async (_sid: string, options: { role: string; limit: number }) => ({
                kind: "completed",
                value: [{ role: "assistant", content: { blocks: [{ type: "text", text: "ok" }] } } as unknown as NovelMasterChatMessage]
                    .filter((m) => m.role === options.role)
                    .slice(-Math.max(1, Math.floor(options.limit))),
            }),
        } as unknown as BuiltinToolSubagentContext["messages"];
        type TestSessions = BuiltinToolSubagentContext["sessions"] & {
            createSubSession: (parent: string, project: string, title?: string | null) => Promise<{ readonly id: string; readonly parentSessionId: string; readonly projectId: string }>;
        };
        const sessions = {
            createSubSession: async (parent: string, project: string, _title?: string | null) => {
                observedProjectId = project;
                observedParentSessionId = parent;
                return { id: "child-1", parentSessionId: parent, projectId: project };
            },
        } as unknown as TestSessions;

        const subagent: BuiltinToolSubagentContext = {
            agentRegistry,
            messages,
            sessions,
            depth: 0,
            callableAgents: [{ name: "general" }],
            parentSignal: new AbortController().signal,
            createChildSession: async (title) => {
                const s = await sessions.createSubSession("parent-sess", "proj-x", title);
                return Result.ok(s.id);
            },
            // 续用校验用（spec G4）：与 createSubSession 的父 id 保持一致。
            parentSessionId: "parent-sess",
            isSessionRunActive: () => false,
            resolveChildModelId: (def) =>
                Result.ok({
                    savedModelId: def.model ?? "parent-model",
                    workspaceModelId: "ws-model",
                }),
            runChildAgent: async (_def, _sid, _opts: RunChildAgentOptions): Promise<Result<AgentRunResult, AppError>> => {
                // 在真实 runChildAgent 实现里，这里会 runtime.sessionVfs(parentProjectId, parentSessionId)。
                observedVfsInRunChild = parentVfs; // 模拟：用 parentVfs 装配子 toolCtx.vfs（共享父工作区）
                return Result.ok({ stepsExecuted: 1, finished: true, stopReason: "completed", rounds: [] });
            },
        };

        const ctx: BuiltinToolContext = {
            vfs: parentVfs,
            projectId: "proj-x",
            sessionId: "parent-sess",
            subagent,
        };

        const out: TaskToolOutput = unwrap(await subagentTool.run(
            { description: "读大纲", prompt: "请读 /outline.md", subagentName: "general" } satisfies TaskToolInput,
            ctx,
        ));

        // 子 session 创建时父 projectId/sessionId 正确透传。
        assert.equal(observedProjectId, "proj-x");
        assert.equal(observedParentSessionId, "parent-sess");
        // runChildAgent 内部观测到的 vfs 与父 session VFS 是同一引用。
        assert.equal(observedVfsInRunChild, parentVfs);
        // task 工具回流文本正常。
        assert.equal(out.text, "ok");
        assert.equal(out.subagentSessionId, "child-1");
    });
});
