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

import {  Result  } from "../../../src/api/common/errors/result.js";
import type { AppError } from "../../../src/api/common/errors/app-error.js";
import { AppErrorOps } from "../../../src/api/common/errors/app-error.js";
import {  unwrap  } from "../../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";

import { type AgentDefinition } from "@novel-master/core/model/agent"
import { Agent } from "../../../src/api/model/agent/agent.js";
import { BuiltinTools } from "../../../src/internal/domain/manager/tool/core/register-builtin-tools.manager.js";
import type { LlmProtocolManager } from "../../../src/internal/domain/manager/model/llm-protocol.manager.js";
import type { LlmProtocolKind } from "../../../src/api/model/llm/index.js";
import type { LlmChatRequest } from "../../../src/internal/domain/model/llm/llm-chat-request.js";
import { LlmProvider } from "../../../src/api/model/provider/provider.js";
import type { ProviderManager } from "../../../src/internal/domain/manager/provider/provider.manager.js";
import {  freshCore, getInternalRow, registerInternalRow  } from "../../helpers/fresh-core.js";
import type { CoreSet } from "../../../src/api/registry/core-set.port.js";
import {  type AgentTurnDeps  } from "../../../src/api/service/agent/port/agent-turn.port.js";
import {  type LlmChatResult  } from "../../../src/api/model/llm/index.js";
import type { McpEnabledTool } from "../../../src/api/model/mcp/mcp-tool-definition.js";
import type { McpServerDto } from "../../../src/api/model/mcp/mcp-server.dto.js";
import { modelRequest, type ModelRequestStub } from "../../agent/model-request-stub.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../../helpers/novel-master-fixture.js";
import {  SqliteModelRepository  } from "../../../src/internal/domain/repository/model/impl/sqlite-model.repository.js";
import { TdbcTemplate } from "../../../src/internal/infra/tdbc/logic/tdbc-template.js";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";
import type { PersistentStateService } from "../../../src/api/service/persistent-state/port/persistent-state.port.js";
import {  BUILTIN_PROVIDER_UUID_ANTHROPIC  } from "../../../src/internal/domain/model/provider/builtin-providers.js";
import type { Model } from "../../../src/api/model/provider/model.js";

novelMasterTestFixture();

import {  SessionManager  } from "../../../src/internal/domain/manager/session/session.manager.js";

/** createSubSession 仅管理器有（门面已删）：取登记表里的 sessionManager 行（零参托管，依赖行内自取）。 */
function sessionManagerFor(_ctx: ReturnType<typeof getNovelMasterTestContext>): SessionManager {
    return getInternalRow("sessionManager");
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
        blocks: [{ type: "text", text }],
        raw: {},
    };
}

/** 注册测试不触达调用通道的 stub 管理器（cachedTools 返回一条固定快照）。 */
function stubMcpManager(): AgentTurnDeps["mcp"] {
    // 现行缝：服务经 mcpManager 行只读 listEnabledTools()（装配期摊平的启用条目）。
    // registerMcpTools 只消费 entry.toolName / entry.server.id（前缀）与 server.sessionId
    // （调用链，本测试不触达），最小替身即可。
    const server = { id: "fs", sessionId: null } as unknown as McpServerDto;
    const enabled: McpEnabledTool = {
        server,
        toolName: "mcp__fs__query",
        name: "query",
        description: "查询",
    };
    return { listEnabledTools: async () => Result.ok([enabled]) };
}

/**
 * 按调用序回放的 mock modelRequests：记录每次 request 收到的模型侧工具名
 * （options.tools 的 name 列表），作为占位替换的断言缝。
 */
function scriptedModel(responses: readonly LlmChatResult[]): ModelRequestStub & { readonly toolNames: readonly (readonly string[])[] } {
    const toolNames: string[][] = [];
    let calls = 0;
    return {
        toolNames,
        request: (params: LlmChatRequest) => {
            const idx = calls;
            calls += 1;
            toolNames.push((params.tools ?? []).map((tool) => tool.name));
            const r = responses[idx];
            return modelRequest(() => {
                if (r == null) {
                    throw new Error(`scriptedModel: 第 ${idx} 次调用无预设响应（responses.length=${responses.length}）`);
                }
                return Result.ok(r);
            });
        },
    };
}

/** 装配一轮 run 的 runtime；`args.mcp` 传 stubMcpManager() 注入 MCP 切片，不注入 = T-P9 的「无 MCP 运行环境」。 */
/** 测试运行时：假件 + 真库上下文；turnService 把它们逐行登记成服务经 CoreContainer 取的行。 */
type AgentTurnRuntime = {
    readonly conn: TdbcConnection;
    readonly state: PersistentStateService;
    readonly messages: AgentTurnDeps["messages"];
    readonly messageCheckpoint: AgentTurnDeps["messageCheckpointManager"];
    readonly modelRequests: AgentTurnDeps["modelRequests"];
    readonly eventBus: AgentTurnDeps["eventBus"];
    readonly mcp?: AgentTurnDeps["mcp"];
    readonly sessions: AgentTurnDeps["sessions"];
};

async function makeRuntime(ctx: ReturnType<typeof getNovelMasterTestContext>, args: { readonly modelRequests: ModelRequestStub; readonly mcp?: AgentTurnDeps["mcp"] }): Promise<AgentTurnRuntime> {
    await seedModelRow(ctx);
    return {
        conn: ctx.conn,
        state: ctx.state,
        messages: ctx.messages as unknown as AgentTurnDeps["messages"],
        messageCheckpoint: ctx.messageCheckpoint as unknown as AgentTurnDeps["messageCheckpointManager"],
        modelRequests: args.modelRequests,
        ...(args.mcp != null ? { mcp: args.mcp } : {}),
        eventBus: realEventBus(),
        sessions: sessionManagerFor(ctx),
    };
}

/** 真库种子（§4.2 存储收回核心后取代旧 savedModelRepo 内存 mock）：按原 mock 行形状幂等插入（provider 走 bootstrap 种好的内置 anthropic 行）。 */
async function seedModelRow(ctx: ReturnType<typeof getNovelMasterTestContext>, projectModelEnabled = true): Promise<void> {
    const savedModels = new SqliteModelRepository(new TdbcTemplate(ctx.conn));
    const base: Omit<Model, "id" | "enabled"> = {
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
        const found = await savedModels.queryById({ id: String(row.id) });
        if (found.ok && found.value != null) {
            if (found.value.enabled !== row.enabled) unwrap(await savedModels.updateByParams({ id: String(row.id), enabled: row.enabled }));
            continue;
        }
        unwrap(await savedModels.insert(row));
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

/** 注册主 agent def（test-default-agent，model 必填；tools 策略按用例传）。幂等覆盖写：夹具已种同名 general 层文件，位置已占转整篇替换。 */
async function seedDefaultAgent(ctx: ReturnType<typeof getNovelMasterTestContext>, def: Omit<AgentDefinition, "name" | "prompts" | "model">): Promise<void> {
    const core = freshCore(ctx.conn);
    registerInternalRow("persistentStateService", ctx.state);
    const manager = core.get("agentManager");
    const agent = new Agent("test-default-agent", "global", null, 0, "", Result.ok({
        name: "测试默认 Agent",
        prompts: { persist: [], dynamic: [] },
        model: TEST_SAVED_MODEL_ID,
        ...def,
    } as AgentDefinition));
    const seeded = await manager.insert(agent);
    if (!seeded.ok && AppErrorOps.is(seeded.error, "AGENT_DUPLICATE_NAME")) {
        unwrap(await manager.updateByParams({ layer: "global", id: "test-default-agent" }, agent));
    } else {
        unwrap(seeded);
    }
}

/** 注册子代理 def 到 agentManager（mode=subagent，确保可被 task 工具调用）。 */
async function seedChildAgent(ctx: ReturnType<typeof getNovelMasterTestContext>, def: Omit<AgentDefinition, "name" | "prompts" | "model" | "mode"> = {}): Promise<void> {
    const core = freshCore(ctx.conn);
    registerInternalRow("persistentStateService", ctx.state);
    const manager = core.get("agentManager");
    const agent = new Agent("child-worker", "global", null, 0, "", Result.ok({ ...childAgentDef, ...def } as AgentDefinition));
    const seeded = await manager.insert(agent);
    if (!seeded.ok && AppErrorOps.is(seeded.error, "AGENT_DUPLICATE_NAME")) {
        unwrap(await manager.updateByParams({ layer: "global", id: "child-worker" }, agent));
    } else {
        unwrap(seeded);
    }
}

/** 跑一轮纯文本主 run（1 次模型请求），返回每次请求的模型侧工具名。 */
async function runSingleTurn(ctx: ReturnType<typeof getNovelMasterTestContext>, args: { readonly mcp?: AgentTurnDeps["mcp"]; readonly def?: Omit<AgentDefinition, "name" | "prompts" | "model"> }): Promise<readonly (readonly string[])[]> {
    await seedDefaultAgent(ctx, args.def ?? {});
    const modelRequests = scriptedModel([textDoneResponse("完成")]);
    const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
    const session = unwrap(await ctx.sessions.create(project.id, { title: "S-MCP-PLACEHOLDER" }));
    const runtime = await makeRuntime(ctx, { modelRequests, mcp: args.mcp });
    await ctx.state.setCurrentAgentId("test-default-agent");
    unwrap(await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_ID));
    const result = unwrap(await turnService(runtime).run( { projectId: project.id, sessionId: session.id }, "打个招呼", { stream: false, onStream: () => {} }));
    assert.equal(result.stopReason, "completed");
    return modelRequests.toolNames;
}

/**
 * 跑一轮「主 agent 发 task → 子 agent 完成 → 主 agent 收尾」的完整 turn，
 * 返回每次请求的模型侧工具名（[主, 子, 主] 三次）。
 */
async function runTaskTurn(ctx: ReturnType<typeof getNovelMasterTestContext>, args: { readonly mcp?: AgentTurnDeps["mcp"]; readonly parentDef?: Omit<AgentDefinition, "name" | "prompts" | "model">; readonly childDef?: Omit<AgentDefinition, "name" | "prompts" | "model" | "mode"> }): Promise<readonly (readonly string[])[]> {
    await seedDefaultAgent(ctx, args.parentDef ?? {});
    await seedChildAgent(ctx, args.childDef ?? {});
    const modelRequests = scriptedModel([taskToolUseResponse("tu-mcp"), textDoneResponse("子代理已完成"), textDoneResponse("主代理收到结果")]);
    const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
    const session = unwrap(await ctx.sessions.create(project.id, { title: "S-MCP-PLACEHOLDER-TASK" }));
    const runtime = await makeRuntime(ctx, { modelRequests, mcp: args.mcp });
    await ctx.state.setCurrentAgentId("test-default-agent");
    unwrap(await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_ID));
    const result = unwrap(await turnService(runtime).run( { projectId: project.id, sessionId: session.id }, "请派生子代理完成任务", { stream: false, onStream: () => {} }));
    assert.equal(result.stopReason, "completed");
    assert.equal(modelRequests.toolNames.length, 3, `应有 3 次 model 调用（主/子/主），实际=${modelRequests.toolNames.length}`);
    return modelRequests.toolNames;
}

/** di 测试改道（对象装配方案「测试」节·拍板⑪）：原 turnService(runtime) 的假件逐行登记进
 * 一代新登记表（freshCore 每调一次新建一代，register 只盖同名、不清别的行缓存），再取 agentTurn 行；
 * 服务实现经取值属性从 CoreContainer 取件，假件随行生效。可选件（preferences / mcp /
 * streamRegistry / skills）只在测试给了假件时登记——与「未注入」旧口径同形。 */
function turnService(runtime: AgentTurnRuntime) {
    const core = freshCore(runtime.conn);
    // freshCore 新建一代清空了 toolRegistry 行缓存，内置工具要补注册（runner 经
    // toolRegistry.resolveTools 取定义，空表 = 模型侧 0 工具）。
    BuiltinTools.ensure();
    registerInternalRow("persistentStateService", runtime.state);
    registerInternalRow("sessionRuntimeService", runtime.sessions as unknown as CoreSet["sessionRuntimeService"]);
    registerInternalRow("messageRuntimeService", runtime.messages as unknown as CoreSet["messageRuntimeService"]);
    registerInternalRow("messageCheckpointManager", runtime.messageCheckpoint as unknown as CoreSet["messageCheckpointManager"]);
    // 现行 runner 经 llmProtocolManager 行发请求（modelRequestService 行已随 model-request
    // 中间层退役）；scriptedModel 的 request 经 chat 缝转发。
    registerInternalRow("llmProtocolManager", {
        chat: (_kind: LlmProtocolKind, req: LlmChatRequest) => runtime.modelRequests.request(req),
    } as unknown as LlmProtocolManager);
    // 服务商假件（agent-runner.test 同款）：runner 的 fail-fast 密钥门要求服务商带密钥。
    const stubProvider = new LlmProvider("stub-provider", null, "openai", "https://stub.invalid/v1", "stub", {}, {}, false, 0, 0);
    registerInternalRow("providerManager", {
        queryById: async () => Result.ok(stubProvider),
        queryApiKeyByProvider: async () => Result.ok("stub-api-key"),
    } as unknown as ProviderManager);
    registerInternalRow("eventBus", runtime.eventBus);
    if (runtime.mcp != null) registerInternalRow("mcpManager", runtime.mcp as unknown as CoreSet["mcpManager"]);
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
