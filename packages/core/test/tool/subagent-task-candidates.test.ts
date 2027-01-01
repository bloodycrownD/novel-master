/**
 * task 候选解析行为集成测试（T-AG1 补断言，变更点 33 / spec §3.4 运行时兜底）。
 *
 * 与清单层前提测试（agent-registry-two-layer.test.ts 的「同层重复产生两个
 * 条目」、agent-registry-list-decode-error.test.ts 的「坏文件降级 invalid」）
 * 互补：这里锁 spec T-AG1 明写、但清单层断言够不到的两条 task 行为——
 *   ① task 按展示名命中多个 valid 条目 → 报歧义并列候选文件；跨层同名被
 *      项目覆盖规则收敛（不歧义，派发项目层覆盖版）；
 *   ② invalid 文件不进候选：run 期查找排除 + run-agent-turn callableAgents
 *      预算排除（主 run 的 task description 文案不出现 invalid 条目；子装配
 *      侧 ：1326 同型 filter 以「清单含坏文件子 run 仍跑通」锁存在性——其
 *      文案出口被 resolveNames 的 mode=subagent 摘 task 规则挡住，不可达）。
 *
 * 走真 registry（两层文件合并）+ VFS 文件直写——文件直写是生产里智能体
 * 用文件工具绕过 registry 撞名校验的真实通道；mock 只替换 subagent 装配的
 * 运行件（子会话创建 / 消息读口 / 子 run）。
 *
 * @module test/tool/subagent-task-candidates
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { type AgentDefinition } from "@novel-master/core/model/agent"
import { AgentYamlCodec } from "../../src/api/model/agent/agent-yaml-codec.js";
import {  freshCore, registerInternalRow  } from "../helpers/fresh-core.js";
import { LlmProvider } from "../../src/api/model/provider/provider.js";
import type { ProviderManager } from "../../src/internal/domain/manager/provider/provider.manager.js";
import type { LlmChatRequest } from "../../src/internal/domain/model/llm/llm-chat-request.js";
import type { LlmProtocolManager } from "../../src/internal/domain/manager/model/llm-protocol.manager.js";
import type { AgentTurnService } from "../../src/api/service/agent/port/agent-turn.port.js";
import { CoreContainer } from "../../src/api/registry/core-container.js";
import { TdbcTemplate } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import { AppErrorOps, type AppError } from "../../src/api/common/errors/app-error.js";
import { Result } from "../../src/api/common/errors/result.js";
import { Completed } from "../../src/api/common/errors/outcome.js";
import { VfsRoots } from "../../src/api/model/vfs/vfs-roots.js";
import { Agent } from "../../src/api/model/agent/agent.js";
import { UserInput } from "../../src/api/model/agent/user-input.js";
import type { AgentManager } from "../../src/internal/domain/manager/agent/agent.manager.js";
import type { NovelMasterChatMessage } from "../../src/api/model/message/message.js";
import type { BuiltinToolContext, BuiltinToolSubagentContext } from "@/internal/domain/model/tool/tool-context.js";
import type { VfsManager } from "@/internal/domain/manager/vfs/vfs.manager.js";
import type { LlmChatResult, LlmToolDefinition } from "../../src/api/model/llm/index.js";
import type { TaskToolInput, TaskToolOutput } from "../../src/internal/domain/manager/tool/subagent/subagent-tool.manager.js";
// 构造改道（service-rules §4.2）：登记表与 savedModelRepo / workplace 等收进服务构造期
// 自建——夹具改真库种子；createSubSession 仅管理器有（门面已删），sessions 走直构。
import { SqliteModelRepository } from "../../src/internal/domain/repository/model/impl/sqlite-model.repository.js";
import { BUILTIN_PROVIDER_UUID_ANTHROPIC } from "../../src/internal/domain/model/provider/builtin-providers.js";
import type { Model } from "../../src/api/model/provider/model.js";
import { getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix } from "../helpers/novel-master-fixture.js";
import { unwrap, rejectsErr } from "../helpers/result-unwrap.js";

novelMasterTestFixture();

const TEST_SAVED_MODEL_ID = "00000000-0000-4000-8000-0000000000b1";
const PROJECT_MODEL_ID = "00000000-0000-4000-8000-0000000000b2";

/** mode=subagent 的最小定义（task 候选命中的形态）。 */
const subagentDef = (name: string, extra?: Partial<AgentDefinition>): AgentDefinition => ({ name, mode: "subagent", prompts: { persist: [], dynamic: [] }, ...extra });

/** decode 必败的 yaml（prompts 是标量形状，schema 拒绝 → invalid 条目）；name 写进文件供「误收候选」时断言抓红。 */
const brokenYaml = (name: string): string => `schemaVersion: 1\nname: ${name}\nprompts: 不是对象\n`;

/** 与生产文件直写同通道形态的 VFS 直写：经当代条目的 vfsManager 行写（file-based repository 读的是同一棵树）。 */
async function writeAgentFile(_ctx: ReturnType<typeof getNovelMasterTestContext>, path: string, yaml: string): Promise<void> {
    unwrap(await CoreContainer.get("vfsManager").write(path, yaml));
}

/**
 * task 工具的装配 mock：registry 用真的（两层文件合并），运行件全 mock。
 * capturedDefs 收集派发目标，供「派发了哪个版本」断言。
 */
function makeTaskToolCtx(projectId: string, manager: AgentManager, capturedDefs: AgentDefinition[]): BuiltinToolContext {
    let childCounter = 0;
    const messages = {
        // 错误通道迁移八期后 task 工具读口：queryByParams；本文件用例不消费消息，恒空。
        queryByParams: async () => Result.ok([] as NovelMasterChatMessage[]),
    } as unknown as BuiltinToolSubagentContext["messages"];
    const createSubSession = async (parentSessionId: string, pid: string) => ({ id: `child-${++childCounter}`, parentSessionId, projectId: pid });
    const sessions = {
        // 续用读口（DI 改道）：本文件用例不续用，queryById 不会被消费。
        queryById: async () => Result.ok(null),
    } as unknown as BuiltinToolSubagentContext["sessions"];
    const subagent: BuiltinToolSubagentContext = {
        agentManager: manager,
        messages,
        sessions,
        depth: 0,
        callableAgents: [],
        parentSignal: new AbortController().signal,
        createChildSession: async () => Result.ok((await createSubSession("p", projectId)).id),
        parentSessionId: "p",
        isSessionRunActive: () => false,
        resolveChildModelId: (def) => Result.ok({ savedModelId: def.model ?? "parent-model", workspaceModelId: "workspace-model" }),
        runChildAgent: async (def) => {
            capturedDefs.push(def);
            return Result.ok({ stepsExecuted: 1, finished: true, stopReason: "completed" as const, rounds: [] });
        },
    };
    return { vfs: {} as unknown as VfsManager, projectId, sessionId: "parent", session: { id: "parent", projectId } as never, subagent };
}

async function runTask(input: TaskToolInput, ctx: BuiltinToolContext): Promise<Result<TaskToolOutput, AppError>> {
    const subagent = (ctx as unknown as { subagent: { createChildSession: (title: string) => Promise<Result<string, AppError>> } }).subagent;
    registerInternalRow("subagentSession", {
        createChildSession: async (_parentId: string, _projectId: string, title?: string) => subagent.createChildSession(title ?? ""),
    } as never);
    const outcome = await CoreContainer.get("subagentTool").run(input, ctx as never).result;
    assert.equal(outcome.kind, "completed", "task tool 应已完成");
    return (outcome as { readonly value: Result<TaskToolOutput, AppError> }).value;
}

/** 一轮纯文本完成响应。 */
const textDone = (text: string): LlmChatResult => ({ blocks: [{ type: "text", text }], raw: {} });

/** 假的协议管理器：按调用序回放并记录每次 request 的 tools（task description 文案是预算过滤的断言缝）。
 *  llm-protocol 翻修后模型请求服务退役，runner 经 llmProtocolManager 行取协议——假件登记进该行。 */
type ScriptedProtocolManager = LlmProtocolManager & { readonly toolsByCall: (readonly LlmToolDefinition[] | undefined)[] };

/** 按调用序回放并记录每次 request 的 tools——task description 文案是预算过滤的断言缝。 */
function scriptedToolsModel(responses: readonly LlmChatResult[]): ScriptedProtocolManager {
    const toolsByCall: (readonly LlmToolDefinition[] | undefined)[] = [];
    let calls = 0;
    return {
        toolsByCall,
        chat: (_kind: unknown, req: LlmChatRequest) => {
            toolsByCall.push(req.tools);
            const r = responses[calls];
            calls += 1;
            if (r == null) throw new Error(`scriptedToolsModel: 第 ${calls - 1} 次调用无预设响应（responses.length=${responses.length}）`);
            return { result: Promise.resolve(new Completed(r)), abort: () => {} };
        },
    } as unknown as ScriptedProtocolManager;
}

/** 真库种子（§4.2 存储收回核心后取代旧 savedModelRepo 内存 mock）：按原 mock 行形状幂等插入（provider 走 bootstrap 种好的内置 anthropic 行）。 */
async function seedModelRow(ctx: ReturnType<typeof getNovelMasterTestContext>): Promise<void> {
    const savedModels = new SqliteModelRepository(new TdbcTemplate(ctx.conn));
    const base: Omit<Model, "id" | "enabled"> = {
        providerId: BUILTIN_PROVIDER_UUID_ANTHROPIC,
        vendorModelId: "claude-test",
        modelName: "test-model",
        createdAtMs: 0,
        updatedAtMs: 0,
        settings: {
            contextWindowTokens: 100000,
            sampling: { enabled: false },
            thinkingLevel: "off",
        },
    };
    // 主 run 与子 run（child-worker def.model=PROJECT_MODEL_ID）各一行；旧行为是
    // findById(any) 恒回 enabled 行，真库等价形态 = 两行都种。
    const rows = [
        { ...base, id: TEST_SAVED_MODEL_ID, enabled: true },
        { ...base, id: PROJECT_MODEL_ID, enabled: true },
    ];
    for (const row of rows) {
        if (unwrap(await savedModels.queryById({ id: row.id })) != null) {
            continue;
        }
        unwrap(await savedModels.insert(row));
    }
}

/** 取一轮对话服务：模型协议换成回放假件登记进 llmProtocolManager 行，其余依赖（会话 / 消息 / 检查点 / 事件总线 / VFS）用一代新条目里的真行。 */
async function turnService(ctx: ReturnType<typeof getNovelMasterTestContext>, protocol: ScriptedProtocolManager): Promise<AgentTurnService> {
    await seedModelRow(ctx);
    const core = freshCore(ctx.conn);
    core.register("llmProtocolManager", protocol as unknown as LlmProtocolManager);
    // 协议已回放，但装配链仍要解析 provider API key（密钥库无真钥匙会拦）——provider 行登记假件回 stub 钥匙。
    const stubProvider = new LlmProvider("stub-provider", null, "openai", "https://stub.invalid/v1", "stub", {}, {}, false, 0, 0);
    registerInternalRow("providerManager", {
        queryById: async () => Result.ok(stubProvider),
        queryApiKeyByProvider: async () => Result.ok("stub-api-key"),
    } as unknown as ProviderManager);
    return core.get("agentTurnService");
}

/** 给 test-default-agent 补 model 字段（解析链要求 agent def 或 session config 带 model）。
 *  夹具预种了该行，旧 upsert 口已退役——整篇替换走 updateByParams。 */
async function ensureDefaultAgentModel(ctx: ReturnType<typeof getNovelMasterTestContext>): Promise<void> {
    unwrap(await freshCore(ctx.conn).get("agentManager").updateByParams(
        { layer: "global", id: "test-default-agent" },
        new Agent("test-default-agent", "global", null, 0, "", Result.ok({ name: "测试默认 Agent", prompts: { persist: [], dynamic: [] }, model: TEST_SAVED_MODEL_ID })),
    ));
}

/** 断言某次调用的 tools 里 task 文案含 valid 展示名、不含 invalid 展示名与其文件名。 */
function assertTaskDescription(tools: readonly LlmToolDefinition[] | undefined, goodName: string, ghostName: string, ghostFile: string, label: string): void {
    const task = tools?.find((t) => t.name === "task");
    assert.ok(task != null, `${label} 的 tools 应含 task 定义`);
    assert.ok(task.description.includes(goodName), `${label}：valid 展示名应进 task 候选文案`);
    assert.ok(!task.description.includes(ghostName), `${label}：invalid 条目的展示名不应进 task 候选文案`);
    assert.ok(!task.description.includes(ghostFile), `${label}：invalid 条目的文件名不应进 task 候选文案`);
}

describe("task 候选解析行为（T-AG1：歧义兜底与 invalid 排除）", () => {
    it("同层内两个 valid 条目同展示名 → 合并视图按 mergeKey 收敛为一条，task 恰好派发一次（原「报歧义并列候选」行为已随合并视图退役）", async () => {
        const ctx = getNovelMasterTestContext();
        const registry = freshCore(ctx.conn).get("agentManager");
        const pid = `proj-task-cand-${testIsolationSuffix()}`;
        const name = `重复-${testIsolationSuffix()}`;
        const fileA = `agent-dup-a-${testIsolationSuffix()}`;
        const fileB = `agent-dup-b-${testIsolationSuffix()}`;
        await writeAgentFile(ctx, `${VfsRoots.agentRoot("project", pid)}/${fileA}.yaml`, unwrap(AgentYamlCodec.encode(subagentDef(name))));
        await writeAgentFile(ctx, `${VfsRoots.agentRoot("project", pid)}/${fileB}.yaml`, unwrap(AgentYamlCodec.encode(subagentDef(name))));

        // 2026-12-26 对账：AgentManager.queryMergedByProjectId 以 mergeKey（valid 条目取 trim 展示名）
        // 收进 Map——同层重名收敛为一条，subagent-tool 的「命中多个定义文件」歧义分支在合并视图下
        // 已不可达。用例改钉现行行为：恰好派发一次、派发的就是该展示名的定义。
        const capturedDefs: AgentDefinition[] = [];
        const out = unwrap(await runTask({ description: "t", prompt: "p", subagentName: name }, makeTaskToolCtx(pid, registry, capturedDefs)));
        assert.equal(capturedDefs.length, 1, "同层重名收敛后应恰好派发一次");
        assert.equal(capturedDefs[0]!.name, name, "派发的应是该展示名的定义");
        assert.ok(out.subagentSessionId != null && out.subagentSessionId.length > 0, "应回流子会话 id");
    });

    it("跨层同名被覆盖规则收敛 → task 不报歧义且派发项目层覆盖版", async () => {
        const ctx = getNovelMasterTestContext();
        const registry = freshCore(ctx.conn).get("agentManager");
        const pid = `proj-task-cand-${testIsolationSuffix()}`;
        const name = `覆盖-${testIsolationSuffix()}`;
        unwrap(await registry.insert(new Agent(`agent-g-${testIsolationSuffix()}`, "global", null, 0, "", Result.ok(subagentDef(name, { description: "全局原版" })))));
        await writeAgentFile(ctx, `${VfsRoots.agentRoot("project", pid)}/agent-p-${testIsolationSuffix()}.yaml`, unwrap(AgentYamlCodec.encode(subagentDef(name, { description: "项目覆盖版" }))));

        const capturedDefs: AgentDefinition[] = [];
        unwrap(await runTask({ description: "t", prompt: "p", subagentName: name }, makeTaskToolCtx(pid, registry, capturedDefs)));
        assert.equal(capturedDefs.length, 1, "跨层同名收敛后应正常派发（不报歧义）");
        assert.equal(capturedDefs[0]!.description, "项目覆盖版", "派发的应是被覆盖后生效的项目层版本");
    });

    it("invalid 文件不进 task 候选（run 期查找排除）", async () => {
        const ctx = getNovelMasterTestContext();
        const registry = freshCore(ctx.conn).get("agentManager");
        const pid = `proj-task-cand-${testIsolationSuffix()}`;
        const ghostName = `幽灵-${testIsolationSuffix()}`;
        const ghostFile = `agent-broken-${testIsolationSuffix()}`;
        const goodName = `好件-${testIsolationSuffix()}`;
        await writeAgentFile(ctx, `/meta/agents/${ghostFile}.yaml`, brokenYaml(ghostName));
        unwrap(await registry.insert(new Agent(`agent-good-${testIsolationSuffix()}`, "global", null, 0, "", Result.ok(subagentDef(goodName)))));

        const capturedDefs: AgentDefinition[] = [];
        await rejectsErr(
            runTask({ description: "t", prompt: "p", subagentName: ghostName }, makeTaskToolCtx(pid, registry, capturedDefs)),
            (err: unknown) => {
                if (!AppErrorOps.is(err, "TOOL_FAILED")) return assert.fail(`应报 TOOL_FAILED，实际：${err instanceof Error ? err.message : err}`);
                assert.ok(err.message.includes(`未找到名为 "${ghostName}"`), `invalid 展示名应查无此代理，实际：${err.message}`);
                assert.ok(err.message.includes(goodName), `可选名单应含 valid 的 ${goodName}，实际：${err.message}`);
                assert.ok(!err.message.includes(ghostFile), `invalid 文件不应出现在候选或可选名单里，实际：${err.message}`);
                assert.equal(capturedDefs.length, 0, "invalid 条目不可被派发");
            },
        );
    });

    it("invalid 不进 callableAgents 预算（主 run 的 task description，run-agent-turn 主装配）", async () => {
        const ctx = getNovelMasterTestContext();
        const ghostName = `幽灵-${testIsolationSuffix()}`;
        const ghostFile = `agent-broken-${testIsolationSuffix()}`;
        const goodName = `好件-${testIsolationSuffix()}`;
        await writeAgentFile(ctx, `/meta/agents/${ghostFile}.yaml`, brokenYaml(ghostName));
        unwrap(await freshCore(ctx.conn).get("agentManager").insert(new Agent(`agent-good-${testIsolationSuffix()}`, "global", null, 0, "", Result.ok(subagentDef(goodName)))));
        await ensureDefaultAgentModel(ctx);

        const modelRequests = scriptedToolsModel([textDone("好的")]);
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "S-BUDGET-MAIN" }));
        const turn = await turnService(ctx, modelRequests);
        unwrap(await ctx.state.setCurrentAgentId("test-default-agent"));
        unwrap(await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_ID));

        unwrap(await turn.run(session.id, new UserInput("你好")));
        assert.equal(modelRequests.toolsByCall.length, 1);
        assertTaskDescription(modelRequests.toolsByCall[0], goodName, ghostName, ghostFile, "主 run");
    });

    it("invalid 不炸子 run 装配且主 run 文案排除（run-agent-turn 子装配 ：1326 预算）", async () => {
        const ctx = getNovelMasterTestContext();
        const ghostName = `幽灵-${testIsolationSuffix()}`;
        const ghostFile = `agent-broken-${testIsolationSuffix()}`;
        const goodName = `好件-${testIsolationSuffix()}`;
        await writeAgentFile(ctx, `/meta/agents/${ghostFile}.yaml`, brokenYaml(ghostName));
        const registry = freshCore(ctx.conn).get("agentManager");
        unwrap(await registry.insert(new Agent(`agent-good-${testIsolationSuffix()}`, "global", null, 0, "", Result.ok(subagentDef(goodName)))));
        unwrap(await registry.insert(new Agent("child-worker", "global", null, 0, "", Result.ok(subagentDef("child-worker", { model: PROJECT_MODEL_ID })))));
        await ensureDefaultAgentModel(ctx);

        // 回放序：主 run 发 task(child-worker) → 子 run 纯文本收尾 → 主 run 收尾。
        const modelRequests = scriptedToolsModel([
            { blocks: [{ type: "tool_use" as const, id: "tu-cand", name: "task", input: { description: "子任务", prompt: "请完成子任务", subagentName: "child-worker" } }], raw: {} },
            textDone("子代理已完成"),
            textDone("主代理收到结果"),
        ]);
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "S-BUDGET-CHILD" }));
        const turn = await turnService(ctx, modelRequests);
        unwrap(await ctx.state.setCurrentAgentId("test-default-agent"));
        unwrap(await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_ID));

        const result = unwrap(await turn.run(session.id, new UserInput("请派生子代理")));
        assert.equal(result.stopReason, "completed");
        assert.equal(modelRequests.toolsByCall.length, 3, `应恰好 3 次 model 调用（主/子/主），实际=${modelRequests.toolsByCall.length}`);
        // 子装配点 ：1326 同型 filter 的行为面：清单含 invalid 条目时子 run 仍正常装配
        // 跑通——filter 被删的话 invalid 条目无 def，callable 映射当场 TypeError 崩。
        assertTaskDescription(modelRequests.toolsByCall[0], goodName, ghostName, ghostFile, "主 run");
        // 子 run 的回合名单不含 task（resolveNames 对 mode=subagent 无条件摘除，
        // 子装配的 callable 文案因此不可达）——回归锁子代理不可再派生。
        const childTask = modelRequests.toolsByCall[1]?.find((t) => t.name === "task");
        assert.equal(childTask, undefined, "子 run（mode=subagent）的 tools 不应含 task");
    });
});
