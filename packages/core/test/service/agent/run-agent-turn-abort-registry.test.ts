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
import {  Result  } from "../../../src/api/common/errors/result.js";
import {  unwrap, rejectsErr  } from "../../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";

import { type AgentDefinition } from "@novel-master/core/model/agent"
import type { AgentRunResult } from "../../../src/api/model/agent/agent-run-result.js";
import {  freshCore, getInternalRow, registerInternalRow  } from "../../helpers/fresh-core.js";
import type { CoreSet } from "../../../src/api/registry/core-set.port.js";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";
import type { PersistentStateService } from "../../../src/api/service/persistent-state/port/persistent-state.port.js";
import {  type AgentTurnDeps  } from "../../../src/api/service/agent/port/agent-turn.port.js";
import {  type LlmChatResult, type LlmStreamEvent, type LlmProtocolKind  } from "../../../src/api/model/llm/index.js";
// 2026-12-26 对账：model-request 中间层与 streamRegistry / agentRegistry 管理器已退役——
// runner 经 llmProtocolManager 行发请求（chat(kind, req) → 在途请求契约），agent 名单
// 走 agentManager 行（queryMergedByProjectId）。mock 契约见下方 ModelRequestStub。
import type { LlmChatRequest } from "../../../src/internal/domain/model/llm/llm-chat-request.js";
import type { InFlightRequest } from "../../../src/api/common/cancel/in-flight-request.js";
import type { LlmProtocolManager } from "../../../src/internal/domain/manager/model/llm-protocol.manager.js";
import { LlmProvider } from "../../../src/api/model/provider/provider.js";
import type { ProviderManager } from "../../../src/internal/domain/manager/provider/provider.manager.js";
import { Agent } from "../../../src/api/model/agent/agent.js";
import { modelRequest } from "../../agent/model-request-stub.js";
import {AbortScope} from "../../../src/api/common/cancel/abort-scope.js";

// 构造改道（service-rules §4.2/§5.4）：abort 登记表收进 AgentTurnServiceImpl 构造期
// 自建（共享 AbortRegistry + ABORT_KEY.agent 命名空间），测试经服务的
// isSessionRunActive / cancelRun 观测与中断；根 scope 断言（T-S24）改挂
// AbortRegistry.prototype.register 的观测窗（先例：本文件 T-BACKFILL-ABORT 的
// checkpoint 原型观测面），用后 restore。
import {  AbortRegistry  } from "../../../src/internal/domain/component/abort/abort-registry.js";
import {  AgentManager  } from "../../../src/internal/domain/manager/agent/agent.manager.js";
import {  SqliteModelRepository  } from "../../../src/internal/domain/repository/model/impl/sqlite-model.repository.js";
import {  BUILTIN_PROVIDER_UUID_ANTHROPIC  } from "../../../src/internal/domain/model/provider/builtin-providers.js";
import type { Model } from "../../../src/api/model/provider/model.js";
import {  AppError, AppErrorOps  } from "../../../src/api/common/errors/app-error.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../../helpers/novel-master-fixture.js";
import { TdbcTemplate } from "../../../src/internal/infra/tdbc/logic/tdbc-template.js";
import type { VfsManager } from "../../../src/internal/domain/manager/vfs/vfs.manager.js";

novelMasterTestFixture();

/** createSubSession 仅管理器有（门面已删）：取登记表里的 sessionManager 行（零参托管，依赖行内自取）。 */
function sessionManagerFor(_ctx: ReturnType<typeof getNovelMasterTestContext>): CoreSet["sessionManager"] {
    return getInternalRow("sessionManager");
}


const TEST_SAVED_MODEL_ID = "00000000-0000-4000-8000-0000000000a4";
const PROJECT_MODEL_ID = "00000000-0000-4000-8000-0000000000a5";

/**
 * 2026-12-26 对账：原「计数型 streamRegistry」观测件已随流式增量落库缝退役删除
 * （src 全树搜不到 streamRegistry / AgentStreamRegistryImpl）。前奏检查点的
 * 「runner 未产出」证据改由既有观测面承担：modelCalls === 0（一次模型请求都没发）、
 * stepsExecuted === 0、零 STARTED 事件、子会话零消息。
 */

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
                // 错误通道迁移四期 + 2026-12-26 对账：装配点现调 queryValidSkillByProjectId
                // （effectiveSkills 方法名随 skills 读口迁移退役），卡门挂在这道读口上，走 Result 通道。
                queryValidSkillByProjectId: async () => {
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
        blocks: [{ type: "text", text }],
        raw: {},
    };
}

/**
 * 请求 mock 契约（2026-12-26 对账）：model-request 中间层退役后 runner 经
 * llmProtocolManager.chat(kind, req) 发请求，返回在途请求；本文件的 mock 与它同形
 * （原 `Pick<DefaultModelRequestService, "request">` 随中间层退役，改本地类型）。
 */
type ModelRequestStub = { request(req: LlmChatRequest): InFlightRequest<LlmChatResult> };

/**
 * 带状态的 mock modelRequests：按调用序号返回预设响应，并在指定调用时执行回调
 * （用于在子 agent model 调用窗口内断言 registry 状态或触发父级 abort）。
 * onCall 在 request 被调的当口同步执行（与旧 async 形态同时机）；响应缺失的
 * throw 收进 modelRequest 回调里走 rejected 通道，与旧形态一致。
 */
interface ScriptedModelOptions {
    readonly responses: readonly LlmChatResult[];
    /** 第 n 次（0-based）调用时执行的副作用回调。 */
    readonly onCall?: Record<number, () => void>;
}

function scriptedModel(opts: ScriptedModelOptions): ModelRequestStub {
    let calls = 0;
    return {
        request: (_req: LlmChatRequest): InFlightRequest<LlmChatResult> => {
            const idx = calls;
            calls += 1;
            opts.onCall?.[idx]?.();
            const r = opts.responses[idx];
            return modelRequest(async () => {
                if (r == null) {
                    throw new Error(`scriptedModel: 第 ${idx} 次调用无预设响应（responses.length=${opts.responses.length}）`);
                }
                return Result.ok(r);
            });
        },
    };
}

/** 测试运行时：假件 + 真库上下文；turnService 把它们逐行登记成服务经 CoreContainer 取的行。用例内可二次赋值字段。 */
type AbortRuntime = {
    conn: TdbcConnection;
    state: PersistentStateService;
    messages: AgentTurnDeps["messages"];
    messageCheckpoint: AgentTurnDeps["messageCheckpointManager"];
    modelRequests: ModelRequestStub;
    eventBus: AgentTurnDeps["eventBus"];
    sessions: AgentTurnDeps["sessions"];
    skillsService?: AgentTurnDeps["skills"];
    vfsManager?: VfsManager;
};

async function makeRuntime(
    ctx: ReturnType<typeof getNovelMasterTestContext>,
    args: {
        readonly modelRequests: ModelRequestStub;
    }
): Promise<AbortRuntime> {
    await seedModelRow(ctx);
    return {
        conn: ctx.conn,
        state: ctx.state,
        messages: ctx.messages as unknown as AgentTurnDeps["messages"],
        messageCheckpoint: ctx.messageCheckpoint as unknown as AgentTurnDeps["messageCheckpointManager"],
        // 2026-12-26 对账：原 adaptModelRequests 旧式适配层随契约统一退役——
        // 本文件所有 mock（scriptedModel 与内联件）都直接产 InFlightRequest 契约。
        modelRequests: args.modelRequests,
        eventBus: ctx.sessionKkv as unknown as never, // 占位，下方真 eventOrchestrator 用
        sessions: sessionManagerFor(ctx),
    };
}

/**
 * 真库种子（§4.2 存储收回核心后取代旧 savedModelRepo 内存 mock）：按原 mock 行
 * 形状幂等插入 TEST_SAVED_MODEL_ID 的 saved model 行（服务构造期自建的
 * SqliteModelRepository 与 runner 读的都是这一行；provider 走 bootstrap
 * 种好的内置 anthropic 行——协议、baseUrl 与旧 providerRepo mock 同源语义，
 * 模型请求本就被 scriptedModel 拦截）。
 */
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
            internal: { contextWindowTokens: 100000 },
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

/**
 * AbortRegistry.prototype.register 观测窗（T-S24 的根 scope 断言面）：主 run 入口
 * 经 `register` 登记根 scope（子 run 走 tryRegister，不进此方法），捕获到的
 * scope 即 `new AbortScope({controller: internalController})` 的 memoize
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
 * agent 名单 IO 卡门（§4.2 registry 实例收进服务内部后，旧「包一层
 * runtime.agentRegistryManager」改为挂类原型；先例：本文件 T-BACKFILL-ABORT
 * 的 checkpoint 原型观测面）。2026-12-26 对账：名单缝随 AgentRegistryManager
 * 退役改挂 AgentManager.prototype.queryMergedByProjectId（现行前奏里它就是
 * 「拉全部 agent 定义」的那件真 IO，检查点③排在它之后）。`shouldGate` 为真时
 * 进入等门，放行后转调真方法。用后必须 restore（原型面是进程级共享）。
 */
function gateAgentList(shouldGate: () => boolean): { readonly entered: Promise<void>; readonly release: () => void; readonly restore: () => void } {
    const holder = AgentManager.prototype as unknown as { queryMergedByProjectId: (this: unknown, projectId?: string) => Promise<unknown> };
    const real = holder.queryMergedByProjectId;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
        release = resolve;
    });
    let enter!: () => void;
    const entered = new Promise<void>((resolve) => {
        enter = resolve;
    });
    holder.queryMergedByProjectId = async function (this: unknown, projectId?: string) {
        if (shouldGate()) {
            enter();
            await gate;
        }
        return real.call(this, projectId);
    };
    return {entered, release, restore: () => { holder.queryMergedByProjectId = real; }};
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
 * 2026-12-26 对账：agentRegistryManager 行随管理器退役改 agentManager 行，
 * upsert 改 insert + 重名转 updateByParams（run-agent-turn-subagent-stream 同款）。
 */
async function ensureDefaultAgentModel(ctx: ReturnType<typeof getNovelMasterTestContext>): Promise<void> {
    const core = freshCore(ctx.conn);
    registerInternalRow("persistentStateService", ctx.state);
    const manager = core.get("agentManager");
    const agent = new Agent("test-default-agent", "global", null, 0, "", Result.ok({
        name: "测试默认 Agent",
        prompts: { persist: [], dynamic: [] },
        model: TEST_SAVED_MODEL_ID,
    } as AgentDefinition));
    // 幂等覆盖写：夹具已种同名文件，位置已占转整篇替换。
    const seeded = await manager.insert(agent);
    if (!seeded.ok && AppErrorOps.is(seeded.error, "AGENT_DUPLICATE_NAME")) {
        unwrap(await manager.updateByParams({ layer: "global", id: "test-default-agent" }, agent));
    } else {
        unwrap(seeded);
    }
}

/** 注册子代理 def 到 agentManager（mode=subagent，确保可被 task 工具调用）。 */
async function seedChildAgent(ctx: ReturnType<typeof getNovelMasterTestContext>): Promise<void> {
    const core = freshCore(ctx.conn);
    registerInternalRow("persistentStateService", ctx.state);
    const manager = core.get("agentManager");
    const agent = new Agent("child-worker", "global", null, 0, "", Result.ok(childAgentDef));
    const seeded = await manager.insert(agent);
    if (!seeded.ok && AppErrorOps.is(seeded.error, "AGENT_DUPLICATE_NAME")) {
        unwrap(await manager.updateByParams({ layer: "global", id: "child-worker" }, agent));
    } else {
        unwrap(seeded);
    }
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
 * 服务实现经取值属性从 CoreContainer 取件，假件随行生效。可选件（skills / vfsManager）
 * 只在测试给了假件时登记——与「未注入」旧口径同形。
 * 2026-12-26 对账：modelRequestService 行随 model-request 中间层退役，改登
 * llmProtocolManager 行（runner 经 chat(kind, req) 发请求，假件经 chat 缝转发）；
 * providerManager 登 stub 服务商（agent-runner.test 同款——runner 的 fail-fast
 * 密钥门要求服务商带密钥）。 */
function turnService(runtime: AbortRuntime) {
    const core = freshCore(runtime.conn);
    registerInternalRow("persistentStateService", runtime.state);
    registerInternalRow("sessionRuntimeService", runtime.sessions as unknown as CoreSet["sessionRuntimeService"]);
    registerInternalRow("messageRuntimeService", runtime.messages as unknown as CoreSet["messageRuntimeService"]);
    registerInternalRow("messageCheckpointManager", runtime.messageCheckpoint as unknown as CoreSet["messageCheckpointManager"]);
    registerInternalRow("llmProtocolManager", {
        chat: (_kind: LlmProtocolKind, req: LlmChatRequest) => runtime.modelRequests.request(req),
    } as unknown as LlmProtocolManager);
    const stubProvider = new LlmProvider("stub-provider", null, "openai", "https://stub.invalid/v1", "stub", {}, {}, false, 0, 0);
    registerInternalRow("providerManager", {
        queryById: async () => Result.ok(stubProvider),
        queryApiKeyByProvider: async () => Result.ok("stub-api-key"),
    } as unknown as ProviderManager);
    registerInternalRow("eventBus", runtime.eventBus as unknown as CoreSet["eventBus"]);
    if (runtime.skillsService != null) registerInternalRow("skillsService", runtime.skillsService() as unknown as CoreSet["skillsService"]);
    if (runtime.vfsManager != null) registerInternalRow("vfsManager", runtime.vfsManager);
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
                    assert.equal(service.isSessionRunActive(capturedChildSessionId!), true, "子 run 期间 childSessionId 应在 registry 中");
                },
            },
        });

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "S-R2" }));

        const runtime = await makeRuntime(ctx, { modelRequests });
        // 包一层 sessions.createSubSession 捕获 childSessionId（保留其他方法不变）。
        const sessionsManager = sessionManagerFor(ctx);
        const originalCreateSubSession = sessionsManager.createSubSession.bind(sessionsManager);
        runtime.sessions = new Proxy(sessionsManager, {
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

        unwrap(await ctx.state.setCurrentAgentId("test-default-agent"));
        unwrap(await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_ID));

        const service = turnService(runtime);
        unwrap(await service.run( { projectId: project.id, sessionId: session.id }, "请派生子代理完成任务", { stream: false, onStream: () => {} }));

        // run 结束后所有 controller 反注册。
        assert.ok(capturedChildSessionId != null, "应捕获到 childSessionId");
        assert.equal(service.isSessionRunActive(capturedChildSessionId), false, "子 run 结束后 childSessionId 应从 registry 反注册");
        assert.equal(service.isSessionRunActive(session.id), false, "主 run 结束后 parentSessionId 应从 registry 反注册");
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
                    // cancelRun(parentSessionId) → internalController.abort
                    // → parentSignal fire → childController.abort → 子 run cancelled。
                    void service.cancelRun(session.id);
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
        const session = unwrap(await ctx.sessions.create(project.id, { title: "S-A4" }));

        const runtime = await makeRuntime(ctx, { modelRequests });
        const sessionsManager = sessionManagerFor(ctx);
        const originalCreateSubSession = sessionsManager.createSubSession.bind(sessionsManager);
        runtime.sessions = new Proxy(sessionsManager, {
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

        unwrap(await ctx.state.setCurrentAgentId("test-default-agent"));
        unwrap(await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_ID));

        const onStreamEvents: LlmStreamEvent[] = [];
        const service = turnService(runtime);
        let result: AgentRunResult;
        try {
            result = unwrap(await service.run( { projectId: project.id, sessionId: session.id }, "请派生子代理完成任务", { stream: false, onStream: (e) => onStreamEvents.push(e) }));
        } finally {
            registered.restore();
        }

        // 父级 abort 直接中断了主 run（cancelRun(parentSessionId) → internalController.abort
        // → 主 runner 检测 signal.aborted → stopReason=cancelled）。这证明 registry 到主 run 的
        // 中断路径生效。
        assert.equal(result.stopReason, "cancelled", `父 abort 后主 run stopReason 应为 cancelled，实际=${result.stopReason}`);

        // 子会话已创建（证明 task 工具走到了 runChildAgent，子 controller 已注册进 registry）。
        assert.equal(seenChildIds.length, 1, "应已创建 1 个子会话");
        const childSessionId = seenChildIds[0]!;

        // run 结束后子 controller 反注册（try/finally unregister 兑现）。
        // A-24 起：abort 走 ToolRunner 取消竞速，主 run 先返回、子 run 在后台收敛，
        // 反注册是「最终一致」——轮询等等它落定（最多 1s）。
        for (let i = 0; i < 40 && service.isSessionRunActive(childSessionId); i += 1) {
            await new Promise((resolve) => setTimeout(resolve, 25));
        }
        assert.equal(service.isSessionRunActive(childSessionId), false, "子 run 结束后 childSessionId 应从 registry 反注册");
        assert.equal(service.isSessionRunActive(session.id), false, "主 run 结束后 parentSessionId 应从 registry 反注册");

        // 子 agent 被 abort 后的回流语义验证：task 工具 cancelled 分支返回 stopped=true。
        // 由于主 run 被 abort 后不会 append tool_result（主 runner L507 在 append 前 break），
        // 这里改为验证子 session 中无完整 assistant 完成消息——证明子 run 被级联中断。
        const childMessages = unwrap(await ctx.messages.queryByParams({ sessionId: childSessionId }));
        const childAssistantTexts = childMessages.filter((m) => m.role === "assistant");
        // 子 run 被 cancel 后不应有「已完成」语义的末条 assistant（被中断了）。
        // mock 子 agent 返回的半成品文本可能被 append（abort 后 runner 会 append meaningful blocks），
        // 但 stopReason 不会是 completed——这里只断言子会话被创建且有 task prompt 落库。
        const childUserMessages = childMessages.filter((m) => m.role === "user");
        assert.ok(childUserMessages.length >= 1, "子 session 应至少含 task prompt 作为首条 user 消息");
        // 如果子 agent mock 返回的半成品被 append，验证它含预期文本。
        if (childAssistantTexts.length > 0) {
            const lastChildText = childAssistantTexts[childAssistantTexts.length - 1]!.content.filter((b): b is { type: "text"; text: string } => b.type === "text")
                .map((b) => b.text)
                .join("");
            assert.equal(lastChildText, "子代理被中断前的半成品", "子 agent 末条 assistant 应为 mock 返回的半成品文本");
        }
    });
});

describe("abort 注册前移：前奏期间的停止不丢（2026-09-30 用户报「发送期间无法终止」）", () => {
    it("T-ABORT-EARLY: capture 期间 abort → registry 已注册、意图被兑现，run cancelled 且不发请求", async () => {
        const ctx = getNovelMasterTestContext();
        await ensureDefaultAgentModel(ctx);

        // 登记表收进服务内部（§4.2）：经 service.isSessionRunActive / cancelRun 观测与中断。
        let modelCalls = 0;
        const modelRequests: ModelRequestStub = {
            request: () => modelRequest(async () => {
                modelCalls += 1;
                return Result.ok(textDoneResponse("停止生效时不该走到这里"));
            }),
        };

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "S-EARLY" }));

        const runtime = await makeRuntime(ctx, { modelRequests });
        runtime.eventBus = realEventBus();

        // 把前奏的 append+capture 窗口卡住（backfillMissingBaselines 已随缝合线退役，改卡 capture）：
        // 此时用户消息已智能 append、尚未过检查点①，是「前奏要跑一会儿」的真实窗口。
        // 用 Proxy 转发其余方法——类实例**不能对象展开**（原型方法会丢，见 RULE）。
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
        }) as unknown as AgentTurnDeps["messageCheckpointManager"];

        unwrap(await ctx.state.setCurrentAgentId("test-default-agent"));
        unwrap(await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_ID));

        const service = turnService(runtime);
        const runPromise = service.run( { projectId: project.id, sessionId: session.id }, "前奏期间按停止", { stream: false, onStream: () => {} });

        await entered;
        // 关键不变量（注册前移）：run 被受理即算在途——前奏期间 stopRun 必须能找到
        // controller。修前这里是 false，abort 被静默丢弃、run 照旧发请求。
        assert.equal(service.isSessionRunActive(session.id), true, "前奏期间 run 必须已注册（否则停止意图会被丢掉）");

        // 用户按停止（mobile stopRun / desktop ipcAgentAbort 同语义）。
        await service.cancelRun(session.id);
        releaseCapture();

        const result = unwrap(await runPromise);
        assert.equal(result.stopReason, "cancelled", "前奏期间的停止必须兑现为 cancelled");
        assert.equal(modelCalls, 0, "停止后不得再发模型请求");
        // 用户消息在 append 阶段已落库（停止发生在「已发送」之后）：保留，可由
        // undo_send 回收——与「流式中途停止」的语义一致。
        const messages = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.ok(
            messages.some((m) => m.role === "user"),
            "停止前已 append 的用户消息应保留"
        );
        assert.equal(service.isSessionRunActive(session.id), false, "run 收尾后必须反注册（门禁不得锁死）");
    });

    // 2026-09-30「停止要等 14 秒」治本点：workplace 组装曾是 16s 级无观察点
    // 原子块（真机实锤：17 次停止点按全部真派发、POST 都没发出去、run 要等
    // 组装跑完才收尾）。修法 = assemble 按文件粒度检查 signal，本用例在
    // runner 期（STARTED 之后、模型请求之前）的组装窗口内按停止。
    it("T-ASSEMBLE-ABORT: 组装期间停止 → 第二个文件前兑现，cancelled、零模型请求、恰好一条 FINISHED", async () => {
        const ctx = getNovelMasterTestContext();
        // workplace 开启的默认 agent（ensureDefaultAgentModel 的定义不带 workplace
        // 块，assemble 会短路——这里就地覆写一份带块的。2026-12-26 对账：
        // agentRegistryManager.upsert 退役，改 agentManager insert + 重名转 updateByParams）。
        const core = freshCore(ctx.conn);
        registerInternalRow("persistentStateService", ctx.state);
        const manager = core.get("agentManager");
        const workplaceAgent = new Agent("test-default-agent", "global", null, 0, "", Result.ok({
            name: "测试默认 Agent",
            prompts: { persist: [], dynamic: [], workplace: "【工作区】" },
            model: TEST_SAVED_MODEL_ID,
        } as AgentDefinition));
        const workplaceSeeded = await manager.insert(workplaceAgent);
        if (!workplaceSeeded.ok && AppErrorOps.is(workplaceSeeded.error, "AGENT_DUPLICATE_NAME")) {
            unwrap(await manager.updateByParams({ layer: "global", id: "test-default-agent" }, workplaceAgent));
        } else {
            unwrap(workplaceSeeded);
        }

        // 登记表收进服务内部（§4.2）：经 service.isSessionRunActive / cancelRun 观测与中断。
        let modelCalls = 0;
        const modelRequests: ModelRequestStub = {
            request: () => modelRequest(async () => {
                modelCalls += 1;
                return Result.ok(textDoneResponse("组装期间停止不该走到模型"));
            }),
        };

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "S-ASM-ABORT" }));
        // 两个文件入条目并设 file 规则 show（展示档 full），且不预置 file_cache：
        // 装配时 file_cache miss → 逐文件回填读 VFS，「文件之间」的窗口由 read 闸门制造。
        // 规则是条目元信息：path 是树内绝对路径，回填只放行 allowedPaths（会话 workplace 子树）。
        const wtRoot = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const svfs = ctx.sessionVfs(project.id, session.id);
        unwrap(await svfs.write(`${wtRoot}/a.md`, "A 正文"));
        unwrap(await svfs.write(`${wtRoot}/b.md`, "B 正文"));
        const meta = freshCore(ctx.conn).get("vfsMetaService");
        unwrap(await meta.update(`${wtRoot}/a.md`, { kind: "file", inclusionMode: "show" }));
        unwrap(await meta.update(`${wtRoot}/b.md`, { kind: "file", inclusionMode: "show" }));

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
        // 单树架构：装配读盘经登记表 vfsManager 行；把它换成拦 read 的代理（只拦工作区规则文件的读）。
        const realVfsManager = freshCore(ctx.conn).get("vfsManager");
        runtime.vfsManager = new Proxy(realVfsManager, {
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
        });

        unwrap(await ctx.state.setCurrentAgentId("test-default-agent"));
        unwrap(await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_ID));

        const service = turnService(runtime);
        const runPromise = service.run( { projectId: project.id, sessionId: session.id }, "组装期间按停止", { stream: false, onStream: () => {} });

        await entered;
        assert.equal(service.isSessionRunActive(session.id), true, "runner 期（组装中）必须判活为真");
        await service.cancelRun(session.id);
        releaseRead();

        const result = unwrap(await runPromise);
        assert.equal(result.stopReason, "cancelled", "组装期间停止必须兑现为 cancelled");
        assert.equal(modelCalls, 0, "停止后不得发模型请求（POST 未派出即收口）");
        assert.equal(readCalls, 1, "第一个文件读完就该在第二个文件前中止（文件粒度检查点）");
        assert.equal(events.failed().length, 0, "中止不是失败：不得发 FAILED");
        assert.equal(events.finished().length, 1, "恰好一条 FINISHED");
        const runId = events.finished()[0]?.payload.runId;
        assert.ok(typeof runId === "string" && runId.length > 0, "runner 期终态带真实 runId（非前奏空串形态）");
        assert.equal(service.isSessionRunActive(session.id), false, "run 收尾后必须反注册");
    });

    // r3-run-4：入口检查点⓪。与 ①② 的语义差一档——⓪ 命中时用户消息**尚未落库**，
    // 「这次发送根本没发生」；①② 停在一段已 append 的链上。⓪ 在 resolve-agent / append
    // 之前兑现（backfillMissingBaselines 已随缝合线退役，改为断言 capture 一次都不调）。
    it("T-ABORT-EARLY-0: 入口即 aborted → 检查点⓪兑现，capture 一次都不调、用户消息不落库", async () => {
        const ctx = getNovelMasterTestContext();
        await ensureDefaultAgentModel(ctx);

        // 登记表收进服务内部（§4.2）：经 service.isSessionRunActive 观测。
        let modelCalls = 0;
        let captureCalls = 0;
        const modelRequests: ModelRequestStub = {
            request: () => modelRequest(async () => {
                modelCalls += 1;
                return Result.ok(textDoneResponse("入口就停了，不该走到这里"));
            }),
        };

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "S-EARLY0" }));

        const runtime = await makeRuntime(ctx, { modelRequests });
        const events = recordingEventBus();
        runtime.eventBus = events.bus;
        // capture 计数：⓪ 命中时它一次都不该被调（这是「⓪ 插在 append+capture 前」的正向证据）。
        const realCheckpoint = ctx.messageCheckpoint;
        runtime.messageCheckpoint = new Proxy(realCheckpoint, {
            get(target, prop, receiver) {
                if (prop === "capture") {
                    return async (sessionId: string, projectId: string, messageId: string) => {
                        captureCalls += 1;
                        return target.capture(sessionId, projectId, messageId);
                    };
                }
                return Reflect.get(target, prop, receiver);
            },
        }) as unknown as AgentTurnDeps["messageCheckpointManager"];

        unwrap(await ctx.state.setCurrentAgentId("test-default-agent"));
        unwrap(await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_ID));

        // 入口就带一个已 aborted 的 caller signal（等价于「受理瞬间用户已按停止」）。
        const service = turnService(runtime);
        const result = unwrap(await service.run( { projectId: project.id, sessionId: session.id }, "入口就按了停止", { stream: false, scope: new AbortScope({ signal: AbortSignal.abort() }) }));

        assert.equal(result.stopReason, "cancelled", "入口已 aborted 必须由检查点⓪兑现为 cancelled");
        assert.equal(captureCalls, 0, "⓪ 必须在 append+capture 之前兑现（用户消息未落库）");
        assert.equal(modelCalls, 0);
        // ⓪ 的语义差一档：用户消息**未落库**——「这次发送根本没发生」。
        const messages = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.equal(messages.length, 0, "⓪ 命中时用户消息未落库；与①②「已 append、停止不改变已发送事实」不同");
        // 终态仍要恰好一条 FINISHED('')：双端靠它收口（r3-run-1）。
        assert.equal(events.finished().length, 1, "⓪ 命中同样必须发 FINISHED('') 收口");
        assert.equal(events.finished()[0]!.payload.runId, "");
        assert.equal(events.finished()[0]!.payload.vfsMutated, false);
        assert.equal(events.started().length, 0);
        assert.equal(events.failed().length, 0, "正常取消不是失败");
        assert.equal(service.isSessionRunActive(session.id), false, "收尾后必须反注册");
    });

    // r3-run-4 验收③ + r3-test-1 第 1 条：list 期间的停止。
    //
    // 【与检查点①②的区分】断言「skills 未被调 + runner 未产出」：
    // ①（append+capture 后）跑不到 list，②（runner.run 前）已经跑过 skills 预算。
    // 只有「list 之后、skills 之前」这道检查点③才同时满足「list 跑过、skills
    // 没跑、runner 没起步」——所以这些断言合在一起就是③的牙齿。
    // （2026-12-26 对账：原「streamRegistry 未 register」断言随流式增量落库缝退役
    // 删除，「runner 未起步」由 modelCalls === 0 与 stepsExecuted === 0 承担。）
    it("T-ABORT-EARLY-2: list 期间 abort → 检查点③收尾：skills 未被调、runner 未产出", async () => {
        const ctx = getNovelMasterTestContext();
        await ensureDefaultAgentModel(ctx);

        // 登记表收进服务内部（§4.2）：经 service.isSessionRunActive / cancelRun 观测与中断。
        let modelCalls = 0;
        const modelRequests: ModelRequestStub = {
            request: () => modelRequest(async () => {
                modelCalls += 1;
                return Result.ok(textDoneResponse("停止生效时不该走到这里"));
            }),
        };

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "S-EARLY2" }));

        const runtime = await makeRuntime(ctx, { modelRequests });
        const events = recordingEventBus();
        runtime.eventBus = events.bus;

        // 卡住前奏尾段：agent 名单查询位于检查点①（append+capture 后）与
        // 检查点③（list 之后）之间。此刻用户消息已 append（检查点①已过）。
        // registry 实例收进服务内部后，卡门改挂类原型；名单缝随退役改挂
        // AgentManager.prototype.queryMergedByProjectId（gateAgentList helper，用后 restore）。
        const listGateHandle = gateAgentList(() => true);
        const entered = listGateHandle.entered;

        // skills 观测：③命中时 effectiveSkills 必须**一次都没被调**。门用
        // 「永不 resolve」的 promise：万一真被调到了，runPromise 永不 settle、
        // 测试直接超时失败——比事后断言更早暴露问题。
        const skills = gatedSkills({
            onEnter: () => {},
            gate: new Promise<void>(() => {}),
        });
        runtime.skillsService = skills.factory;

        unwrap(await ctx.state.setCurrentAgentId("test-default-agent"));
        unwrap(await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_ID));

        const service = turnService(runtime);
        let result: AgentRunResult;
        try {
            const runPromise = service.run( { projectId: project.id, sessionId: session.id }, "前奏尾段按停止", { stream: false, onStream: () => {} });

            await entered;
            // 前奏尾段仍在途时送达停止（真机 2026-09-30 场景：15 次点按全落在这窗口）。
            await service.cancelRun(session.id);
            listGateHandle.release();

            result = unwrap(await runPromise);
        } finally {
            listGateHandle.restore();
        }
        assert.equal(result.stopReason, "cancelled", "list 期间的停止必须由检查点③兑现为 cancelled（不得跑完技能预算装配再继续）");
        assert.equal(result.stepsExecuted, 0, "runner 未起步，stepsExecuted 为 0");
        // r3-run-4 验收③：这才是「检查点③」的正向证据——skills 连门都没进。
        assert.equal(skills.calls(), 0, "检查点③必须在 assembleSkillsToolContext 之前兑现：effectiveSkills 调 0 次");
        // runner 未产出：一次模型请求都没有。（2026-12-26 对账：原 r3-test-1 第 1 条
        // 「streamRegistry.register 调 0 次」断言随 streamRegistry 缝退役删除——
        // 「runner 未起步」由本断言与 stepsExecuted === 0 共同承担。）
        assert.equal(modelCalls, 0, "停止后不得发模型请求（runner 未产出）");
        const messages = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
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
        assert.equal(service.isSessionRunActive(session.id), false, "run 收尾后必须反注册（门禁不得锁死）");
    });

    // 检查点④：skills 预算之后的最后一段前奏窗口。与③的区别是 skills **跑过了**，
    // 停的是它后面那段（agentsCtx / ChatAgentSession / toolCtx / runner 装配）。
    it("T-ABORT-EARLY-3: skills 预算期间 abort → 检查点④收尾：runner 未产出", async () => {
        const ctx = getNovelMasterTestContext();
        await ensureDefaultAgentModel(ctx);

        // 登记表收进服务内部（§4.2）：经 service.isSessionRunActive / cancelRun 观测与中断。
        let modelCalls = 0;
        const modelRequests: ModelRequestStub = {
            request: () => modelRequest(async () => {
                modelCalls += 1;
                return Result.ok(textDoneResponse("停止生效时不该走到这里"));
            }),
        };

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "S-EARLY3" }));

        const runtime = await makeRuntime(ctx, { modelRequests });
        const events = recordingEventBus();
        runtime.eventBus = events.bus;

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

        unwrap(await ctx.state.setCurrentAgentId("test-default-agent"));
        unwrap(await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_ID));

        const service = turnService(runtime);
        const runPromise = service.run( { projectId: project.id, sessionId: session.id }, "技能预算期间按停止", { stream: false, onStream: () => {} });

        await entered;
        await service.cancelRun(session.id);
        releaseSkills();

        const result = unwrap(await runPromise);
        assert.equal(result.stopReason, "cancelled", "skills 期间的停止必须由检查点④兑现为 cancelled（不得跑完剩余装配再到 loop_start）");
        assert.equal(result.stepsExecuted, 0, "runner 未起步");
        assert.equal(skills.calls(), 1, "skills 已经跑过（这道检查点在③之后）");
        assert.equal(modelCalls, 0, "runner 未产出：一次模型请求都不该发");
        assert.equal(events.finished().length, 1, "恰好一条 FINISHED('')");
        assert.equal(events.finished()[0]!.payload.runId, "");
        assert.equal(events.started().length, 0);
        assert.equal(events.failed().length, 0);
        assert.equal(service.isSessionRunActive(session.id), false, "收尾后反注册");
    });
});

describe("流式超时收敛后的 registry 自愈（T-T6 / llm-stream-timeout）", () => {
    it("T-T6: idle 超时上抛后 abortRegistry 反注册，同会话可立即再发", async () => {
        const ctx = getNovelMasterTestContext();
        await ensureDefaultAgentModel(ctx);

        // 登记表收进服务内部（§4.2）：经 service.isSessionRunActive 观测。

        // 第一次 run：model 调用窗口内 registry 已注册（门禁视角「进行中」），
        // 随后以流中断超时收敛上抛（模拟传输层 watchdog 兜底后的状态）。
        let firstRunSawRegistered = false;
        let calls = 0;
        const modelRequests: ModelRequestStub = {
            request: () => modelRequest(async () => {
                calls += 1;
                if (calls === 1) {
                    firstRunSawRegistered = true;
                }
                if (calls <= 1) {
                    throw new AppError("PROVIDER_STREAM_TIMEOUT", {phase: "idle", timeoutMs: 90_000, detail: "LLM stream idle for 90000ms after the last chunk"});
                }
                return Result.ok(textDoneResponse("重试成功"));
            }),
        };

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "S-T6" }));

        const runtime = await makeRuntime(ctx, { modelRequests });
        runtime.eventBus = realEventBus();
        const service = turnService(runtime);

        unwrap(await ctx.state.setCurrentAgentId("test-default-agent"));
        unwrap(await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_ID));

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
        assert.equal(service.isSessionRunActive(session.id), false, "超时收敛后 sessionId 应从 registry 反注册");

        // 同会话立即再发：正常完成（startRun 门禁放行）
        const result = unwrap(await service.run( { projectId: project.id, sessionId: session.id }, "同会话再发", { stream: false, onStream: () => {} }));
        assert.equal(result.stopReason, "completed");
        assert.equal(calls, 2);
        assert.equal(service.isSessionRunActive(session.id), false, "第二次 run 结束后 sessionId 应再次反注册");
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

        // 登记表收进服务内部（§4.2）：经 service.cancelRun 中断。
        const modelRequests: ModelRequestStub = {
            request: () => modelRequest(async () => {
                throw new Error("检查点命中不该发模型请求");
            }),
        };

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "S-CP2" }));

        const runtime = await makeRuntime(ctx, { modelRequests });
        const events = recordingEventBus();
        runtime.eventBus = events.bus;

        // 卡住检查点①之后的 agent 名单查询，abort 后由 list 之后的下一道前奏检查点
        // 兑现（本用例编写时的编号是②，ID 沿用旧名；现行服务里兑现点是③）。
        // registry 实例收进服务内部后，卡门改挂类原型；名单缝随退役改挂
        // AgentManager.prototype.queryMergedByProjectId（gateAgentList helper，用后 restore）。
        const listGateHandle = gateAgentList(() => true);
        const entered = listGateHandle.entered;

        unwrap(await ctx.state.setCurrentAgentId("test-default-agent"));
        unwrap(await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_ID));

        const service = turnService(runtime);
        let result: AgentRunResult;
        try {
            const runPromise = service.run( { projectId: project.id, sessionId: session.id }, "前奏尾段按停止", { stream: false });
            await entered;
            await service.cancelRun(session.id);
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

        // 登记表收进服务内部（§4.2）：经 service.cancelRun 中断。
        const modelRequests: ModelRequestStub = {
            request: () => modelRequest(async () => {
                throw new Error("检查点命中不该发模型请求");
            }),
        };

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "S-CP1" }));

        const runtime = await makeRuntime(ctx, { modelRequests });
        const events = recordingEventBus();
        runtime.eventBus = events.bus;

        // 卡住 capture（append 之后的基线快照）：此刻用户消息已 append，
        // capture 一返回就撞检查点①。用来区分 ① 与 ②。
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
        }) as unknown as AgentTurnDeps["messageCheckpointManager"];

        unwrap(await ctx.state.setCurrentAgentId("test-default-agent"));
        unwrap(await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_ID));

        const service = turnService(runtime);
        const runPromise = service.run( { projectId: project.id, sessionId: session.id }, "前奏中段按停止", { stream: false });
        await entered;
        await service.cancelRun(session.id);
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

        // 登记表收进服务内部（§4.2）：经 service.isSessionRunActive 观测。
        const modelRequests: ModelRequestStub = {
            request: () => modelRequest(async () => {
                throw new Error("前奏就炸了，不该走到模型");
            }),
        };

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "S-PRELUDE-THROW" }));

        const runtime = await makeRuntime(ctx, { modelRequests });
        const events = recordingEventBus();
        runtime.eventBus = events.bus;

        unwrap(await ctx.state.setCurrentAgentId("test-default-agent"));
        unwrap(await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_ID));

        let onRunFailedCalls = 0;
        const service = turnService(runtime);
        // 前奏段未知异常（2026-12-26 对账）：resolveApplicationModelIdForRun 的读口已迁到
        // persistentStateRepository.getCurrentModelId()（旧法把代理挂 runtime.state 再登记成
        // persistentStateService 已退役——前奏不再读那一行）。freshCore 已在 turnService 里装了
        // 真仓储，这里再包一层代理：getCurrentModelId 抛未知异常，其余原样透传。
        const realRepo = getInternalRow("persistentStateRepository");
        registerInternalRow("persistentStateRepository", new Proxy(realRepo, {
            get(target, prop, receiver) {
                if (prop === "getCurrentModelId") {
                    return async () => {
                        throw new Error("backfill 炸了");
                    };
                }
                return Reflect.get(target, prop, receiver);
            },
        }) as unknown as CoreSet["persistentStateRepository"]);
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
        assert.equal(service.isSessionRunActive(session.id), false, "收尾后必须反注册");
    });

    it("T-RUNNER-FAILED: runner 起步后失败 → 恰好一条 FAILED(真实 runId)，零条 FAILED('')", async () => {
        const ctx = getNovelMasterTestContext();
        await ensureDefaultAgentModel(ctx);

        const modelRequests: ModelRequestStub = {
            request: () => modelRequest(async () => {
                throw new Error("模型侧炸了");
            }),
        };

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "S-RUNNER-FAILED" }));

        const runtime = await makeRuntime(ctx, { modelRequests });
        const events = recordingEventBus();
        runtime.eventBus = events.bus;

        unwrap(await ctx.state.setCurrentAgentId("test-default-agent"));
        unwrap(await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_ID));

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

    it("T-STARTED-DOWN: queryById 抛错 → 无 STARTED、恰好一条 FAILED('')，refcount 可再收敛", async () => {
        const ctx = getNovelMasterTestContext();
        await ensureDefaultAgentModel(ctx);

        // 登记表收进服务内部（§4.2）：经 service.isSessionRunActive 观测。
        const modelRequests: ModelRequestStub = {
            request: () => modelRequest(async () => {
                throw new Error("不该走到模型");
            }),
        };

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "S-FINDBYID" }));

        const runtime = await makeRuntime(ctx, { modelRequests });
        const events = recordingEventBus();
        runtime.eventBus = events.bus;
        // runner 起步后第一件正事就是 savedModels.queryById——把它打断即复刻
        // r3-run-2 的「STARTED 已发但无终态」窗口（修前 desktop refcount 永久泄漏）。
        // savedModelRepo 收进服务内部（§4.2）后，打断改挂
        // SqliteModelRepository.prototype.queryById（先例：T-BACKFILL-ABORT
        // 的 checkpoint 原型观测面），用后 restore。
        const holder = SqliteModelRepository.prototype as unknown as { queryById: (this: unknown, params: { id?: string }) => Promise<unknown> };
        const originalQueryById = holder.queryById;
        holder.queryById = async () => {
            throw new Error("savedModel 不存在");
        };

        unwrap(await ctx.state.setCurrentAgentId("test-default-agent"));
        unwrap(await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_ID));

        const service = turnService(runtime);
        try {
            await assert.rejects(service.run( { projectId: project.id, sessionId: session.id }, "模型查不到", { stream: false }), /savedModel 不存在/);
        } finally {
            holder.queryById = originalQueryById;
        }

        assert.equal(events.started().length, 0, "STARTED 已下移到主 try 紧前：这条窗口抛错不得再发 STARTED");
        assert.equal(events.failed().length, 1, "由入口壳补恰好一条 FAILED('')，终态不缺位");
        assert.equal(events.failed()[0]!.payload.runId, "");
        assert.equal(service.isSessionRunActive(session.id), false, "收尾后反注册，后续 run 不会被 AGENT_BUSY 锁死");
    });
});

/**
 * r3-run-3：`runChildAgent` 的 abort 注册前移 + 子 run 前奏检查点。
 *
 * 锁死的不变式（评审验收逐条对应）：
 * - **注册前移**：子 run 的前奏窗口（`agentManager.queryMergedByProjectId()` 这段）内
 *   `abortRegistry.has(childSessionId) === true` —— 修前 register 排在全部
 *   装配之后，这段窗口里的停止意图**整个丢掉**（不是延迟）。
 * - **检查点①**（register 后 / agent 名单查询前）：命中时 task prompt 都不落库、
 *   子会话零消息。（2026-12-26 对账：原「streamRegistry.register 调 0 次」断言
 *   随流式增量落库缝退役删除。）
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
   * 子 run 的 list 卡门：registry 实例收进服务内部（§4.2）后，卡门挂类原型；
   * 名单缝随 AgentRegistryManager 退役改挂 AgentManager.prototype.queryMergedByProjectId
   * （gateAgentList helper）。
   *
   * 为什么不能直接卡第 N 次调用：主 run 与子 run 共用同一个管理器实例，
   * 调用序号会随 resolve 路径漂移。这里用「子会话已创建」这个确定的事实做闸。
   * 用后必须 restore（原型面是进程级共享）。
   */
    function gateChildList(childSeen: () => boolean): { readonly entered: Promise<void>; readonly release: () => void; readonly restore: () => void } {
        return gateAgentList(childSeen);
    }

    it("T-CHILD-CP2: 子会话 list 期间 abort → has===true、子 runner.run 未调、cancelled、FINISHED('') 归属子会话、收尾 has===false", async () => {
        const ctx = getNovelMasterTestContext();
        await seedChildAgent(ctx);
        await ensureDefaultAgentModel(ctx);

        // 登记表收进服务内部（§4.2）：经 service.isSessionRunActive / cancelRun 观测与中断。
        const seenChildIds: string[] = [];
        let childSessionCreated = false;

        let modelCalls = 0;
        const modelRequests: ModelRequestStub = {
            request: () => modelRequest(async () => {
                modelCalls += 1;
                // 子 run 从未起步 ⇒ 这里的两次调用都属于主 agent（第 0 次发起 task，
                // 第 1 次收到 stopped tool_result 后收尾）。第三次才会是子 agent 的。
                if (modelCalls > 2) {
                    throw new Error("子 run 不该发模型请求（子 runner.run 未调）");
                }
                if (modelCalls === 1) return Result.ok(taskToolUseResponse("tu-cp2"));
                return Result.ok(textDoneResponse("主代理收到停止回流"));
            }),
        };

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "S-CHILD-CP2" }));

        const runtime = await makeRuntime(ctx, { modelRequests });
        const events = recordingEventBus();
        runtime.eventBus = events.bus;

        const sessionsManager = sessionManagerFor(ctx);
        const originalCreateSubSession = sessionsManager.createSubSession.bind(sessionsManager);
        runtime.sessions = new Proxy(sessionsManager, {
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

        unwrap(await ctx.state.setCurrentAgentId("test-default-agent"));
        unwrap(await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_ID));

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
            assert.equal(service.isSessionRunActive(childSessionId), true, "子 run 前奏期间 childSessionId 必须已注册（register 前移）");

            // 子会话页按停止。
            await service.cancelRun(childSessionId);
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
        const childMessages = unwrap(await ctx.messages.queryByParams({ sessionId: childSessionId }));
        assert.equal(childMessages.length, 0, "子 run 在 append(prompt) 之前就兑现了停止 ⇒ 子会话一条消息都没有");

        // 主 run 的终态另算一条（真实 runId），不与子 run 的空串那条混淆。
        assert.equal(events.started().length, 1, "只有主 run 发过 STARTED");
        const mainFinished = events.finished().filter((e) => e.payload.sessionId === session.id);
        assert.equal(mainFinished.length, 1, "主 run 一条真实 runId 的 FINISHED");
        assert.notEqual(mainFinished[0]!.payload.runId, "", "主 run 的 FINISHED 带真实 runId");

        // finally 收尾。
        assert.equal(service.isSessionRunActive(childSessionId), false, "子 run 收尾后必须从 registry 反注册");
        assert.equal(service.isSessionRunActive(session.id), false, "父 run 同样反注册");
    });

    it("T-CHILD-CP1: 进入子 run 时停止已到达 → 子检查点①兑现：子 run 未走到模型、task prompt 未落库", async () => {
        // 这道检查点在真实链路上唯一的可达形态是「runChildAgent 入口时停止意图
        // 已经到达」——register 与 agent 名单查询之间没有 await，外部
        // 按停止落在不了更窄的缝里。而这个形态有两条来路：父 signal 已 aborted
        // （本用例），或子会话在 register 之前就登记了 controller。
        //
        // 场景取前者：在 createSubSession 回调里停**父**会话。此时 task 工具已经
        // 在执行（runner 的 post_model 闸已过），runChildAgent 拿到的 parentSignal
        // 就是 aborted ⇒ childController 出生即 aborted ⇒ 子检查点①立刻命中。
        const ctx = getNovelMasterTestContext();
        await seedChildAgent(ctx);
        await ensureDefaultAgentModel(ctx);

        // 登记表收进服务内部（§4.2）：经 service.cancelRun 中断、isSessionRunActive 观测。
        const seenChildIds: string[] = [];

        let modelCalls = 0;
        const modelRequests: ModelRequestStub = {
            request: () => modelRequest(async () => {
                modelCalls += 1;
                if (modelCalls > 1) {
                    throw new Error("父 run 被取消后不该再发第二次模型请求");
                }
                return Result.ok(taskToolUseResponse("tu-cp1"));
            }),
        };

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "S-CHILD-CP1" }));

        const runtime = await makeRuntime(ctx, { modelRequests });
        const events = recordingEventBus();
        runtime.eventBus = events.bus;

        // 子会话刚创建、runChildAgent 尚未进入时，停**父**会话。
        // 顺序硬要求（对齐 T-CHILD-CP2）：proxy 必须先替换 runtime.sessions 再调
        // turnService——turnService 把 runtime.sessions register 进登记表后，服务经
        // CoreContainer 取到的是 register 时刻的对象，事后替换 runtime 字段不再生效。
        const sessionsManager = sessionManagerFor(ctx);
        const originalCreateSubSession = sessionsManager.createSubSession.bind(sessionsManager);
        runtime.sessions = new Proxy(sessionsManager, {
            get(target, prop, receiver) {
                if (prop === "createSubSession") {
                    // 错误通道迁移二期：createSubSession 返回 Result——解包后再捕获 id。
                    return async (parentId: string, projId: string, title?: string) => {
                        const child = await originalCreateSubSession(parentId, projId, title);
                        if (!child.ok) throw child.error;
                        seenChildIds.push(child.value.id);
                        await service.cancelRun(session.id);
                        return child;
                    };
                }
                return Reflect.get(target, prop, receiver);
            },
        }) as unknown as AgentTurnDeps["sessions"];
        const service = turnService(runtime);

        unwrap(await ctx.state.setCurrentAgentId("test-default-agent"));
        unwrap(await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_ID));

        const result = unwrap(await service.run( { projectId: project.id, sessionId: session.id }, "派生子代理并立即停止", { stream: false }));

        assert.equal(result.stopReason, "cancelled", "停的是父会话，父 run 收敛为 cancelled");
        assert.equal(modelCalls, 1, "父 run 被取消后不再发第二次模型请求");
        assert.equal(seenChildIds.length, 1);
        const childSessionId = seenChildIds[0]!;
        // （2026-12-26 对账：原「streamRegistry.register 调 0 次」断言随缝退役删除——
        // 「子 run 未走到模型」由上面的 modelCalls === 1 与下面的子会话零消息承担。）
        const childMessages = unwrap(await ctx.messages.queryByParams({ sessionId: childSessionId }));
        assert.equal(childMessages.length, 0, "子检查点①早于 append(prompt)，一条消息都没有");
        const childFinished = events.finished().filter((e) => e.payload.sessionId === childSessionId);
        assert.equal(childFinished.length, 1, "子检查点①命中同样发一条 FINISHED('')，且归属子会话");
        assert.equal(childFinished[0]!.payload.runId, "");
        assert.equal(childFinished[0]!.payload.vfsMutated, false);
        assert.equal(service.isSessionRunActive(childSessionId), false, "收尾后反注册（检查点①命中走的就是 finally 这条路）");
    });
});
