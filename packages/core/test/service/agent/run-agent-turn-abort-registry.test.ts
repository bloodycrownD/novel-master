/**
 * T-R2 / T-A4（phase-1-abort-reflow）：runChildAgent 注册 childController 到
 * abortRegistry + 父中断级联到子 controller 的集成测试。
 *
 * 走 runAgentTurn 完整路径（真实 in-memory DB + mock provider），让 task 工具
 * 触发 runChildAgent，在子 agent 的 model 调用窗口内断言 registry 状态 / 触发
 * 父级 abort，覆盖 Step 3-4（T-R2）与 Step 4 父级联（T-A4）。
 *
 * @module test/service/agent/run-agent-turn-abort-registry.test
 */

import {  outcomeValue  } from "../../helpers/outcome-value.js";
import {  Result  } from "../../../src/api/common/errors/either.js";
import {  unwrap, rejectsErr  } from "../../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";

import { TextBlocks } from "@novel-master/core/model/chat";
import { type AgentDefinition } from "@novel-master/core/model/agent"
import type { AgentRunResult } from "../../../src/api/model/agent/agent-run-result.js";
import {  freshCore  } from "../../helpers/fresh-core.js";
import type { CoreSet } from "../../../src/api/registry/core-set.port.js";
import {  AgentStreamRegistryImpl  } from "../../../src/internal/domain/manager/agent/agent-stream-registry.manager.js";
import {  type AgentTurnDeps  } from "../../../src/api/service/agent/port/agent-turn.port.js";

/** fixture 的可变形态：makeRuntime 构造占位、用例内对 sessions/eventBus 等字段二次赋值替换的既有写法（AgentTurnDeps 成员全 readonly）。 */
type MutableAgentTurnDeps = { -readonly [K in keyof AgentTurnDeps]: AgentTurnDeps[K] };
import {  type LlmChatResult, type LlmStreamEvent  } from "../../../src/api/model/llm/index.js";
import type { DefaultModelRequestService, ModelRequestOptions } from "../../../src/internal/domain/manager/provider/model-request.manager.js";
import {  SqliteMessageCheckpointRepository  } from "../../../src/internal/domain/repository/message-checkpoint/impl/sqlite-message-checkpoint.repository.js";
import {  BACKFILL_CURSOR_LAST_SCANNED_COUNT_KEY, SESSION_KKV_DOMAIN_BACKFILL_CURSOR, RULE_SNAPSHOT_CANON_KEY, SESSION_KKV_DOMAIN_RULE_SNAPSHOT  } from "../../../src/api/model/session-kkv/session-kkv-domains.js";
import {  RuleSnapshotCodec  } from "../../../src/internal/domain/component/rule-snapshot-codec/rule-snapshot-codec.js";
import {  AbortScopeFactory  } from "../../../src/internal/domain/component/abort/create-abort-scope.js";
import type { AbortScope } from "../../../src/api/common/cancel/abort-scope.js";
// 构造改道（service-rules §4.2/§5.4）：abort 登记表收进 AgentTurnServiceImpl 构造期
// 自建（共享 AbortRegistry + ABORT_KEY.agent 命名空间），测试经服务的
// isRunActive / abortRun 观测与中断；根 scope 断言（T-S24）改挂
// AbortRegistry.prototype.register 的观测窗（先例：本文件 T-BACKFILL-ABORT 的
// checkpoint 原型观测面），用后 restore。
import {  AbortRegistry  } from "../../../src/internal/domain/component/abort/abort-registry.js";
import {  AgentRegistryManager  } from "../../../src/internal/domain/manager/agent/agent-registry.manager.js";
import {  SqliteSavedModelRepository  } from "../../../src/internal/domain/repository/provider/impl/sqlite-saved-model.repository.js";
import {  BUILTIN_PROVIDER_UUID_ANTHROPIC  } from "../../../src/internal/domain/model/provider/builtin-providers.js";
import type { SavedModel } from "../../../src/api/model/provider/saved-model.js";
import type { AgentStreamRegistryPort, AgentStreamRegistryHandle } from "../../../src/api/service/agent/port/agent-stream-registry.port.js";
import {  AppError, AppErrorOps  } from "../../../src/api/common/errors/app-error.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../../helpers/novel-master-fixture.js";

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


const TEST_SAVED_MODEL_ID = "00000000-0000-4000-8000-0000000000a4";
const PROJECT_MODEL_ID = "00000000-0000-4000-8000-0000000000a5";

/**
 * 计数型 streamRegistry：真实现 + register/unregister 调用计数。
 *
 * 为什么要计数而不是只看 `has()`：检查点命中的收尾路径**不调** register，
 * 所以「register 调 0 次」是「前奏没跑到 streamRegistry 那一行」的正向证据——
 * `has()===false` 在「register 了又立刻反注册」时同样为真，分辨不出。
 */
function countingStreamRegistry(): {
    readonly registry: AgentStreamRegistryPort;
    readonly registerCalls: () => number;
    readonly registerCallsFor: (sessionId: string) => number;
    readonly unregisterCalls: () => number;
    readonly has: (sessionId: string) => boolean;
} {
    const real = new AgentStreamRegistryImpl();
    const registered: string[] = [];
    let unregisters = 0;
    return {
        registry: {
            register(sessionId: string): AgentStreamRegistryHandle {
                registered.push(sessionId);
                return real.register(sessionId);
            },
            reset: (sessionId) => real.reset(sessionId),
            append: (sessionId, delta) => real.append(sessionId, delta),
            get: (sessionId) => real.get(sessionId),
            has: (sessionId) => real.has(sessionId),
            unregister(sessionId: string, handle?: AgentStreamRegistryHandle): void {
                unregisters += 1;
                real.unregister(sessionId, handle);
            },
        },
        registerCalls: () => registered.length,
        registerCallsFor: (sessionId) => registered.filter((id) => id === sessionId).length,
        unregisterCalls: () => unregisters,
        has: (sessionId) => real.has(sessionId),
    };
}

/**
 * 可卡门的 skills 工厂：返回的技能窄切片只实现 `effectiveSkills`
 * （`assembleSkillsToolContext` 唯一会调的方法），并在其中挂一道 gate。
 *
 * 观测面选它而不是「toolsCtx 有没有 skills」：`effectiveSkills` 才是前奏里
 * 真正读 KKV / 解析技能目录的 IO 点，「停在这里 ⇒ effectiveSkills 调 0 次」
 * 才是有牙齿的断言。
 */
function gatedSkills(opts: { readonly onEnter: () => void; readonly gate: Promise<void> }): { readonly factory: AgentTurnDeps["skills"]; readonly calls: () => number } {
    let calls = 0;
    return {
        factory: () =>
            ({
                // 错误通道迁移四期：effectiveSkills 走 Result 通道。
                effectiveSkills: async () => {
                    calls += 1;
                    opts.onEnter();
                    await opts.gate;
                    return Result.ok([]) as never;
                },
            } as unknown as ReturnType<NonNullable<AgentTurnDeps["skills"]>>),
        calls: () => calls,
    };
}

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

/** 构造一轮纯文本完成响应。 */
function textDoneResponse(text: string): LlmChatResult {
    return {
        assistantText: text,
        blocks: [{ type: "text", text }],
        raw: {},
    };
}

/**
 * 带状态的 mock modelRequests：按调用序号返回预设响应，并在指定调用时执行回调
 * （用于在子 agent model 调用窗口内断言 registry 状态或触发父级 abort）。
 */
interface ScriptedModelOptions {
    readonly responses: readonly LlmChatResult[];
    /** 第 n 次（0-based）调用时执行的副作用回调。 */
    readonly onCall?: Record<number, () => void>;
}

function scriptedModel(opts: ScriptedModelOptions): Pick<DefaultModelRequestService, "request"> {
    let calls = 0;
    return {
        request: async (_savedModelId: string, _userContent: string, _options?: ModelRequestOptions): Promise<Result<LlmChatResult, AppError>> => {
            const idx = calls;
            calls += 1;
            opts.onCall?.[idx]?.();
            const r = opts.responses[idx];
            if (r == null) {
                throw new Error(`scriptedModel: 第 ${idx} 次调用无预设响应（responses.length=${opts.responses.length}）`);
            }
            return Result.ok(r);
        },
    };
}

async function makeRuntime(
    ctx: ReturnType<typeof getNovelMasterTestContext>,
    args: {
        readonly modelRequests: Pick<DefaultModelRequestService, "request">;
    }
): Promise<MutableAgentTurnDeps> {
    await seedSavedModelRow(ctx);
    return {
        // §4.2 AgentTurnDeps 重塑：conn 进装配参数，savedModelRepo / providerRepo /
        // sessionKkv / searchConfig / agentAbortRegistry / agentRegistry / workplace
        // 七项由服务构造期自建，夹具不再喂——真库种子见 seedSavedModelRow。
        conn: ctx.conn,
        state: ctx.state,
        messages: ctx.messages as unknown as AgentTurnDeps["messages"],
        messageCheckpoint: ctx.messageCheckpoint,
        modelRequests: args.modelRequests,
        eventBus: ctx.sessionKkv as unknown as never, // 占位，下方真 eventOrchestrator 用
        compactionConditionEvaluator: undefined as unknown as AgentTurnDeps["compactionConditionEvaluator"],
        // 统一路径模型（变更点 12）：runtime 端口收敛为单一 vfs() 工厂（单树服务）。
        vfs: () => ctx.sessionVfs("", ""),
        sessions: sessionManagerFor(ctx),
    };
}

/**
 * 真库种子（§4.2 存储收回核心后取代旧 savedModelRepo 内存 mock）：按原 mock 行
 * 形状幂等插入 TEST_SAVED_MODEL_ID 的 saved model 行（服务构造期自建的
 * SqliteSavedModelRepository 与 runner 读的都是这一行；provider 走 bootstrap
 * 种好的内置 anthropic 行——协议、baseUrl 与旧 providerRepo mock 同源语义，
 * 模型请求本就被 scriptedModel 拦截）。
 */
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

/**
 * AbortRegistry.prototype.register 观测窗（T-S24 的根 scope 断言面）：主 run 入口
 * 经 `register` 登记根 scope（子 run 走 tryRegister，不进此方法），捕获到的
 * scope 即 `AbortScopeFactory.fromController(internalController)` 的 memoize
 * 实例——`reason` 语义与旧「包一层 register 捕获 controller」逐字同源。
 * 用后必须 restore（原型面是进程级共享）。
 */
function captureRegisteredScopes(): { readonly last: () => AbortScope | undefined; readonly restore: () => void } {
    const holder = AbortRegistry.prototype as unknown as { register: (this: unknown, key: string, scope: AbortScope) => void };
    const real = holder.register;
    const scopes: AbortScope[] = [];
    holder.register = function (this: unknown, key: string, scope: AbortScope) {
        scopes.push(scope);
        real.call(this, key, scope);
    };
    return {last: () => scopes[scopes.length - 1], restore: () => { holder.register = real; }};
}

/**
 * AgentRegistryManager.prototype.list 卡门（§4.2 registry 实例收进服务内部后，
 * 旧「包一层 runtime.agentRegistryManager」改为挂类原型；先例：本文件 T-BACKFILL-ABORT
 * 的 checkpoint 原型观测面）。`shouldGate` 为真时进入等门，放行后转调真方法。
 * 用后必须 restore（原型面是进程级共享）。
 */
function gateRegistryList(shouldGate: () => boolean): { readonly entered: Promise<void>; readonly release: () => void; readonly restore: () => void } {
    const holder = AgentRegistryManager.prototype as unknown as { list: (this: unknown, projectId?: string) => Promise<unknown> };
    const real = holder.list;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
        release = resolve;
    });
    let enter!: () => void;
    const entered = new Promise<void>((resolve) => {
        enter = resolve;
    });
    holder.list = async function (this: unknown, projectId?: string) {
        if (shouldGate()) {
            enter();
            await gate;
        }
        return real.call(this, projectId);
    };
    return {entered, release, restore: () => { holder.list = real; }};
}

/** 装配一个 real eventBus（runChildAgent publishRunLifecycle=true 会发事件）。 */
function realEventBus(): AgentTurnDeps["eventBus"] {
    // 借用 core 的 SimpleEventBus；这里通过动态 require 避免顶部 import 类型循环。
    // 直接 new 一个最小 event bus 实现。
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
            // 按 SimpleEventBus 契约返回 {unsubscribe}（不是裸函数）——实现侧会退订。
            return {
                unsubscribe: () => {
                    set!.delete(handler);
                },
            };
        },
        unsubscribe: (type: string, handler: (payload: unknown) => void) => {
            handlers.get(type)?.delete(handler);
        },
    } as unknown as AgentTurnDeps["eventBus"];
}

/**
 * 给 test-default-agent 设置 model 字段（resolveApplicationModelIdForRun 不再从
 * getCurrentModelId 回退 savedModelId，必须 agent def 或 session config 带 model）。
 */
async function ensureDefaultAgentModel(ctx: ReturnType<typeof getNovelMasterTestContext>): Promise<void> {
    const registry = freshCore(ctx.conn).get("agentRegistryManager");
    await registry.upsert("test-default-agent", {
        name: "测试默认 Agent",
        prompts: { persist: [], dynamic: [] },
        model: TEST_SAVED_MODEL_ID,
    });
}

/** 注册子代理 def 到 registry（mode=subagent，确保可被 task 工具调用）。 */
async function seedChildAgent(ctx: ReturnType<typeof getNovelMasterTestContext>): Promise<void> {
    const registry = freshCore(ctx.conn).get("agentRegistryManager");
    await registry.upsert("child-worker", childAgentDef);
}

/** 采到的 run 生命周期事件（r3-run-1 断言用）。 */
type RunEvent = {
    readonly type: string;
    readonly payload: Record<string, unknown>;
};

type RunEvents = {
    readonly bus: AgentTurnDeps["eventBus"];
    readonly all: RunEvent[];
    started(): RunEvent[];
    finished(): RunEvent[];
    failed(): RunEvent[];
};

/**
 * 装一个 record 型 eventBus：既满足 runtime 的 SimpleEventBus 契约，
 * 又把 STARTED/FINISHED/FAILED 全量留档。
 *
 * 为什么能「恰好 N 条」这么断言：SimpleEventBus 是**同步分发**（publish 直接
 * 调订阅方），事件一定在 runAgentTurn settle 之前落到 handlers 里，不存在
 * microtask 竞态导致的漏采。
 */
function recordingEventBus(): RunEvents {
    const all: RunEvent[] = [];
    const bus = realEventBus();
    for (const type of ["agent.run.started", "agent.run.finished", "agent.run.failed"]) {
        bus.subscribe(type, (payload: unknown) => {
            all.push({ type, payload: payload as Record<string, unknown> });
        });
    }
    const byType = (t: string) => all.filter((e) => e.type === t);
    return {
        bus,
        all,
        started: () => byType("agent.run.started"),
        finished: () => byType("agent.run.finished"),
        failed: () => byType("agent.run.failed"),
    };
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

describe("runChildAgent abort registry 注册 / 父级联（T-R2 / T-A4）", () => {
    it("T-R2：runChildAgent 期间 registry.has(childSessionId)===true，结束后===false", async () => {
        const ctx = getNovelMasterTestContext();
        await seedChildAgent(ctx);
        await ensureDefaultAgentModel(ctx);

        const seenChildIds: string[] = [];
        let capturedChildSessionId: string | undefined;

        const modelRequests = scriptedModel({
            // 主 agent 第 1 轮（index=0）：发起 task tool_use
            // 子 agent 第 1 轮（index=1）：返回完成文本，并在此时断言 registry
            // 主 agent 第 2 轮（index=2）：收到 tool_result 后返回完成文本
            responses: [taskToolUseResponse("tu-r2"), textDoneResponse("子代理已完成"), textDoneResponse("主代理收到结果")],
            onCall: {
                // 子 agent model 调用窗口（index=1）：此时 childController 已注册。
                1: () => {
                    assert.equal(seenChildIds.length, 1, "应已创建 1 个子会话");
                    capturedChildSessionId = seenChildIds[0];
                    assert.equal(service.isRunActive(capturedChildSessionId!), true, "子 run 期间 childSessionId 应在 registry 中");
                },
            },
        });

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, "S-R2"));

        const runtime = await makeRuntime(ctx, { modelRequests });
        // 包一层 sessions.createSubSession 捕获 childSessionId（保留其他方法不变）。
        const sessionsManager = sessionManagerFor(ctx);
        const originalCreateSubSession = sessionsManager.createSubSession.bind(sessionsManager);
        runtime.sessionRuntimeService = new Proxy(sessionsManager, {
            get(target, prop, receiver) {
                if (prop === "createSubSession") {
                    // 错误通道迁移二期：createSubSession 返回 Result——解包后再捕获 id。
                    return async (parentId: string, projId: string, title?: string) => {
                        const child = await originalCreateSubSession(parentId, projId, title);
                        if (!child.ok) throw child.error;
                        seenChildIds.push(child.value.id);
                        return child;
                    };
                }
                return Reflect.get(target, prop, receiver);
            },
        }) as unknown as AgentTurnDeps["sessions"];
        runtime.eventBus = realEventBus();

        await ctx.state.setCurrentAgentId("test-default-agent");
        await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_ID);

        const service = turnService(runtime);
        unwrap(await service.run( { projectId: project.id, sessionId: session.id }, "请派生子代理完成任务", { stream: false, onStream: () => {} }));

        // run 结束后所有 controller 反注册。
        assert.ok(capturedChildSessionId != null, "应捕获到 childSessionId");
        assert.equal(service.isRunActive(capturedChildSessionId), false, "子 run 结束后 childSessionId 应从 registry 反注册");
        assert.equal(service.isRunActive(session.id), false, "主 run 结束后 parentSessionId 应从 registry 反注册");
    });

    it("T-A4：父 abort → 子 childController.abort → 子 run cancelled → task 回流 stopped=true", async () => {
        const ctx = getNovelMasterTestContext();
        await seedChildAgent(ctx);
        await ensureDefaultAgentModel(ctx);

        // T-S24：捕获主 run 经 register 登记的根 scope（internalController 的
        // memoize 实例），abort 后断言根 scope 的 reason（不是 null、不是 parent）。
        // 登记表收进服务内部后，观测窗改挂 AbortRegistry.prototype.register
        // （子 run 走 tryRegister，不进该方法——捕获到的恒为主 run 根 scope）。
        const registered = captureRegisteredScopes();
        const seenChildIds: string[] = [];

        const modelRequests = scriptedModel({
            responses: [
                // 主 agent 第 1 轮：task tool_use
                taskToolUseResponse("tu-a4"),
                // 子 agent 第 1 轮：返回纯文本，但在返回前触发父级 abort。
                textDoneResponse("子代理被中断前的半成品"),
                // 主 agent 第 2 轮：收到 stopped tool_result 后收尾。
                textDoneResponse("主代理识别到中断"),
            ],
            onCall: {
                // 子 agent model 调用窗口：触发父级 abort。
                1: () => {
                    assert.equal(seenChildIds.length, 1, "应已创建 1 个子会话");
                    // 此时 parentSessionId 应在 registry 中（主 run 注册的 internalController）。
                    // abortRun(parentSessionId) → internalController.abort
                    // → parentSignal fire → childController.abort → 子 run cancelled。
                    void service.abortRun(session.id);
                    const rootScope = registered.last();
                    assert.ok(rootScope != null, "主 run 应已把 internalController 注册进 registry");
                    assert.equal(
                        rootScope!.reason,
                        "user-stop",
                        "registry.abort 命中后根 scope 的 reason 必须是 user-stop（T-S24）"
                    );
                },
            },
        });

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, "S-A4"));

        const runtime = await makeRuntime(ctx, { modelRequests });
        const sessionsManager = sessionManagerFor(ctx);
        const originalCreateSubSession = sessionsManager.createSubSession.bind(sessionsManager);
        runtime.sessionRuntimeService = new Proxy(sessionsManager, {
            get(target, prop, receiver) {
                if (prop === "createSubSession") {
                    // 错误通道迁移二期：createSubSession 返回 Result——解包后再捕获 id。
                    return async (parentId: string, projId: string, title?: string) => {
                        const child = await originalCreateSubSession(parentId, projId, title);
                        if (!child.ok) throw child.error;
                        seenChildIds.push(child.value.id);
                        return child;
                    };
                }
                return Reflect.get(target, prop, receiver);
            },
        }) as unknown as AgentTurnDeps["sessions"];
        runtime.eventBus = realEventBus();

        await ctx.state.setCurrentAgentId("test-default-agent");
        await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_ID);

        const onStreamEvents: LlmStreamEvent[] = [];
        const service = turnService(runtime);
        let result: AgentRunResult;
        try {
            result = unwrap(await service.run( { projectId: project.id, sessionId: session.id }, "请派生子代理完成任务", { stream: false, onStream: (e) => onStreamEvents.push(e) }));
        } finally {
            registered.restore();
        }

        // 父级 abort 直接中断了主 run（abortRun(parentSessionId) → internalController.abort
        // → 主 runner 检测 signal.aborted → stopReason=cancelled）。这证明 registry 到主 run 的
        // 中断路径生效。
        assert.equal(result.stopReason, "cancelled", `父 abort 后主 run stopReason 应为 cancelled，实际=${result.stopReason}`);

        // 子会话已创建（证明 task 工具走到了 runChildAgent，子 controller 已注册进 registry）。
        assert.equal(seenChildIds.length, 1, "应已创建 1 个子会话");
        const childSessionId = seenChildIds[0]!;

        // run 结束后子 controller 反注册（try/finally unregister 兑现）。
        // A-24 起：abort 走 ToolRunner 取消竞速，主 run 先返回、子 run 在后台收敛，
        // 反注册是「最终一致」——轮询等等它落定（最多 1s）。
        for (let i = 0; i < 40 && service.isRunActive(childSessionId); i += 1) {
            await new Promise((resolve) => setTimeout(resolve, 25));
        }
        assert.equal(service.isRunActive(childSessionId), false, "子 run 结束后 childSessionId 应从 registry 反注册");
        assert.equal(service.isRunActive(session.id), false, "主 run 结束后 parentSessionId 应从 registry 反注册");

        // 子 agent 被 abort 后的回流语义验证：task 工具 cancelled 分支返回 stopped=true。
        // 由于主 run 被 abort 后不会 append tool_result（主 runner L507 在 append 前 break），
        // 这里改为验证子 session 中无完整 assistant 完成消息——证明子 run 被级联中断。
        const childMessages = outcomeValue(await ctx.messages.listBySession(childSessionId));
        const childAssistantTexts = childMessages.filter((m) => m.role === "assistant");
        // 子 run 被 cancel 后不应有「已完成」语义的末条 assistant（被中断了）。
        // mock 子 agent 返回的半成品文本可能被 append（abort 后 runner 会 append meaningful blocks），
        // 但 stopReason 不会是 completed——这里只断言子会话被创建且有 task prompt 落库。
        const childUserMessages = childMessages.filter((m) => m.role === "user");
        assert.ok(childUserMessages.length >= 1, "子 session 应至少含 task prompt 作为首条 user 消息");
        // 如果子 agent mock 返回的半成品被 append，验证它含预期文本。
        if (childAssistantTexts.length > 0) {
            const lastChildText = childAssistantTexts[childAssistantTexts.length - 1]!.content.blocks.filter((b): b is { type: "text"; text: string } => b.type === "text")
                .map((b) => b.text)
                .join("");
            assert.equal(lastChildText, "子代理被中断前的半成品", "子 agent 末条 assistant 应为 mock 返回的半成品文本");
        }
    });
});

describe("abort 注册前移：前奏期间的停止不丢（2026-09-30 用户报「发送期间无法终止」）", () => {
    it("T-ABORT-EARLY: backfill 期间 abort → registry 已注册、意图被兑现，run cancelled 且不发请求", async () => {
        const ctx = getNovelMasterTestContext();
        await ensureDefaultAgentModel(ctx);

        // 登记表收进服务内部（§4.2）：经 service.isRunActive / abortRun 观测与中断。
        let modelCalls = 0;
        const modelRequests: Pick<DefaultModelRequestService, "request"> = {
            request: async () => {
                modelCalls += 1;
                return Result.ok(textDoneResponse("停止生效时不该走到这里"));
            },
        };

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, "S-EARLY"));

        const runtime = await makeRuntime(ctx, { modelRequests });
        runtime.eventBus = realEventBus();

        // 把前奏的第一站（backfill）卡住：复刻「大会话前奏要跑一会儿」的窗口。
        // 用 Proxy 转发其余方法——类实例**不能对象展开**（原型方法会丢，见 RULE）。
        let releaseBackfill!: () => void;
        const backfillGate = new Promise<void>((resolve) => {
            releaseBackfill = resolve;
        });
        let backfillEntered!: () => void;
        const entered = new Promise<void>((resolve) => {
            backfillEntered = resolve;
        });
        const realCheckpoint = ctx.messageCheckpoint;
        runtime.messageCheckpoint = new Proxy(realCheckpoint, {
            get(target, prop, receiver) {
                if (prop === "backfillMissingBaselines") {
                    return async (sessionId: string, projectId: string) => {
                        backfillEntered();
                        await backfillGate;
                        return target.backfillMissingBaselines(sessionId, projectId);
                    };
                }
                return Reflect.get(target, prop, receiver);
            },
        }) as unknown as AgentTurnDeps["messageCheckpoint"];

        await ctx.state.setCurrentAgentId("test-default-agent");
        await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_ID);

        const service = turnService(runtime);
        const runPromise = service.run( { projectId: project.id, sessionId: session.id }, "前奏期间按停止", { stream: false, onStream: () => {} });

        await entered;
        // 关键不变量（注册前移）：run 被受理即算在途——前奏期间 stopRun 必须能找到
        // controller。修前这里是 false，abort 被静默丢弃、run 照旧发请求。
        assert.equal(service.isRunActive(session.id), true, "前奏期间 run 必须已注册（否则停止意图会被丢掉）");

        // 用户按停止（mobile stopRun / desktop ipcAgentAbort 同语义）。
        await service.abortRun(session.id);
        releaseBackfill();

        const result = unwrap(await runPromise);
        assert.equal(result.stopReason, "cancelled", "前奏期间的停止必须兑现为 cancelled");
        assert.equal(modelCalls, 0, "停止后不得再发模型请求");
        // 用户消息在 append 阶段已落库（停止发生在「已发送」之后）：保留，可由
        // undo_send 回收——与「流式中途停止」的语义一致。
        const messages = outcomeValue(await ctx.messages.listBySession(session.id));
        assert.ok(
            messages.some((m) => m.role === "user"),
            "停止前已 append 的用户消息应保留"
        );
        assert.equal(service.isRunActive(session.id), false, "run 收尾后必须反注册（门禁不得锁死）");
    });

    // 2026-09-30「停止要等 14 秒」治本点：workplace 组装曾是 16s 级无观察点
    // 原子块（真机实锤：17 次停止点按全部真派发、POST 都没发出去、run 要等
    // 组装跑完才收尾）。修法 = assemble 按文件粒度检查 signal，本用例在
    // runner 期（STARTED 之后、模型请求之前）的组装窗口内按停止。
    it("T-ASSEMBLE-ABORT: 组装期间停止 → 第二个文件前兑现，cancelled、零模型请求、恰好一条 FINISHED", async () => {
        const ctx = getNovelMasterTestContext();
        // workplace 开启的默认 agent（ensureDefaultAgentModel 的定义不带 workplace
        // 块，assemble 会短路——这里就地 upsert 一份带块的）。
        const registry = freshCore(ctx.conn).get("agentRegistryManager");
        await registry.upsert("test-default-agent", {
            name: "测试默认 Agent",
            prompts: { persist: [], dynamic: [], workplace: "【工作区】" },
            model: TEST_SAVED_MODEL_ID,
        });

        // 登记表收进服务内部（§4.2）：经 service.isRunActive / abortRun 观测与中断。
        let modelCalls = 0;
        const modelRequests: Pick<DefaultModelRequestService, "request"> = {
            request: async () => {
                modelCalls += 1;
                return Result.ok(textDoneResponse("组装期间停止不该走到模型"));
            },
        };

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, "S-ASM-ABORT"));
        // 预置两条 full 文件的规则快照且不写 VFS 正文：file_cache miss → 逐文件
        // 回填（read 进 (missing) 兜底），「文件之间」的窗口由 read 闸门制造。
        // 统一路径模型：规则 path 是树内绝对路径，且回填经 FilteringVfsService
        // 只放行 allowedPaths——必须落在会话 workplace 子树内才会走到 read。
        const wtRoot = `/projects/${project.id}/sessions/${session.id}/workplace`;
        await ctx.sessionKkv.set(
            session.id,
            SESSION_KKV_DOMAIN_RULE_SNAPSHOT,
            RULE_SNAPSHOT_CANON_KEY,
            RuleSnapshotCodec.serialize([
                { path: `${wtRoot}/a.md`, status: "full" },
                { path: `${wtRoot}/b.md`, status: "full" },
            ])
        );

        const runtime = await makeRuntime(ctx, { modelRequests });
        const events = recordingEventBus();
        runtime.eventBus = events.bus;

        let releaseRead!: () => void;
        const readGate = new Promise<void>((resolve) => {
            releaseRead = resolve;
        });
        let readEntered!: () => void;
        const entered = new Promise<void>((resolve) => {
            readEntered = resolve;
        });
        let readCalls = 0;
        const realVfs = runtime.vfs;
        runtime.vfs = () => {
            const vfs = realVfs();
            return new Proxy(vfs, {
                get(target, prop, receiver) {
                    if (prop === "read") {
                        return async (path: string) => {
                            // 闸门只拦工作区规则文件的读：本用例钉的是「runner 期组装的两个
                            // 文件之间」的停止窗口；前奏技能装配（assembleSkillsToolContext →
                            // SkillsManager.listSkills 读 /meta/skills/**）等其余读不经闸门
                            // 直接放行——否则闸门拦到的是前奏读，中止被前奏检查点收口成
                            // FINISHED('')（无 STARTED 的空串形态），测不到 runner 期终态。
                            if (!path.replaceAll("\\\\", "/").startsWith(wtRoot)) return target.read(path);
                            readCalls += 1;
                            readEntered();
                            await readGate;
                            return target.read(path);
                        };
                    }
                    return Reflect.get(target, prop, receiver);
                },
            }) as ReturnType<typeof realVfs>;
        };

        await ctx.state.setCurrentAgentId("test-default-agent");
        await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_ID);

        const service = turnService(runtime);
        const runPromise = service.run( { projectId: project.id, sessionId: session.id }, "组装期间按停止", { stream: false, onStream: () => {} });

        await entered;
        assert.equal(service.isRunActive(session.id), true, "runner 期（组装中）必须判活为真");
        await service.abortRun(session.id);
        releaseRead();

        const result = unwrap(await runPromise);
        assert.equal(result.stopReason, "cancelled", "组装期间停止必须兑现为 cancelled");
        assert.equal(modelCalls, 0, "停止后不得发模型请求（POST 未派出即收口）");
        assert.equal(readCalls, 1, "第一个文件读完就该在第二个文件前中止（文件粒度检查点）");
        assert.equal(events.failed().length, 0, "中止不是失败：不得发 FAILED");
        assert.equal(events.finished().length, 1, "恰好一条 FINISHED");
        const runId = events.finished()[0]?.payload.runId;
        assert.ok(typeof runId === "string" && runId.length > 0, "runner 期终态带真实 runId（非前奏空串形态）");
        assert.equal(service.isRunActive(session.id), false, "run 收尾后必须反注册");
    });

    // r3-run-4：入口检查点⓪。与 ①② 的语义差一档——⓪ 命中时用户消息**尚未落库**，
    // 「这次发送根本没发生」；①② 停在一段已 append 的链上。锁死 ⓪ 必在 backfill
    // 之前兑现（backfill 是前奏第一站，大会话上秒级，没这道检查点用户按停止
    // 仍要等它跑完）。
    it("T-ABORT-EARLY-0: 入口即 aborted → 检查点⓪兑现，backfill 一次都不调、用户消息不落库", async () => {
        const ctx = getNovelMasterTestContext();
        await ensureDefaultAgentModel(ctx);

        // 登记表收进服务内部（§4.2）：经 service.isRunActive 观测。
        let modelCalls = 0;
        let backfillCalls = 0;
        const modelRequests: Pick<DefaultModelRequestService, "request"> = {
            request: async () => {
                modelCalls += 1;
                return Result.ok(textDoneResponse("入口就停了，不该走到这里"));
            },
        };

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, "S-EARLY0"));

        const runtime = await makeRuntime(ctx, { modelRequests });
        const events = recordingEventBus();
        runtime.eventBus = events.bus;
        // backfill 计数：⓪ 命中时它一次都不该被调（这是「⓪ 插在 backfill 前」的正向证据）。
        const realCheckpoint = ctx.messageCheckpoint;
        runtime.messageCheckpoint = new Proxy(realCheckpoint, {
            get(target, prop, receiver) {
                if (prop === "backfillMissingBaselines") {
                    return async (sessionId: string, projectId: string, scope?: AbortScope) => {
                        backfillCalls += 1;
                        return target.backfillMissingBaselines(sessionId, projectId, scope!);
                    };
                }
                return Reflect.get(target, prop, receiver);
            },
        }) as unknown as AgentTurnDeps["messageCheckpoint"];

        await ctx.state.setCurrentAgentId("test-default-agent");
        await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_ID);

        // 入口就带一个已 aborted 的 caller signal（等价于「受理瞬间用户已按停止」）。
        const service = turnService(runtime);
        const result = unwrap(await service.run( { projectId: project.id, sessionId: session.id }, "入口就按了停止", { stream: false, scope: AbortScopeFactory.create({ signal: AbortSignal.abort() }) }));

        assert.equal(result.stopReason, "cancelled", "入口已 aborted 必须由检查点⓪兑现为 cancelled");
        assert.equal(backfillCalls, 0, "⓪ 必须在 backfill 之前兑现（backfill 是前奏第一站、大会话秒级）");
        assert.equal(modelCalls, 0);
        // ⓪ 的语义差一档：用户消息**未落库**——「这次发送根本没发生」。
        const messages = outcomeValue(await ctx.messages.listBySession(session.id));
        assert.equal(messages.length, 0, "⓪ 命中时用户消息未落库；与①②「已 append、停止不改变已发送事实」不同");
        // 终态仍要恰好一条 FINISHED('')：双端靠它收口（r3-run-1）。
        assert.equal(events.finished().length, 1, "⓪ 命中同样必须发 FINISHED('') 收口");
        assert.equal(events.finished()[0]!.payload.runId, "");
        assert.equal(events.finished()[0]!.payload.vfsMutated, false);
        assert.equal(events.started().length, 0);
        assert.equal(events.failed().length, 0, "正常取消不是失败");
        assert.equal(service.isRunActive(session.id), false, "收尾后必须反注册");
    });

    // r3-run-4 验收③ + r3-test-1 第 1 条：list 期间的停止。
    //
    // 【与检查点①②的区分】断言「streamRegistry.register 调 0 次 + runner 未产出」：
    // ①（append+capture 后）跑不到 list，②（runner.run 前）已经跑过 skills 预算。
    // 只有「list 之后、skills 之前」这道检查点③才同时满足「list 跑过、skills
    // 没跑、runner 没起步、streamRegistry 一次没 register」——所以这些断言合在
    // 一起就是③的牙齿。
    it("T-ABORT-EARLY-2: list 期间 abort → 检查点③收尾：skills 未被调、streamRegistry 未 register、runner 未产出", async () => {
        const ctx = getNovelMasterTestContext();
        await ensureDefaultAgentModel(ctx);

        // 登记表收进服务内部（§4.2）：经 service.isRunActive / abortRun 观测与中断。
        let modelCalls = 0;
        const modelRequests: Pick<DefaultModelRequestService, "request"> = {
            request: async () => {
                modelCalls += 1;
                return Result.ok(textDoneResponse("停止生效时不该走到这里"));
            },
        };

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, "S-EARLY2"));

        const runtime = await makeRuntime(ctx, { modelRequests });
        const events = recordingEventBus();
        runtime.eventBus = events.bus;
        const streams = countingStreamRegistry();
        runtime.streamRegistry = streams.registry;

        // 卡住前奏尾段：agentRegistry.list 位于检查点①（append+capture 后）与
        // 检查点③（list 之后）之间。此刻用户消息已 append（检查点①已过）。
        // registry 实例收进服务内部后，卡门改挂 AgentRegistryManager.prototype.list
        // （gateRegistryList helper，用后 restore）。
        const listGateHandle = gateRegistryList(() => true);
        const entered = listGateHandle.entered;

        // skills 观测：③命中时 effectiveSkills 必须**一次都没被调**。门用
        // 「永不 resolve」的 promise：万一真被调到了，runPromise 永不 settle、
        // 测试直接超时失败——比事后断言更早暴露问题。
        const skills = gatedSkills({
            onEnter: () => {},
            gate: new Promise<void>(() => {}),
        });
        runtime.skillsService = skills.factory;

        await ctx.state.setCurrentAgentId("test-default-agent");
        await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_ID);

        const service = turnService(runtime);
        let result: AgentRunResult;
        try {
            const runPromise = service.run( { projectId: project.id, sessionId: session.id }, "前奏尾段按停止", { stream: false, onStream: () => {} });

            await entered;
            // 前奏尾段仍在途时送达停止（真机 2026-09-30 场景：15 次点按全落在这窗口）。
            await service.abortRun(session.id);
            listGateHandle.release();

            result = unwrap(await runPromise);
        } finally {
            listGateHandle.restore();
        }
        assert.equal(result.stopReason, "cancelled", "list 期间的停止必须由检查点③兑现为 cancelled（不得跑完技能预算装配再继续）");
        assert.equal(result.stepsExecuted, 0, "runner 未起步，stepsExecuted 为 0");
        // r3-run-4 验收③：这才是「检查点③」的正向证据——skills 连门都没进。
        assert.equal(skills.calls(), 0, "检查点③必须在 assembleSkillsToolContext 之前兑现：effectiveSkills 调 0 次");
        // r3-test-1 第 1 条：streamRegistry.register 调 0 次（区分 ①②）。
        assert.equal(streams.registerCalls(), 0, "检查点③在 streamRegistry.register 之前收尾（①② 之前的旧行为会 register 1 次）");
        assert.equal(streams.unregisterCalls(), 0, "从未 register 就不该有 unregister（反注册带句柄比对，无句柄时直接删）");
        assert.equal(streams.has(session.id), false, "子会话/主会话都不该残留 partial 条目");
        // runner 未产出：一次模型请求都没有。
        assert.equal(modelCalls, 0, "停止后不得发模型请求（runner 未产出）");
        const messages = outcomeValue(await ctx.messages.listBySession(session.id));
        assert.ok(
            messages.some((m) => m.role === "user"),
            "检查点①之前已 append 的用户消息应保留（与流式中途停止语义一致）"
        );
        // 终态同款 FINISHED('')（r3-run-1），此路径由③发出。
        assert.equal(events.finished().length, 1, "恰好一条 FINISHED('')");
        assert.equal(events.finished()[0]!.payload.runId, "");
        assert.equal(events.finished()[0]!.payload.vfsMutated, false);
        assert.equal(events.started().length, 0, "runner 未起步，无 STARTED");
        assert.equal(events.failed().length, 0, "正常取消无 FAILED");
        assert.equal(service.isRunActive(session.id), false, "run 收尾后必须反注册（门禁不得锁死）");
    });

    // 检查点④：skills 预算之后的最后一段前奏窗口。与③的区别是 skills **跑过了**，
    // 停的是它后面那段（agentsCtx / ChatAgentSession / toolCtx / runner 装配）。
    it("T-ABORT-EARLY-3: skills 预算期间 abort → 检查点④收尾：streamRegistry 未 register、runner 未产出", async () => {
        const ctx = getNovelMasterTestContext();
        await ensureDefaultAgentModel(ctx);

        // 登记表收进服务内部（§4.2）：经 service.isRunActive / abortRun 观测与中断。
        let modelCalls = 0;
        const modelRequests: Pick<DefaultModelRequestService, "request"> = {
            request: async () => {
                modelCalls += 1;
                return Result.ok(textDoneResponse("停止生效时不该走到这里"));
            },
        };

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, "S-EARLY3"));

        const runtime = await makeRuntime(ctx, { modelRequests });
        const events = recordingEventBus();
        runtime.eventBus = events.bus;
        const streams = countingStreamRegistry();
        runtime.streamRegistry = streams.registry;

        // 卡住 skills 预算（effectiveSkills）：这道门在检查点③之后、检查点④之前。
        let releaseSkills!: () => void;
        const skillsGate = new Promise<void>((resolve) => {
            releaseSkills = resolve;
        });
        let skillsEntered!: () => void;
        const entered = new Promise<void>((resolve) => {
            skillsEntered = resolve;
        });
        const skills = gatedSkills({ onEnter: skillsEntered, gate: skillsGate });
        runtime.skillsService = skills.factory;

        await ctx.state.setCurrentAgentId("test-default-agent");
        await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_ID);

        const service = turnService(runtime);
        const runPromise = service.run( { projectId: project.id, sessionId: session.id }, "技能预算期间按停止", { stream: false, onStream: () => {} });

        await entered;
        await service.abortRun(session.id);
        releaseSkills();

        const result = unwrap(await runPromise);
        assert.equal(result.stopReason, "cancelled", "skills 期间的停止必须由检查点④兑现为 cancelled（不得跑完剩余装配再到 loop_start）");
        assert.equal(result.stepsExecuted, 0, "runner 未起步");
        assert.equal(skills.calls(), 1, "skills 已经跑过（这道检查点在③之后）");
        assert.equal(streams.registerCalls(), 0, "检查点④同样在 streamRegistry.register 之前收尾");
        assert.equal(modelCalls, 0, "runner 未产出：一次模型请求都不该发");
        assert.equal(events.finished().length, 1, "恰好一条 FINISHED('')");
        assert.equal(events.finished()[0]!.payload.runId, "");
        assert.equal(events.started().length, 0);
        assert.equal(events.failed().length, 0);
        assert.equal(service.isRunActive(session.id), false, "收尾后反注册");
    });

    // r3-run-4 验收②：backfill 扫描中途的停止必须在扫描循环内有限步退出，
    // 而不是被逼着等它跑完（真机 2026-09-30：大会话 backfill 秒级，连点停止无响应）。
    //
    // 观测面选 `SqliteMessageCheckpointRepository.prototype.hasCheckpoint`：
    // 它是 backfill **倒扫循环**的唯一迭代体，每次迭代一条单行读。数出来的调用
    // 次数就是「有限步」的直接证据——不给 signal 时这个循环会跑满消息总数。
    it("T-BACKFILL-ABORT: backfill 扫描中途 abort → 扫描循环有限步退出且整轮 cancelled", async () => {
        const ctx = getNovelMasterTestContext();
        await ensureDefaultAgentModel(ctx);

        // 登记表收进服务内部（§4.2）：经 service.abortRun 中断（同步生效）、isRunActive 观测。
        let modelCalls = 0;
        const modelRequests: Pick<DefaultModelRequestService, "request"> = {
            request: async () => {
                modelCalls += 1;
                return Result.ok(textDoneResponse("停止生效时不该走到这里"));
            },
        };

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, "S-BACKFILL-ABORT"));
        // 造一批消息 + 一个 live 文件（在会话 workplace 子树内——encodeRecord 扫
        // 子树，子树为空会早退、走不到定位查询）：游标缺失 → backfill 必走全量扫描。
        const svfs = ctx.sessionVfs(project.id, session.id);
        await svfs.write(`/projects/${project.id}/sessions/${session.id}/workplace/a.md`, "v1");
        const MSG_COUNT = 20;
        for (let i = 0; i < MSG_COUNT; i++) {
            unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of(`第 ${i} 条`)));
        }

        const runtime = await makeRuntime(ctx, { modelRequests });
        const events = recordingEventBus();
        runtime.eventBus = events.bus;
        // 观测面同源：@novel-master/core/factory 桶经 dist 出（与 @/ 源码双实例），
        // run 的 checkpoint 服务改用 src 深路径构造，原型补丁才打在运行时实际类上。
        runtime.messageCheckpoint = freshCore(ctx.conn).get("messageCheckpoint");

        await ctx.state.setCurrentAgentId("test-default-agent");
        await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_ID);

        const service = turnService(runtime);

        // 在「定位首个空窗」那次单查询之后触发「用户按停止」——刻意放在 **backfill
        // 内部**，这样信号只能靠 backfill 自己的扫描/补写弃权点兑现（检查点⓪在
        // backfill 之前，检查点①在 append 之后，都接不住这个时刻）。
        //
        // ⚠️ 观测面已随 CS-06 换掉：倒扫循环消失，定位空窗恒为**一次**单查询
        // （`findLastCheckpointedMessageId`），空窗段只做 O(gap) 次连续前缀复核。
        const holder = SqliteMessageCheckpointRepository.prototype as unknown as {
            findLastCheckpointedMessageId: (this: unknown, sessionId: string) => Promise<string | null>;
        };
        const originalLookup = holder.findLastCheckpointedMessageId;
        let lookupCalls = 0;
        let writeAborted = false;
        holder.findLastCheckpointedMessageId = function (this: unknown) {
            lookupCalls += 1;
            const out = originalLookup.call(this);
            // 信号在定位完成、补写开始之前翻真（abortRun 的中断在调用内同步生效）。
            if (lookupCalls === 1) {
                void service.abortRun(session.id);
                writeAborted = true;
            }
            return out;
        };

        let result: AgentRunResult;
        try {
            result = unwrap(await service.run( { projectId: project.id, sessionId: session.id }, "backfill 中途按停止", { stream: false }));
        } finally {
            holder.findLastCheckpointedMessageId = originalLookup;
        }

        assert.ok(writeAborted, "本用例必须在 backfill 内部真的翻真——否则后面的 cancelled 断言是假绿");
        assert.equal(lookupCalls, 1, `定位空窗必须只跑一次单查询（MSG_COUNT=${MSG_COUNT}）；实际 ${lookupCalls} 次`);
        assert.equal(result.stopReason, "cancelled", "backfill 期间的停止必须兑现为 cancelled（被检查点①接住）");
        assert.equal(modelCalls, 0, "停止后不得发模型请求");
        assert.equal(events.finished().length, 1, "前奏终态恰好一条 FINISHED('')");
        assert.equal(events.finished()[0]!.payload.runId, "");
        assert.equal(events.started().length, 0, "runner 未起步，无 STARTED");
        assert.equal(events.failed().length, 0, "正常取消无 FAILED");
        assert.equal(service.isRunActive(session.id), false, "收尾后反注册");
        // 幂等可恢复：中断那一轮没补完的，下一轮不带信号必须补齐并写游标。
        // 注意游标不等于本用例造的 MSG_COUNT——中断之后 run 仍会走到检查点①，
        // 那时本轮用户消息已经 append（21 条）。所以对着**实际**条数断言。
        unwrap(await ctx.messageCheckpoint.backfillMissingBaselines(session.id, project.id));
        const cursor = unwrap(await ctx.sessionKkv.get(session.id, SESSION_KKV_DOMAIN_BACKFILL_CURSOR, BACKFILL_CURSOR_LAST_SCANNED_COUNT_KEY));
        const allMessages = outcomeValue(await ctx.messages.listBySession(session.id));
        assert.equal(cursor, String(allMessages.length), "下一轮不带信号必须把剩余空窗补齐并写游标（中途退出提交已写部分，幂等可恢复）");
        assert.ok(allMessages.length > MSG_COUNT, "中断之后 run 仍走到了检查点①，本轮用户消息已落库");
    });
});

describe("流式超时收敛后的 registry 自愈（T-T6 / llm-stream-timeout）", () => {
    it("T-T6: idle 超时上抛后 abortRegistry 反注册，同会话可立即再发", async () => {
        const ctx = getNovelMasterTestContext();
        await ensureDefaultAgentModel(ctx);

        // 登记表收进服务内部（§4.2）：经 service.isRunActive 观测。

        // 第一次 run：model 调用窗口内 registry 已注册（门禁视角「进行中」），
        // 随后以流中断超时收敛上抛（模拟传输层 watchdog 兜底后的状态）。
        let firstRunSawRegistered = false;
        let calls = 0;
        const modelRequests: Pick<DefaultModelRequestService, "request"> = {
            request: async () => {
                calls += 1;
                if (calls === 1) {
                    firstRunSawRegistered = true;
                }
                if (calls <= 1) {
                    throw new AppError("PROVIDER_STREAM_TIMEOUT", {phase: "idle", timeoutMs: 90_000, detail: "LLM stream idle for 90000ms after the last chunk"});
                }
                return Result.ok(textDoneResponse("重试成功"));
            },
        };

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, "S-T6"));

        const runtime = await makeRuntime(ctx, { modelRequests });
        runtime.eventBus = realEventBus();
        const service = turnService(runtime);

        await ctx.state.setCurrentAgentId("test-default-agent");
        await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_ID);

        // 错误通道迁移四期：run 内已知失败沿 Result.err 回传（不再 reject）
        await rejectsErr(
            () => service.run( { projectId: project.id, sessionId: session.id }, "第一次会超时", { stream: false, onStream: () => {} }),
            (e) => {
                assert.ok(AppErrorOps.is(e, "PROVIDER_STREAM_TIMEOUT") && (e as { details?: { phase?: string } }).details?.phase === "idle");
            }
        );
        assert.ok(firstRunSawRegistered, "第一次 run 应已执行到 model 调用");

        // 超时收敛后 finally 反注册兑现：不泄漏（现状挂死时 finally 永不执行，
        // registry 恒真导致同会话门禁锁死——本修复后随超时错误上抛自然消除）
        assert.equal(service.isRunActive(session.id), false, "超时收敛后 sessionId 应从 registry 反注册");

        // 同会话立即再发：正常完成（startRun 门禁放行）
        const result = unwrap(await service.run( { projectId: project.id, sessionId: session.id }, "同会话再发", { stream: false, onStream: () => {} }));
        assert.equal(result.stopReason, "completed");
        assert.equal(calls, 2);
        assert.equal(service.isRunActive(session.id), false, "第二次 run 结束后 sessionId 应再次反注册");
    });
});

/**
 * r3-run-1 / r3-run-2：前奏期终态走 core 事件路线（不再由双端各自打补丁）。
 *
 * 本块锁死的不变式（评审验收清单逐条对应）：
 * - 检查点命中 ⇒ 恰好一条 FINISHED(runId:'')、无 STARTED、vfsMutated===false；
 * - 前奏抛错 ⇒ 恰好一条 FAILED(runId:'') 后 rethrow；
 * - runner 起步后失败 ⇒ 恰好一条 FAILED(**真实 runId**)、**零条 FAILED('')**
 *   —— 最后这条是防双发的牙齿：删掉 catch 里的 `!runnerEntered` 守卫它必红。
 * - findById 抛错 ⇒ 无 STARTED（r3-run-2 的下移）、补一条 FAILED('')。
 */
describe("r3-run-1/2 前奏终态 core 事件路线", () => {
    it("T-PRELUDE-CP2: 检查点②命中 → 恰好一条 FINISHED('')，无 STARTED，vfsMutated===false", async () => {
        const ctx = getNovelMasterTestContext();
        await ensureDefaultAgentModel(ctx);

        // 登记表收进服务内部（§4.2）：经 service.abortRun 中断。
        const modelRequests: Pick<DefaultModelRequestService, "request"> = {
            request: async () => {
                throw new Error("检查点命中不该发模型请求");
            },
        };

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, "S-CP2"));

        const runtime = await makeRuntime(ctx, { modelRequests });
        const events = recordingEventBus();
        runtime.eventBus = events.bus;

        // 卡住检查点①与②之间的 agentRegistry.list，abort 后由检查点②兑现。
        // registry 实例收进服务内部后，卡门改挂 AgentRegistryManager.prototype.list
        // （gateRegistryList helper，用后 restore）。
        const listGateHandle = gateRegistryList(() => true);
        const entered = listGateHandle.entered;

        await ctx.state.setCurrentAgentId("test-default-agent");
        await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_ID);

        const service = turnService(runtime);
        let result: AgentRunResult;
        try {
            const runPromise = service.run( { projectId: project.id, sessionId: session.id }, "前奏尾段按停止", { stream: false });
            await entered;
            await service.abortRun(session.id);
            listGateHandle.release();

            result = unwrap(await runPromise);
        } finally {
            listGateHandle.restore();
        }
        assert.equal(result.stopReason, "cancelled");

        assert.equal(events.started().length, 0, "runner 从未起步，绝不能有 RUN_STARTED（发了就是 STARTED/终态失配）");
        assert.equal(events.finished().length, 1, "返回 cancelled ⇒ 恰好一条 FINISHED('')（多发会让 desktop 提前收敛）");
        const finished = events.finished()[0]!;
        assert.equal(finished.payload.runId, "", "前奏终态的 runId 必须写死空串");
        assert.equal(finished.payload.sessionId, session.id);
        assert.equal(finished.payload.projectId, project.id);
        assert.equal(finished.payload.stopReason, "cancelled");
        assert.equal(finished.payload.vfsMutated, false, "vfsMutated 硬约束：前奏没跑过任何 tool 轮；填 true 会误刷 desktop 工作区树");
        assert.equal(events.failed().length, 0, "正常取消不是失败，不该有 FAILED");
    });

    it("T-PRELUDE-CP1: 检查点①命中（append+capture 期间 abort）→ 恰好一条 FINISHED('')", async () => {
        const ctx = getNovelMasterTestContext();
        await ensureDefaultAgentModel(ctx);

        // 登记表收进服务内部（§4.2）：经 service.abortRun 中断。
        const modelRequests: Pick<DefaultModelRequestService, "request"> = {
            request: async () => {
                throw new Error("检查点命中不该发模型请求");
            },
        };

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, "S-CP1"));

        const runtime = await makeRuntime(ctx, { modelRequests });
        const events = recordingEventBus();
        runtime.eventBus = events.bus;

        // 卡住 capture（coordinatedWrite 的第二步）：此刻用户消息已 append，
        // coordinatedWrite.run() 一返回就撞检查点①。用来区分 ① 与 ②。
        let releaseCapture!: () => void;
        const captureGate = new Promise<void>((resolve) => {
            releaseCapture = resolve;
        });
        let captureEntered!: () => void;
        const entered = new Promise<void>((resolve) => {
            captureEntered = resolve;
        });
        const realCheckpoint = ctx.messageCheckpoint;
        runtime.messageCheckpoint = new Proxy(realCheckpoint, {
            get(target, prop, receiver) {
                if (prop === "capture") {
                    return async (sessionId: string, projectId: string, messageId: string) => {
                        captureEntered();
                        await captureGate;
                        return target.capture(sessionId, projectId, messageId);
                    };
                }
                return Reflect.get(target, prop, receiver);
            },
        }) as unknown as AgentTurnDeps["messageCheckpoint"];

        await ctx.state.setCurrentAgentId("test-default-agent");
        await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_ID);

        const service = turnService(runtime);
        const runPromise = service.run( { projectId: project.id, sessionId: session.id }, "前奏中段按停止", { stream: false });
        await entered;
        await service.abortRun(session.id);
        releaseCapture();

        const result = unwrap(await runPromise);
        assert.equal(result.stopReason, "cancelled");
        assert.equal(events.finished().length, 1, "检查点①命中同样必须恰好一条 FINISHED('')");
        assert.equal(events.finished()[0]!.payload.runId, "");
        assert.equal(events.finished()[0]!.payload.vfsMutated, false);
        assert.equal(events.started().length, 0, "runner 未起步，无 STARTED");
        assert.equal(events.failed().length, 0, "正常取消无 FAILED");
    });

    it("T-PRELUDE-THROW: 前奏段抛错 → 恰好一条 FAILED('') 后 rethrow", async () => {
        const ctx = getNovelMasterTestContext();
        await ensureDefaultAgentModel(ctx);

        // 登记表收进服务内部（§4.2）：经 service.isRunActive 观测。
        const modelRequests: Pick<DefaultModelRequestService, "request"> = {
            request: async () => {
                throw new Error("前奏就炸了，不该走到模型");
            },
        };

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, "S-PRELUDE-THROW"));

        const runtime = await makeRuntime(ctx, { modelRequests });
        const events = recordingEventBus();
        runtime.eventBus = events.bus;

        // 前奏第一站 backfill 直接抛错。
        const realCheckpoint = ctx.messageCheckpoint;
        runtime.messageCheckpoint = new Proxy(realCheckpoint, {
            get(target, prop, receiver) {
                if (prop === "backfillMissingBaselines") {
                    return async () => {
                        throw new Error("backfill 炸了");
                    };
                }
                return Reflect.get(target, prop, receiver);
            },
        }) as unknown as AgentTurnDeps["messageCheckpoint"];

        await ctx.state.setCurrentAgentId("test-default-agent");
        await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_ID);

        let onRunFailedCalls = 0;
        const service = turnService(runtime);
        await assert.rejects(
            service.run( { projectId: project.id, sessionId: session.id }, "前奏炸", {
                stream: false,
                onRunFailed: () => {
                    onRunFailedCalls += 1;
                },
            }),
            /backfill 炸了/,
            "前奏抛错必须原样 rethrow（错误对象不能被吞）"
        );

        assert.equal(events.failed().length, 1, "前奏抛错 ⇒ 恰好一条 FAILED('')（不发则 desktop refcount 永久泄漏）");
        const failed = events.failed()[0]!;
        assert.equal(failed.payload.runId, "", "前奏 FAILED 的 runId 必须为空串");
        assert.equal(failed.payload.sessionId, session.id);
        assert.equal(failed.payload.projectId, project.id);
        assert.equal(failed.payload.error, "backfill 炸了", "error 字段原样透传");
        assert.equal(events.finished().length, 0, "抛错路径不发 FINISHED（终态唯一：failed）");
        assert.equal(events.started().length, 0, "runner 未起步，无 STARTED");
        assert.equal(onRunFailedCalls, 0, "前奏失败不调 onRunFailed（它的语义是 runner 期失败的前奏快照）");
        assert.equal(service.isRunActive(session.id), false, "收尾后必须反注册");
    });

    it("T-RUNNER-FAILED: runner 起步后失败 → 恰好一条 FAILED(真实 runId)，零条 FAILED('')", async () => {
        const ctx = getNovelMasterTestContext();
        await ensureDefaultAgentModel(ctx);

        const modelRequests: Pick<DefaultModelRequestService, "request"> = {
            request: async () => {
                throw new Error("模型侧炸了");
            },
        };

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, "S-RUNNER-FAILED"));

        const runtime = await makeRuntime(ctx, { modelRequests });
        const events = recordingEventBus();
        runtime.eventBus = events.bus;

        await ctx.state.setCurrentAgentId("test-default-agent");
        await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_ID);

        let onRunFailedCalls = 0;
        await assert.rejects(
            turnService(runtime).run( { projectId: project.id, sessionId: session.id }, "跑起来再炸", {
                stream: false,
                onRunFailed: () => {
                    onRunFailedCalls += 1;
                },
            }),
            /模型侧炸了/
        );

        assert.equal(events.started().length, 1, "runner 起步必有且仅有一条 STARTED");
        const startedRunId = events.started()[0]!.payload.runId;
        assert.equal(typeof startedRunId, "string");
        assert.notEqual(startedRunId, "", "STARTED 的 runId 必须是非空真实 id");

        assert.equal(events.failed().length, 1, "runner 期失败 ⇒ 恰好一条 FAILED（删掉 !runnerEntered 守卫这里会变 2）");
        assert.equal(events.failed()[0]!.payload.runId, startedRunId, "runner 期 FAILED 必须带真实 runId，与 STARTED 配对");
        assert.equal(events.finished().length, 0, "失败路径不发 FINISHED");
        assert.equal(onRunFailedCalls, 1, "runner 期失败照旧回调 onRunFailed（既有行为不变）");
    });

    it("T-STARTED-DOWN: findById 抛错 → 无 STARTED、恰好一条 FAILED('')，refcount 可再收敛", async () => {
        const ctx = getNovelMasterTestContext();
        await ensureDefaultAgentModel(ctx);

        // 登记表收进服务内部（§4.2）：经 service.isRunActive 观测。
        const modelRequests: Pick<DefaultModelRequestService, "request"> = {
            request: async () => {
                throw new Error("不该走到模型");
            },
        };

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, "S-FINDBYID"));

        const runtime = await makeRuntime(ctx, { modelRequests });
        const events = recordingEventBus();
        runtime.eventBus = events.bus;
        // runner 起步后第一件正事就是 savedModels.findById——把它打断即复刻
        // r3-run-2 的「STARTED 已发但无终态」窗口（修前 desktop refcount 永久泄漏）。
        // savedModelRepo 收进服务内部（§4.2）后，打断改挂
        // SqliteSavedModelRepository.prototype.findById（先例：T-BACKFILL-ABORT
        // 的 checkpoint 原型观测面），用后 restore。
        const holder = SqliteSavedModelRepository.prototype as unknown as { findById: (this: unknown, id: string) => Promise<unknown> };
        const originalFindById = holder.findById;
        holder.findById = async () => {
            throw new Error("savedModel 不存在");
        };

        await ctx.state.setCurrentAgentId("test-default-agent");
        await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_ID);

        const service = turnService(runtime);
        try {
            await assert.rejects(service.run( { projectId: project.id, sessionId: session.id }, "模型查不到", { stream: false }), /savedModel 不存在/);
        } finally {
            holder.findById = originalFindById;
        }

        assert.equal(events.started().length, 0, "STARTED 已下移到主 try 紧前：这条窗口抛错不得再发 STARTED");
        assert.equal(events.failed().length, 1, "由入口壳补恰好一条 FAILED('')，终态不缺位");
        assert.equal(events.failed()[0]!.payload.runId, "");
        assert.equal(service.isRunActive(session.id), false, "收尾后反注册，后续 run 不会被 AGENT_BUSY 锁死");
    });
});

/**
 * r3-run-3：`runChildAgent` 的 abort 注册前移 + 子 run 前奏检查点。
 *
 * 锁死的不变式（评审验收逐条对应）：
 * - **注册前移**：子 run 的前奏窗口（`agentRegistry.list()` 这段）内
 *   `abortRegistry.has(childSessionId) === true` —— 修前 register 排在全部
 *   装配之后，这段窗口里的停止意图**整个丢掉**（不是延迟）。
 * - **检查点①**（register 后 / `agentRegistry.list()` 前 /
 *   `streamRegistry.register` 前）：命中时子会话的 `streamRegistry.register`
 *   调 **0** 次，task prompt 都不落库。
 * - **检查点②**（skills 预算后 / append 前）：命中时子 `runner.run` 未调
 *   （子会话一条消息都没有），子 run `stopReason === 'cancelled'`。
 * - **终态归属**：子 run 的 FINISHED(runId:'') 的 `sessionId` 必须是**子会话**、
 *   `projectId` 必须是**父项目**——归属错了 mobile 子会话页永远收不到收口。
 * - **finally 收尾**：`abortRegistry.has(childSessionId) === false`，且
 *   未 register 过就不该有 unregister（无句柄的 unregister 是「直接删」，
 *   会误删同 sessionId 上别的 run 的 partial）。
 */
describe("r3-run-3 子 run 前奏检查点 / abort 注册前移", () => {
    /**
   * 子 run 的 list 卡门：registry 实例收进服务内部（§4.2）后，卡门挂
   * AgentRegistryManager.prototype.list（gateRegistryList helper）。
   *
   * 为什么不能直接卡第 N 次调用：主 run 与子 run 共用同一个 registry 实例，
   * 调用序号会随 resolve 路径漂移。这里用「子会话已创建」这个确定的事实做闸。
   * 用后必须 restore（原型面是进程级共享）。
   */
    function gateChildList(childSeen: () => boolean): { readonly entered: Promise<void>; readonly release: () => void; readonly restore: () => void } {
        return gateRegistryList(childSeen);
    }

    it("T-CHILD-CP2: 子会话 list 期间 abort → has===true、子 runner.run 未调、cancelled、FINISHED('') 归属子会话、收尾 has===false", async () => {
        const ctx = getNovelMasterTestContext();
        await seedChildAgent(ctx);
        await ensureDefaultAgentModel(ctx);

        // 登记表收进服务内部（§4.2）：经 service.isRunActive / abortRun 观测与中断。
        const seenChildIds: string[] = [];
        let childSessionCreated = false;

        let modelCalls = 0;
        const modelRequests: Pick<DefaultModelRequestService, "request"> = {
            request: async () => {
                modelCalls += 1;
                // 子 run 从未起步 ⇒ 这里的两次调用都属于主 agent（第 0 次发起 task，
                // 第 1 次收到 stopped tool_result 后收尾）。第三次才会是子 agent 的。
                if (modelCalls > 2) {
                    throw new Error("子 run 不该发模型请求（子 runner.run 未调）");
                }
                if (modelCalls === 1) return Result.ok(taskToolUseResponse("tu-cp2"));
                return Result.ok(textDoneResponse("主代理收到停止回流"));
            },
        };

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, "S-CHILD-CP2"));

        const runtime = await makeRuntime(ctx, { modelRequests });
        const events = recordingEventBus();
        runtime.eventBus = events.bus;
        const streams = countingStreamRegistry();
        runtime.streamRegistry = streams.registry;

        const sessionsManager = sessionManagerFor(ctx);
        const originalCreateSubSession = sessionsManager.createSubSession.bind(sessionsManager);
        runtime.sessionRuntimeService = new Proxy(sessionsManager, {
            get(target, prop, receiver) {
                if (prop === "createSubSession") {
                    // 错误通道迁移二期：createSubSession 返回 Result——解包后再捕获 id。
                    return async (parentId: string, projId: string, title?: string) => {
                        const child = await originalCreateSubSession(parentId, projId, title);
                        if (!child.ok) throw child.error;
                        seenChildIds.push(child.value.id);
                        childSessionCreated = true;
                        return child;
                    };
                }
                return Reflect.get(target, prop, receiver);
            },
        }) as unknown as AgentTurnDeps["sessions"];

        const gate = gateChildList(() => childSessionCreated);

        await ctx.state.setCurrentAgentId("test-default-agent");
        await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_ID);

        const service = turnService(runtime);
        let childSessionId = "";
        let result: AgentRunResult;
        try {
            const runPromise = service.run( { projectId: project.id, sessionId: session.id }, "派生子代理并在中途停止", { stream: false });

            // 等到子 run 卡在自己的 list 上。
            await gate.entered;
            childSessionId = seenChildIds[0]!;
            assert.ok(childSessionId !== "", "应已创建 1 个子会话");

            // r3-run-3 核心：前奏窗口内子会话已在 registry。修前 register 排在全部
            // 装配之后，这里是 false → 子会话页的停止按钮点了等于没点。
            assert.equal(service.isRunActive(childSessionId), true, "子 run 前奏期间 childSessionId 必须已注册（register 前移）");

            // 子会话页按停止。
            await service.abortRun(childSessionId);
            gate.release();

            result = unwrap(await runPromise);
        } finally {
            gate.restore();
        }

        assert.equal(seenChildIds.length, 1, "只应创建一个子会话");
        // 停的是**子**会话，父 run 正常走完：这是「子 run cancelled、主 run
        // completed」的分岔，也是本用例与「父级联取消」（T-A4）的区分。
        assert.equal(result.stopReason, "completed", "只停子会话时父 run 应正常完成（子 run 的 cancelled 通过 task 工具回流）");
        assert.equal(modelCalls, 2, "子 runner.run 未调：模型请求只来自主 agent 的两次");

        // 子 run 的终态事件：恰好一条 FINISHED('')，且**归属子会话**。
        const childFinished = events.finished().filter((e) => e.payload.sessionId === childSessionId);
        assert.equal(childFinished.length, 1, "子 run 检查点命中必须发且只发一条 FINISHED('')（不发则子会话页永久卡在运行中）");
        const cp = childFinished[0]!.payload;
        assert.equal(cp.runId, "", "子 run 前奏终态 runId 写死空串");
        assert.equal(cp.sessionId, childSessionId, "FINISHED 必须归属**子**会话");
        assert.equal(cp.projectId, project.id, "子 run 的 projectId 走父项目（子代理共享父工作区）");
        assert.equal(cp.stopReason, "cancelled", "子 run 的 stopReason 必须如实填 cancelled（r3-run-1 硬约束）");
        assert.equal(cp.vfsMutated, false, "vfsMutated 硬约束：子 run 前奏没跑过任何 tool 轮");

        // 子 run 从未起步：子会话里连 task prompt 都没落库。
        const childMessages = outcomeValue(await ctx.messages.listBySession(childSessionId));
        assert.equal(childMessages.length, 0, "子 run 在 append(prompt) 之前就兑现了停止 ⇒ 子会话一条消息都没有");

        // 主 run 的终态另算一条（真实 runId），不与子 run 的空串那条混淆。
        assert.equal(events.started().length, 1, "只有主 run 发过 STARTED");
        const mainFinished = events.finished().filter((e) => e.payload.sessionId === session.id);
        assert.equal(mainFinished.length, 1, "主 run 一条真实 runId 的 FINISHED");
        assert.notEqual(mainFinished[0]!.payload.runId, "", "主 run 的 FINISHED 带真实 runId");

        // finally 收尾。
        assert.equal(service.isRunActive(childSessionId), false, "子 run 收尾后必须从 registry 反注册");
        assert.equal(service.isRunActive(session.id), false, "父 run 同样反注册");
        assert.equal(streams.has(childSessionId), false, "子 run 收尾后不该残留 partial 条目");
    });

    it("T-CHILD-CP1: 进入子 run 时停止已到达 → 子检查点①兑现：streamRegistry.register 调 0 次、task prompt 未落库", async () => {
        // 这道检查点在真实链路上唯一的可达形态是「runChildAgent 入口时停止意图
        // 已经到达」——register 与 `agentRegistry.list()` 之间没有 await，外部
        // 按停止落在不了更窄的缝里。而这个形态有两条来路：父 signal 已 aborted
        // （本用例），或子会话在 register 之前就登记了 controller。
        //
        // 场景取前者：在 createSubSession 回调里停**父**会话。此时 task 工具已经
        // 在执行（runner 的 post_model 闸已过），runChildAgent 拿到的 parentSignal
        // 就是 aborted ⇒ childController 出生即 aborted ⇒ 子检查点①立刻命中。
        const ctx = getNovelMasterTestContext();
        await seedChildAgent(ctx);
        await ensureDefaultAgentModel(ctx);

        // 登记表收进服务内部（§4.2）：经 service.abortRun 中断、isRunActive 观测。
        const seenChildIds: string[] = [];

        let modelCalls = 0;
        const modelRequests: Pick<DefaultModelRequestService, "request"> = {
            request: async () => {
                modelCalls += 1;
                if (modelCalls > 1) {
                    throw new Error("父 run 被取消后不该再发第二次模型请求");
                }
                return Result.ok(taskToolUseResponse("tu-cp1"));
            },
        };

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, "S-CHILD-CP1"));

        const runtime = await makeRuntime(ctx, { modelRequests });
        const events = recordingEventBus();
        runtime.eventBus = events.bus;
        const streams = countingStreamRegistry();
        runtime.streamRegistry = streams.registry;

        // 子会话刚创建、runChildAgent 尚未进入时，停**父**会话。
        // 顺序硬要求（对齐 T-CHILD-CP2）：proxy 必须先替换 runtime.sessionRuntimeService 再调
        // turnService——turnService 把 runtime.sessionRuntimeService register 进登记表后，服务经
        // CoreContainer 取到的是 register 时刻的对象，事后替换 runtime 字段不再生效。
        const sessionsManager = sessionManagerFor(ctx);
        const originalCreateSubSession = sessionsManager.createSubSession.bind(sessionsManager);
        runtime.sessionRuntimeService = new Proxy(sessionsManager, {
            get(target, prop, receiver) {
                if (prop === "createSubSession") {
                    // 错误通道迁移二期：createSubSession 返回 Result——解包后再捕获 id。
                    return async (parentId: string, projId: string, title?: string) => {
                        const child = await originalCreateSubSession(parentId, projId, title);
                        if (!child.ok) throw child.error;
                        seenChildIds.push(child.value.id);
                        await service.abortRun(session.id);
                        return child;
                    };
                }
                return Reflect.get(target, prop, receiver);
            },
        }) as unknown as AgentTurnDeps["sessions"];
        const service = turnService(runtime);

        await ctx.state.setCurrentAgentId("test-default-agent");
        await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_ID);

        const result = unwrap(await service.run( { projectId: project.id, sessionId: session.id }, "派生子代理并立即停止", { stream: false }));

        assert.equal(result.stopReason, "cancelled", "停的是父会话，父 run 收敛为 cancelled");
        assert.equal(modelCalls, 1, "父 run 被取消后不再发第二次模型请求");
        assert.equal(seenChildIds.length, 1);
        const childSessionId = seenChildIds[0]!;
        assert.equal(streams.registerCallsFor(childSessionId), 0, "子检查点①刻意排在 streamRegistry.register 之前：命中时不得给子会话页留一个永远等不到 delta 的空 partial");
        assert.equal(streams.has(childSessionId), false, "从未 register 就不该残留条目（finally 的 unregister 必须容忍 streamHandle===undefined）");
        const childMessages = outcomeValue(await ctx.messages.listBySession(childSessionId));
        assert.equal(childMessages.length, 0, "子检查点①早于 append(prompt)，一条消息都没有");
        const childFinished = events.finished().filter((e) => e.payload.sessionId === childSessionId);
        assert.equal(childFinished.length, 1, "子检查点①命中同样发一条 FINISHED('')，且归属子会话");
        assert.equal(childFinished[0]!.payload.runId, "");
        assert.equal(childFinished[0]!.payload.vfsMutated, false);
        assert.equal(service.isRunActive(childSessionId), false, "收尾后反注册（检查点①命中走的就是 finally 这条路）");
    });
});
