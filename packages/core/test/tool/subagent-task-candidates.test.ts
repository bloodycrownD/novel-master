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
 *      文案出口被 resolveRegistry 的 mode=subagent 摘 task 规则挡住，不可达）。
 *
 * 走真 registry（两层文件合并）+ VFS 文件直写——文件直写是生产里智能体
 * 用文件工具绕过 registry 撞名校验的真实通道；mock 只替换 subagent 装配的
 * 运行件（子会话创建 / 消息读口 / 子 run）。
 *
 * @module test/tool/subagent-task-candidates
 */

import { VfsManager } from "../../src/internal/domain/manager/vfs/vfs.manager.js";
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { type AgentDefinition } from "@novel-master/core/model/agent"
import { AgentYamlCodec } from "../../src/internal/domain/component/agent/agent-yaml-codec.js";
import {  freshCore  } from "../helpers/fresh-core.js";
import type { CoreSet } from "@/api/registry/core-set.port.js";
import type { AgentTurnDeps } from "../../src/api/service/agent/port/agent-turn.port.js";
import { RevisionAwareVfsService } from "../../src/internal/domain/manager/vfs/revision-aware.manager.js";
import { DefaultVfsService } from "../../src/api/service/vfs/impl/vfs.service.js";
import { AppErrorOps, type AppError } from "../../src/api/common/errors/app-error.js";
import { Result } from "../../src/api/common/errors/either.js";
import { projectAgentsDir } from "../../src/internal/domain/repo/agent/impl/file-based-agent-definition.repository.js";
import type { ChatMessageData } from "../../src/api/model/chat/message.js";
import { subagentTool } from "../../src/internal/domain/manager/tool/subagent-tool.manager.js";
import type { BuiltinToolContext, BuiltinToolSubagentContext } from "../../src/internal/domain/manager/tool/builtin-tool-context.manager.js";
import type { VfsService } from "../../src/internal/domain/model/vfs/vfs-service.js";
import type { LlmChatResult, LlmToolDefinition } from "../../src/internal/domain/model/llm/llm-protocol-types.js";
import { SqliteVfsEntryRepository } from "../../src/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import type { AgentRegistryService } from "../../src/api/service/agent/port/agent-registry.port.js";
import type { MessageService } from "../../src/api/service/chat/port/message.port.js";
import type { SessionService } from "../../src/api/service/chat/port/session.port.js";
import type { DefaultModelRequestService, ModelRequestOptions } from "../../src/internal/domain/manager/provider/model-request.manager.js";
// 构造改道（service-rules §4.2）：登记表与 savedModelRepo / workplace 等收进服务构造期
// 自建——夹具改真库种子；createSubSession 仅管理器有（门面已删），sessions 走直构。
import { SqliteSavedModelRepository } from "../../src/internal/domain/repo/provider/impl/sqlite-saved-model.repository.js";
import { BUILTIN_PROVIDER_UUID_ANTHROPIC } from "../../src/internal/domain/model/provider/builtin-providers.js";
import type { SavedModel } from "../../src/api/model/provider/saved-model.js";
import { DefaultSessionManager } from "../../src/internal/domain/manager/chat/session.manager.js";
import { SqliteProjectRepository } from "../../src/internal/domain/repo/chat/impl/sqlite-project.repository.js";
import { SqliteSessionRepository } from "../../src/internal/domain/repo/chat/impl/sqlite-session.repository.js";
import { SqliteMessageRepository } from "../../src/internal/domain/repo/chat/impl/sqlite-message.repository.js";
import { getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix } from "../helpers/novel-master-fixture.js";
import { unwrap, rejectsErr } from "../helpers/result-unwrap.js";

novelMasterTestFixture();

const TEST_SAVED_MODEL_ID = "00000000-0000-4000-8000-0000000000b1";
const PROJECT_MODEL_ID = "00000000-0000-4000-8000-0000000000b2";

/** mode=subagent 的最小定义（task 候选命中的形态）。 */
const subagentDef = (name: string, extra?: Partial<AgentDefinition>): AgentDefinition => ({ name, mode: "subagent", prompts: { persist: [], dynamic: [] }, ...extra });

/** decode 必败的 yaml（prompts 是标量形状，schema 拒绝 → invalid 条目）；name 写进文件供「误收候选」时断言抓红。 */
const brokenYaml = (name: string): string => `schemaVersion: 1\nname: ${name}\nprompts: 不是对象\n`;

/** 与生产文件直写同通道形态的 VFS 直写（file-based repository 同一套 RevisionAware 包装）。 */
async function writeAgentFile(ctx: ReturnType<typeof getNovelMasterTestContext>, path: string, yaml: string): Promise<void> {
    const vfs = new RevisionAwareVfsService(new DefaultVfsService(new VfsManager(new SqliteVfsEntryRepository(ctx.conn))));
    unwrap(await vfs.write(path, yaml));
}

/**
 * task 工具的装配 mock：registry 用真的（两层文件合并），运行件全 mock。
 * capturedDefs 收集派发目标，供「派发了哪个版本」断言。
 */
function makeTaskToolCtx(projectId: string, registry: AgentRegistryService, capturedDefs: AgentDefinition[]): BuiltinToolContext {
    let childCounter = 0;
    const emptyRead = async () => ({ kind: "completed" as const, value: [] as ChatMessageData[] });
    const messages = {
        listBySession: async () => emptyRead(),
        listBySessionTailOfRole: async () => emptyRead(),
    } as unknown as MessageService;
    const sessions = {
        createSubSession: async (parentSessionId: string, pid: string) => ({ id: `child-${++childCounter}`, parentSessionId, projectId: pid }),
    } as unknown as SessionService;
    const subagent: BuiltinToolSubagentContext = {
        agentRegistry: registry,
        messages,
        sessions,
        depth: 0,
        callableAgents: [],
        parentSignal: new AbortController().signal,
        createChildSession: async (title: string) => Result.ok((await sessions.createSubSession("p", projectId, title)).id),
        parentSessionId: "p",
        isSessionRunActive: () => false,
        resolveChildModelId: (def) => Result.ok({ savedModelId: def.model ?? "parent-saved-model", workspaceModelId: "workspace-model" }),
        runChildAgent: async (def) => {
            capturedDefs.push(def);
            return Result.ok({ stepsExecuted: 1, finished: true, stopReason: "completed" as const, rounds: [] });
        },
    };
    return { vfs: {} as unknown as VfsService, projectId, sessionId: "parent", subagent };
}

/** 一轮纯文本完成响应。 */
const textDone = (text: string): LlmChatResult => ({ assistantText: text, blocks: [{ type: "text", text }], raw: {} });

/** 端口已降级为 manager 类（private deps 名义类型）：mock 结构补齐 request 签名后桥接一次。 */
type ScriptedModelRequestService = DefaultModelRequestService & { readonly toolsByCall: (readonly LlmToolDefinition[] | undefined)[] };

/** 按调用序回放并记录每次 request 的 tools——task description 文案是预算过滤的断言缝。 */
function scriptedToolsModel(responses: readonly LlmChatResult[]): ScriptedModelRequestService {
    const toolsByCall: (readonly LlmToolDefinition[] | undefined)[] = [];
    let calls = 0;
    return {
        toolsByCall,
        request: async (_savedModelId: string, _userContent: string, options?: ModelRequestOptions): Promise<Result<LlmChatResult, AppError>> => {
            toolsByCall.push(options?.tools);
            const r = responses[calls];
            calls += 1;
            if (r == null) throw new Error(`scriptedToolsModel: 第 ${calls - 1} 次调用无预设响应（responses.length=${responses.length}）`);
            return Result.ok(r);
        },
    } as unknown as ScriptedModelRequestService;
}

/** createSubSession 仅管理器有（门面已删）：直构 manager/chat 会话管理器（与 test/service/agent 同款）。 */
function sessionManagerFor(ctx: ReturnType<typeof getNovelMasterTestContext>): DefaultSessionManager {
    return new DefaultSessionManager({
        conn: ctx.conn,
        projects: new SqliteProjectRepository(ctx.conn),
        sessions: new SqliteSessionRepository(ctx.conn),
        messages: new SqliteMessageRepository(ctx.conn),
        vfs: new SqliteVfsEntryRepository(ctx.conn),
        state: ctx.state,
        agentRegistry: ctx.agentRegistry,
    });
}

/** 真库种子（§4.2 存储收回核心后取代旧 savedModelRepo 内存 mock）：按原 mock 行形状幂等插入（provider 走 bootstrap 种好的内置 anthropic 行）。 */
async function seedSavedModelRow(ctx: ReturnType<typeof getNovelMasterTestContext>): Promise<void> {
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
    // 主 run 与子 run（child-worker def.model=PROJECT_MODEL_ID）各一行；旧行为是
    // findById(any) 恒回 enabled 行，真库等价形态 = 两行都种。
    const rows = [
        { ...base, id: TEST_SAVED_MODEL_ID, enabled: true },
        { ...base, id: PROJECT_MODEL_ID, enabled: true },
    ];
    for (const row of rows) {
        const found = await savedModels.findById(row.id);
        if (found.ok && found.value != null) continue;
        await savedModels.insert(row);
    }
}

/** fixture 的可变形态：用例内对 eventBus 等字段二次赋值替换（AgentTurnDeps 成员全 readonly）。 */
type MutableAgentTurnDeps = { -readonly [K in keyof AgentTurnDeps]: AgentTurnDeps[K] };

async function makeRuntime(ctx: ReturnType<typeof getNovelMasterTestContext>, modelRequests: DefaultModelRequestService): Promise<MutableAgentTurnDeps> {
    await seedSavedModelRow(ctx);
    return {
        // §4.2 AgentTurnDeps 重塑：conn 进装配参数，登记表 / 仓储 / workplace 服务
        // 构造期自建，夹具不再喂；eventBus 用真实现（子会话创建链路会 publish）。
        conn: ctx.conn,
        state: ctx.state,
        sessions: sessionManagerFor(ctx),
        messages: ctx.messages as unknown as AgentTurnDeps["messages"],
        messageCheckpoint: ctx.messageCheckpoint,
        modelRequests,
        eventBus: realEventBus(),
        compactionConditionEvaluator: undefined as unknown as AgentTurnDeps["compactionConditionEvaluator"],
        preferences: ctx.preferences,
        vfs: () => ctx.sessionVfs("", ""),
    };
}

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

/** 给 test-default-agent 补 model 字段（解析链要求 agent def 或 session config 带 model）。 */
async function ensureDefaultAgentModel(ctx: ReturnType<typeof getNovelMasterTestContext>): Promise<void> {
    const core = freshCore(ctx.conn);
    core.register("state", ctx.state);
    unwrap(await core.get("agentRegistry").upsert("test-default-agent", { name: "测试默认 Agent", prompts: { persist: [], dynamic: [] }, model: TEST_SAVED_MODEL_ID }));
}

/** 断言某次调用的 tools 里 task 文案含 valid 展示名、不含 invalid 展示名与其文件名。 */
function assertTaskDescription(tools: readonly LlmToolDefinition[] | undefined, goodName: string, ghostName: string, ghostFile: string, label: string): void {
    const task = tools?.find((t) => t.name === "task");
    assert.ok(task != null, `${label} 的 tools 应含 task 定义`);
    assert.ok(task.description.includes(goodName), `${label}：valid 展示名应进 task 候选文案`);
    assert.ok(!task.description.includes(ghostName), `${label}：invalid 条目的展示名不应进 task 候选文案`);
    assert.ok(!task.description.includes(ghostFile), `${label}：invalid 条目的文件名不应进 task 候选文案`);
}

/** di 测试改道（对象装配方案「测试」节·拍板⑪）：原 createTurnService(runtime) 的假件逐行登记进
 * 一代新登记表（freshCore 每调一次新建一代，register 只盖同名、不清别的行缓存），再取 agentTurn 行；
 * 服务实现经取值属性从 CoreInternal 取件，假件随行生效。可选件只在测试给了假件时登记——与「未注入」旧口径同形。 */
function turnService(runtime: AgentTurnDeps) {
    const core = freshCore(runtime.conn);
    core.register("state", runtime.state as unknown as CoreSet["state"]);
    core.register("sessions", runtime.sessions as unknown as CoreSet["sessions"]);
    core.register("messages", runtime.messages as unknown as CoreSet["messages"]);
    core.register("messageCheckpoint", runtime.messageCheckpoint as unknown as CoreSet["messageCheckpoint"]);
    core.register("modelRequests", runtime.modelRequests as unknown as CoreSet["modelRequests"]);
    core.register("eventBus", runtime.eventBus as unknown as CoreSet["eventBus"]);
    if (runtime.preferences != null) core.register("preferences", runtime.preferences as unknown as CoreSet["preferences"]);
    if (runtime.compactionConditionEvaluator != null) core.register("compactionConditions", runtime.compactionConditionEvaluator as unknown as CoreSet["compactionConditions"]);
    if (runtime.mcp != null) core.register("mcp", runtime.mcp as unknown as CoreSet["mcp"]);
    if (runtime.streamRegistry != null) core.register("agentTurnExtras", { streamRegistry: runtime.streamRegistry } as unknown as CoreSet["agentTurnExtras"]);
    if (runtime.skills != null) core.register("skills", runtime.skills() as unknown as CoreSet["skills"]);
    core.register("vfs", runtime.vfs as unknown as CoreSet["vfs"]);
    return core.get("agentTurn");
}

describe("task 候选解析行为（T-AG1：歧义兜底与 invalid 排除）", () => {
    it("同层内两个 valid 条目同展示名 → task 报歧义并列候选文件（不静默取第一个）", async () => {
        const ctx = getNovelMasterTestContext();
        const registry = freshCore(ctx.conn).get("agentRegistry");
        const pid = `proj-task-cand-${testIsolationSuffix()}`;
        const name = `重复-${testIsolationSuffix()}`;
        const fileA = `agent-dup-a-${testIsolationSuffix()}`;
        const fileB = `agent-dup-b-${testIsolationSuffix()}`;
        await writeAgentFile(ctx, `${projectAgentsDir(pid)}/${fileA}.yaml`, unwrap(AgentYamlCodec.encode(subagentDef(name))));
        await writeAgentFile(ctx, `${projectAgentsDir(pid)}/${fileB}.yaml`, unwrap(AgentYamlCodec.encode(subagentDef(name))));

        const capturedDefs: AgentDefinition[] = [];
        await rejectsErr(
            subagentTool.run({ description: "t", prompt: "p", subagentName: name }, makeTaskToolCtx(pid, registry, capturedDefs)),
            (err: unknown) => {
                if (!AppErrorOps.is(err, "TOOL_FAILED")) return assert.fail(`应报 TOOL_FAILED，实际：${err instanceof Error ? err.message : err}`);
                assert.ok(err.message.includes("命中多个定义文件"), `应报歧义文案，实际：${err.message}`);
                assert.ok(err.message.includes(fileA), `候选应含 ${fileA}，实际：${err.message}`);
                assert.ok(err.message.includes(fileB), `候选应含 ${fileB}，实际：${err.message}`);
                assert.equal(capturedDefs.length, 0, "歧义时不应派发任何子代理");
            },
        );
    });

    it("跨层同名被覆盖规则收敛 → task 不报歧义且派发项目层覆盖版", async () => {
        const ctx = getNovelMasterTestContext();
        const registry = freshCore(ctx.conn).get("agentRegistry");
        const pid = `proj-task-cand-${testIsolationSuffix()}`;
        const name = `覆盖-${testIsolationSuffix()}`;
        unwrap(await registry.upsert(`agent-g-${testIsolationSuffix()}`, subagentDef(name, { description: "全局原版" })));
        await writeAgentFile(ctx, `${projectAgentsDir(pid)}/agent-p-${testIsolationSuffix()}.yaml`, unwrap(AgentYamlCodec.encode(subagentDef(name, { description: "项目覆盖版" }))));

        const capturedDefs: AgentDefinition[] = [];
        unwrap(await subagentTool.run({ description: "t", prompt: "p", subagentName: name }, makeTaskToolCtx(pid, registry, capturedDefs)));
        assert.equal(capturedDefs.length, 1, "跨层同名收敛后应正常派发（不报歧义）");
        assert.equal(capturedDefs[0]!.description, "项目覆盖版", "派发的应是被覆盖后生效的项目层版本");
    });

    it("invalid 文件不进 task 候选（run 期查找排除）", async () => {
        const ctx = getNovelMasterTestContext();
        const registry = freshCore(ctx.conn).get("agentRegistry");
        const pid = `proj-task-cand-${testIsolationSuffix()}`;
        const ghostName = `幽灵-${testIsolationSuffix()}`;
        const ghostFile = `agent-broken-${testIsolationSuffix()}`;
        const goodName = `好件-${testIsolationSuffix()}`;
        await writeAgentFile(ctx, `/meta/agents/${ghostFile}.yaml`, brokenYaml(ghostName));
        unwrap(await registry.upsert(`agent-good-${testIsolationSuffix()}`, subagentDef(goodName)));

        const capturedDefs: AgentDefinition[] = [];
        await rejectsErr(
            subagentTool.run({ description: "t", prompt: "p", subagentName: ghostName }, makeTaskToolCtx(pid, registry, capturedDefs)),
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
        unwrap(await freshCore(ctx.conn).get("agentRegistry").upsert(`agent-good-${testIsolationSuffix()}`, subagentDef(goodName)));
        await ensureDefaultAgentModel(ctx);

        const modelRequests = scriptedToolsModel([textDone("好的")]);
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, "S-BUDGET-MAIN"));
        const runtime = await makeRuntime(ctx, modelRequests);
        runtime.eventBus = realEventBus();
        await ctx.state.setCurrentAgentId("test-default-agent");
        await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_ID);

        unwrap(await turnService(runtime).run( { projectId: project.id, sessionId: session.id }, "你好", { stream: false, onStream: () => {} }));
        assert.equal(modelRequests.toolsByCall.length, 1);
        assertTaskDescription(modelRequests.toolsByCall[0], goodName, ghostName, ghostFile, "主 run");
    });

    it("invalid 不炸子 run 装配且主 run 文案排除（run-agent-turn 子装配 ：1326 预算）", async () => {
        const ctx = getNovelMasterTestContext();
        const ghostName = `幽灵-${testIsolationSuffix()}`;
        const ghostFile = `agent-broken-${testIsolationSuffix()}`;
        const goodName = `好件-${testIsolationSuffix()}`;
        await writeAgentFile(ctx, `/meta/agents/${ghostFile}.yaml`, brokenYaml(ghostName));
        const registry = freshCore(ctx.conn).get("agentRegistry");
        unwrap(await registry.upsert(`agent-good-${testIsolationSuffix()}`, subagentDef(goodName)));
        unwrap(await registry.upsert("child-worker", subagentDef("child-worker", { model: PROJECT_MODEL_ID })));
        await ensureDefaultAgentModel(ctx);

        // 回放序：主 run 发 task(child-worker) → 子 run 纯文本收尾 → 主 run 收尾。
        const modelRequests = scriptedToolsModel([
            { assistantText: "", blocks: [{ type: "tool_use" as const, id: "tu-cand", name: "task", input: { description: "子任务", prompt: "请完成子任务", subagentName: "child-worker" } }], raw: {} },
            textDone("子代理已完成"),
            textDone("主代理收到结果"),
        ]);
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, "S-BUDGET-CHILD"));
        const runtime = await makeRuntime(ctx, modelRequests);
        runtime.eventBus = realEventBus();
        await ctx.state.setCurrentAgentId("test-default-agent");
        await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_ID);

        const result = unwrap(await turnService(runtime).run( { projectId: project.id, sessionId: session.id }, "请派生子代理", { stream: false, onStream: () => {} }));
        assert.equal(result.stopReason, "completed");
        assert.equal(modelRequests.toolsByCall.length, 3, `应恰好 3 次 model 调用（主/子/主），实际=${modelRequests.toolsByCall.length}`);
        // 子装配点 ：1326 同型 filter 的行为面：清单含 invalid 条目时子 run 仍正常装配
        // 跑通——filter 被删的话 invalid 条目无 def，callable 映射当场 TypeError 崩。
        assertTaskDescription(modelRequests.toolsByCall[0], goodName, ghostName, ghostFile, "主 run");
        // 子 run 的 registry 不含 task（resolveRegistry 对 mode=subagent 无条件摘除，
        // 子装配的 callable 文案因此不可达）——回归锁子代理不可再派生。
        const childTask = modelRequests.toolsByCall[1]?.find((t) => t.name === "task");
        assert.equal(childTask, undefined, "子 run（mode=subagent）的 tools 不应含 task");
    });
});
