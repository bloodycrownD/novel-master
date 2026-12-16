/**
 * T-P3 / T-P4 / T-P8 / T-P9（phase-agent-policy）：经 runAgentTurn 完整路径锁
 * 「MCP 占位替换」的装配语义（spec §D）。走真实 in-memory DB + scriptedModel
 * 按调用序回放，在 Pick<DefaultModelRequestService, "request">.request 的 options.tools 缝上断言模型
 * 侧工具名单：
 * - T-P4：无策略 → 主 run 见全部自带 + mcp__ 工具，从不出现占位 mcp；
 * - T-P3：allow ["mcp","read"] → 替换后的 mcp__ 与 read，allow 外的自带工具不出现；
 * - T-P8：子智能体按自己的策略筛选与替换，不继承父；
 * - T-P9：runtime.mcpRuntime 未注入 → 主 run 与子 run 都只有 11 个自带工具（占位被注销）。
 *
 * @module test/service/agent/run-agent-turn-mcp-placeholder.test
 */

import {  Result  } from "../../../src/api/common/errors/either.js";
import type { AppError } from "../../../src/api/common/errors/app-error.js";
import {  unwrap  } from "../../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";

import { type AgentDefinition } from "@novel-master/core/model/agent"
import {  freshCore  } from "../../helpers/fresh-core.js";
import type { CoreSet } from "../../../src/api/registry/core-set.port.js";
import {  type AgentTurnDeps  } from "../../../src/api/service/agent/port/agent-turn.port.js";
import {  type LlmChatResult  } from "../../../src/api/model/llm/index.js";
import type { McpConnectionManager } from "@novel-master/core/service/mcp";
import type { DefaultModelRequestService, ModelRequestOptions } from "../../../src/internal/domain/manager/provider/model-request.manager.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../../helpers/novel-master-fixture.js";
import {  SqliteSavedModelRepository  } from "../../../src/internal/domain/repository/provider/impl/sqlite-saved-model.repository.js";
import {  BUILTIN_PROVIDER_UUID_ANTHROPIC  } from "../../../src/internal/domain/model/provider/builtin-providers.js";
import type { SavedModel } from "../../../src/api/model/provider/saved-model.js";

novelMasterTestFixture();

import {  SessionManager  } from "../../../src/internal/domain/manager/session/session.manager.js";
import {  SqliteProjectRepository  } from "../../../src/internal/domain/repository/project/impl/sqlite-project.repository.js";
import {  SessionRepository  } from "../../../src/internal/domain/repository/session/impl/session.repository.js";
import {  SqliteMessageRepository  } from "../../../src/internal/domain/repository/chat/impl/sqlite-message.repository.js";
import {  SqliteVfsEntryRepository  } from "../../../src/internal/domain/repository/vfs/impl/sqlite-vfs-entry.repository.js";

/** createSubSession 仅管理器有（门面已删）：直构 manager/chat 会话管理器（与 test/chat 同款）。 */
function sessionManagerFor(ctx: ReturnType<typeof getNovelMasterTestContext>): SessionManager {
    return new SessionManager({
        conn: ctx.conn,
        projects: new SqliteProjectRepository(ctx.conn),
        sessions: new SessionRepository(ctx.conn),
        messages: new SqliteMessageRepository(ctx.conn),
        vfs: new SqliteVfsEntryRepository(ctx.conn),
        state: ctx.state,
        agentRegistry: ctx.agentRegistry,
    });
}


const TEST_SAVED_MODEL_ID = "00000000-0000-4000-8000-0000000000b1";
const PROJECT_MODEL_ID = "00000000-0000-4000-8000-0000000000b2";

/** 子代理 def：被 task 工具派生时用（name 不能用内置名 general）。 */
const childAgentDef: AgentDefinition = {
    name: "child-worker",
    prompts: { persist: [], dynamic: [] },
    model: PROJECT_MODEL_ID,
    mode: "subagent",
};

/** 构造一轮 task tool_use 的 model 响应。 */
function taskToolUseResponse(toolUseId: string): LlmChatResult {
    return {
        assistantText: "",
        blocks: [
            {
                type: "tool_use",
                id: toolUseId,
                name: "task",
                input: {
                    description: "子任务",
                    prompt: "请完成子任务",
                    subagentName: "child-worker",
                },
            },
        ],
        raw: {},
    };
}

/** 构造一轮纯文本完成响应（裸 LlmChatResult；Result 包装由 scriptedModel 统一做）。 */
function textDoneResponse(text: string): LlmChatResult {
    return {
        assistantText: text,
        blocks: [{ type: "text", text }],
        raw: {},
    };
}

/** 注册测试不触达调用通道的 stub 管理器（cachedTools 返回一条固定快照）。 */
function stubMcpManager(): McpConnectionManager {
    return {
        serverTools: () => [],
        cachedTools: () => [{ serverId: "fs", toolName: "query", toolDescription: "查询" }],
        connectUnconnected: async () => {},
        connect: async () => ({ serverId: "fs", state: "pending" }),
        serverStatuses: () => [],
        callTool: async () => Result.err({ kind: "protocol", action: "report", detail: "stub: 装配测试不应触达 callTool" }),
        invalidate: () => {},
        closeAll: async () => {},
    };
}

/**
 * 按调用序回放的 mock modelRequests：记录每次 request 收到的模型侧工具名
 * （options.tools 的 name 列表），作为占位替换的断言缝。
 */
function scriptedModel(responses: readonly LlmChatResult[]): Pick<DefaultModelRequestService, "request"> & { readonly toolNames: readonly (readonly string[])[] } {
    const toolNames: string[][] = [];
    let calls = 0;
    return {
        toolNames,
        request: async (_savedModelId: string, _userContent: string, options?: ModelRequestOptions): Promise<Result<LlmChatResult, AppError>> => {
            const idx = calls;
            calls += 1;
            toolNames.push((options?.tools ?? []).map((tool) => tool.name));
            const r = responses[idx];
            if (r == null) {
                throw new Error(`scriptedModel: 第 ${idx} 次调用无预设响应（responses.length=${responses.length}）`);
            }
            return Result.ok(r);
        },
    };
}

/** 装配一轮 run 的 runtime；`args.mcp` 传 stubMcpManager() 注入 MCP 切片，不注入 = T-P9 的「无 MCP 运行环境」。 */
async function makeRuntime(ctx: ReturnType<typeof getNovelMasterTestContext>, args: { readonly modelRequests: Pick<DefaultModelRequestService, "request">; readonly mcp?: McpConnectionManager }): Promise<AgentTurnDeps> {
    await seedSavedModelRow(ctx);
    return {
        // §4.2 AgentTurnDeps 重塑：conn/state 进装配参数；agentRegistry / sessionKkv /
        // workplace / savedModelRepo / providerRepo 由服务构造期自建（真库种子见 seedSavedModelRow）。
        conn: ctx.conn,
        state: ctx.state,
        messages: ctx.messages as unknown as AgentTurnDeps["messages"],
        messageCheckpoint: ctx.messageCheckpoint,
        modelRequests: args.modelRequests,
        ...(args.mcp != null ? { mcp: { connectionManager: args.mcp } } : {}),
        eventBus: realEventBus(),
        compactionConditionEvaluator:
            undefined as unknown as AgentTurnDeps["compactionConditionEvaluator"],
        // 统一路径模型（变更点 12）：runtime 端口收敛为单一 vfs() 工厂（单树服务）。
        vfs: () => ctx.sessionVfs("", ""),
        sessions: sessionManagerFor(ctx),
    };
}

/** 真库种子（§4.2 存储收回核心后取代旧 savedModelRepo 内存 mock）：按原 mock 行形状幂等插入（provider 走 bootstrap 种好的内置 anthropic 行）。 */
async function seedSavedModelRow(ctx: ReturnType<typeof getNovelMasterTestContext>, projectModelEnabled = true): Promise<void> {
    const savedModels = new SqliteSavedModelRepository(ctx.conn);
    const base: Omit<SavedModel, "id" | "enabled"> = {
        providerId: BUILTIN_PROVIDER_UUID_ANTHROPIC,
        vendorModelId: "claude-test",
        modelName: "test-model",
        createdAtMs: 0,
        updatedAtMs: 0,
        settings: {
            schemaVersion: 2,
            internal: { contextWindowTokens: 100000, tokenCounterMode: "auto" },
            generation: { sampling: { enabled: false }, thinkingLevel: "off" },
        },
    };
    // 主 run 与子 run（def.model=PROJECT_MODEL_ID）各一行；旧行为是 findById(any) 恒回
    // enabled 行，真库等价形态 = 两行都种（projectModelEnabled 供「子模型已关闭」用例翻转）。
    const rows = [
        { ...base, id: TEST_SAVED_MODEL_ID, enabled: true },
        { ...base, id: PROJECT_MODEL_ID, enabled: projectModelEnabled },
    ];
    for (const row of rows) {
        const found = await savedModels.findById(row.id);
        if (found.ok && found.value != null) {
            if (found.value.enabled !== row.enabled) await savedModels.updateById({ ...found.value, enabled: row.enabled });
            continue;
        }
        await savedModels.insert(row);
    }
}

/** 装配一个 real eventBus（runChildAgent publishRunLifecycle=true 会发事件）。 */
function realEventBus(): AgentTurnDeps["eventBus"] {
    const handlers = new Map<string, Set<(payload: unknown) => void>>();
    return {
        publish: (type: string, payload: unknown) => {
            const set = handlers.get(type);
            if (set != null) for (const h of set) h(payload);
        },
        subscribe: (type: string, handler: (payload: unknown) => void) => {
            let set = handlers.get(type);
            if (set == null) {
                set = new Set();
                handlers.set(type, set);
            }
            set.add(handler);
            return () => set!.delete(handler);
        },
        unsubscribe: (type: string, handler: (payload: unknown) => void) => {
            handlers.get(type)?.delete(handler);
        },
    } as unknown as AgentTurnDeps["eventBus"];
}

/** 注册主 agent def（test-default-agent，model 必填；tools 策略按用例传）。 */
async function seedDefaultAgent(ctx: ReturnType<typeof getNovelMasterTestContext>, def: Omit<AgentDefinition, "name" | "prompts" | "model">): Promise<void> {
    const core = freshCore(ctx.conn);
    core.register("state", ctx.state);
    const registry = core.get("agentRegistryManager");
    await registry.upsert("test-default-agent", {
        name: "测试默认 Agent",
        prompts: { persist: [], dynamic: [] },
        model: TEST_SAVED_MODEL_ID,
        ...def,
    });
}

/** 注册子代理 def 到 registry（mode=subagent，确保可被 task 工具调用）。 */
async function seedChildAgent(ctx: ReturnType<typeof getNovelMasterTestContext>, def: Omit<AgentDefinition, "name" | "prompts" | "model" | "mode"> = {}): Promise<void> {
    const core = freshCore(ctx.conn);
    core.register("state", ctx.state);
    const registry = core.get("agentRegistryManager");
    await registry.upsert("child-worker", { ...childAgentDef, ...def });
}

/** 跑一轮纯文本主 run（1 次模型请求），返回每次请求的模型侧工具名。 */
async function runSingleTurn(ctx: ReturnType<typeof getNovelMasterTestContext>, args: { readonly mcp?: McpConnectionManager; readonly def?: Omit<AgentDefinition, "name" | "prompts" | "model"> }): Promise<readonly (readonly string[])[]> {
    await seedDefaultAgent(ctx, args.def ?? {});
    const modelRequests = scriptedModel([textDoneResponse("完成")]);
    const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
    const session = unwrap(await ctx.sessions.create(project.id, "S-MCP-PLACEHOLDER"));
    const runtime = await makeRuntime(ctx, { modelRequests, mcp: args.mcp });
    await ctx.state.setCurrentAgentId("test-default-agent");
    await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_ID);
    const result = unwrap(await turnService(runtime).run( { projectId: project.id, sessionId: session.id }, "打个招呼", { stream: false, onStream: () => {} }));
    assert.equal(result.stopReason, "completed");
    return modelRequests.toolNames;
}

/**
 * 跑一轮「主 agent 发 task → 子 agent 完成 → 主 agent 收尾」的完整 turn，
 * 返回每次请求的模型侧工具名（[主, 子, 主] 三次）。
 */
async function runTaskTurn(ctx: ReturnType<typeof getNovelMasterTestContext>, args: { readonly mcp?: McpConnectionManager; readonly parentDef?: Omit<AgentDefinition, "name" | "prompts" | "model">; readonly childDef?: Omit<AgentDefinition, "name" | "prompts" | "model" | "mode"> }): Promise<readonly (readonly string[])[]> {
    await seedDefaultAgent(ctx, args.parentDef ?? {});
    await seedChildAgent(ctx, args.childDef ?? {});
    const modelRequests = scriptedModel([taskToolUseResponse("tu-mcp"), textDoneResponse("子代理已完成"), textDoneResponse("主代理收到结果")]);
    const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
    const session = unwrap(await ctx.sessions.create(project.id, "S-MCP-PLACEHOLDER-TASK"));
    const runtime = await makeRuntime(ctx, { modelRequests, mcp: args.mcp });
    await ctx.state.setCurrentAgentId("test-default-agent");
    await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_ID);
    const result = unwrap(await turnService(runtime).run( { projectId: project.id, sessionId: session.id }, "请派生子代理完成任务", { stream: false, onStream: () => {} }));
    assert.equal(result.stopReason, "completed");
    assert.equal(modelRequests.toolNames.length, 3, `应有 3 次 model 调用（主/子/主），实际=${modelRequests.toolNames.length}`);
    return modelRequests.toolNames;
}

/** di 测试改道（对象装配方案「测试」节·拍板⑪）：原 turnService(runtime) 的假件逐行登记进
 * 一代新登记表（freshCore 每调一次新建一代，register 只盖同名、不清别的行缓存），再取 agentTurn 行；
 * 服务实现经取值属性从 CoreContainer 取件，假件随行生效。可选件（preferences / mcp /
 * streamRegistry / skills）只在测试给了假件时登记——与「未注入」旧口径同形。 */
function turnService(runtime: AgentTurnDeps) {
    const core = freshCore(runtime.conn);
    core.register("state", runtime.state as unknown as CoreSet["persistentStateService"]);
    core.register("sessions", runtime.sessionRuntimeService as unknown as CoreSet["sessionRuntimeService"]);
    core.register("messages", runtime.messageRuntimeService as unknown as CoreSet["messageRuntimeService"]);
    core.register("messageCheckpoint", runtime.messageCheckpoint as unknown as CoreSet["messageCheckpoint"]);
    core.register("modelRequests", runtime.modelRequestService as unknown as CoreSet["modelRequestService"]);
    core.register("eventBus", runtime.eventBus as unknown as CoreSet["eventBus"]);
    if (runtime.persistentPreferences != null) core.register("preferences", runtime.persistentPreferences as unknown as CoreSet["persistentPreferences"]);
    if (runtime.compactionConditionEvaluator != null) core.register("compactionConditions", runtime.compactionConditionEvaluator as unknown as CoreSet["compactionConditionsService"]);
    if (runtime.mcpRuntime != null) core.register("mcp", runtime.mcpRuntime as unknown as CoreSet["mcpRuntime"]);
    if (runtime.streamRegistry != null) core.register("agentTurnExtras", { streamRegistry: runtime.streamRegistry } as unknown as CoreSet["agentTurnExtras"]);
    if (runtime.skillsService != null) core.register("skills", runtime.skills() as unknown as CoreSet["skillsService"]);
    core.register("vfs", runtime.vfs as unknown as CoreSet["vfs"]);
    return core.get("agentTurnService");
}

describe("runAgentTurn 的 MCP 占位替换（spec §D）", () => {
    it("T-P4: 无策略 → 主 run 模型侧含全部自带工具与 mcp__ 工具，从不出现占位 mcp", async () => {
        const ctx = getNovelMasterTestContext();
        const toolNames = await runSingleTurn(ctx, { mcp: stubMcpManager() });
        const names = toolNames[0]!;
        assert.ok(names.includes("mcp__fs__query"), `应含替换后的 mcp__ 工具，实际=${JSON.stringify(names)}`);
        assert.ok(!names.includes("mcp"), "占位 mcp 永远到不了模型");
        assert.ok(names.includes("read") && names.includes("task"), "无策略时全部自带工具在列");
        assert.equal(names.length, 11, "10 自带 + 1 mcp__（变更点 32：agent 工具退役）");
    });

    it("T-P3: allow: [\"mcp\", \"read\"] → 主 run 模型侧含替换后的 mcp__ 工具与 read，不含 allow 外工具与占位", async () => {
        const ctx = getNovelMasterTestContext();
        const toolNames = await runSingleTurn(ctx, { mcp: stubMcpManager(), def: { tools: { allow: ["mcp", "read"] } } });
        const names = toolNames[0]!;
        assert.ok(names.includes("mcp__fs__query"), `allow 含 mcp 时应替换出 mcp__ 工具，实际=${JSON.stringify(names)}`);
        assert.ok(names.includes("read"));
        assert.ok(!names.includes("mcp"), "占位 mcp 到不了模型");
        assert.ok(!names.includes("write") && !names.includes("task"), "allow 外的自带工具不在列");
    });

    it("T-P8: 子智能体按自己的策略筛选与替换，不继承父", async () => {
        const ctx = getNovelMasterTestContext();
        const toolNames = await runTaskTurn(ctx, { mcp: stubMcpManager(), childDef: { tools: { allow: ["read"] } } });
        assert.ok(toolNames[0]!.includes("mcp__fs__query"), "父（无策略）的模型侧含 mcp__ 工具");
        const childNames = toolNames[1]!;
        assert.ok(!childNames.includes("mcp__fs__query"), `子按自己的 allow 筛选，不继承父的 mcp__，实际=${JSON.stringify(childNames)}`);
        assert.ok(!childNames.includes("mcp"), "占位 mcp 到不了模型");
        assert.deepEqual(childNames, ["read"], "子模型侧只有自己 allow 名单内的工具");
    });

    it("T-P9: runtime.mcpRuntime 未注入 → 主 run 模型侧只有 10 个自带工具（占位被注销，无 mcp 也无 mcp__）", async () => {
        const ctx = getNovelMasterTestContext();
        const toolNames = await runSingleTurn(ctx, {});
        const names = toolNames[0]!;
        assert.ok(!names.includes("mcp"), "占位 mcp 被注销");
        assert.ok(names.every((name) => !name.startsWith("mcp__")), "无 MCP 环境，无 mcp__ 工具");
        assert.equal(names.length, 10);
    });

    it("T-P9: runtime.mcpRuntime 未注入 → 子 run 同样无占位也无 mcp__（子 mode 摘 task 后自带 9 件）", async () => {
        const ctx = getNovelMasterTestContext();
        const toolNames = await runTaskTurn(ctx, {});
        const childNames = toolNames[1]!;
        assert.ok(!childNames.includes("mcp"), "子 run 的占位 mcp 被注销");
        assert.ok(childNames.every((name) => !name.startsWith("mcp__")), "子 run 无 mcp__ 工具");
        // 子 agent 硬规则摘 task（变更点 32 后 agent 已不存在）：11 件（含 mcp 占位）- task - 占位注销 = 9。
        assert.equal(childNames.length, 9);
    });
});
