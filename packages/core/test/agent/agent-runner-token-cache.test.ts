/**
 * T-T4 / T-T5 / T-T5b：agent-runner 写/清 session API prompt token 缓存。
 *
 * G-1 组（T-G1a / T-G1b）覆盖「runner → trigger → 读口」这条真实接线：
 * 既有用例都直接调 helper/driver 或手工构造 context，把 agent-runner 里
 * `tools` / `sessionKkv` 两行删掉也不会变红。
 */
import {  getNovelMasterTestContext, novelMasterTestFixture  } from "../helpers/novel-master-fixture.js";
import type { AgentRunResult } from "../../src/api/model/agent/agent-run-result.js";
import type { AppError } from "../../src/api/common/errors/app-error.js";
import type { SkillService } from "../../src/api/service/skills/port/skill.port.js";
import {  freshCore, getInternalRow, registerInternalRow  } from "../helpers/fresh-core.js";
import type { CoreSet } from "../../src/api/registry/core-set.port.js";
import type { CompactionConditionEvaluator } from "../../src/internal/domain/manager/compaction-conditions/compaction-condition-evaluator.manager.js";
import {  SqliteModelRepository  } from "../../src/internal/domain/repository/model/impl/sqlite-model.repository.js";
import { TdbcTemplate } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import type { PersistentPreferences } from "../../src/api/service/persistent-preferences/port/persistent-preferences.port.js";
import {  Result  } from "../../src/api/common/errors/result.js";
import type { LlmProtocolManager } from "../../src/internal/domain/manager/model/llm-protocol.manager.js";
import type { LlmChatRequest } from "../../src/internal/domain/model/llm/llm-chat-request.js";
import { LlmProvider } from "../../src/api/model/provider/provider.js";
import type { ProviderManager } from "../../src/internal/domain/manager/provider/provider.manager.js";
import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  afterEach, beforeEach, describe, it, mock  } from "node:test";
import {  z  } from "zod";
import { type AgentDefinition } from "@novel-master/core/model/agent";
import {  DefaultAgentRunner,  type AgentRunOptions, type AgentRunnerPreferences, type AgentRunnerSkills  } from "../../src/internal/domain/manager/agent/agent-runner.manager.js";
import type { ToolRegistry } from "../../src/internal/domain/manager/tool/core/tool-registry.manager.js";
import type { AgentSession  } from "../../src/internal/domain/manager/agent/chat-agent-session.manager.js";
import {  type BuiltinToolContext  } from "../../src/internal/domain/manager/tool/core/builtin-tool-context.manager.js";
import {  InMemoryAgentSession  } from "../../src/internal/domain/component/agent/agent-in-memory-session.js";
import { TextBlocks, NovelMasterChatMessage } from '@novel-master/core/model/message';
import {  AbortScopeFactory  } from "../../src/internal/domain/component/abort/abort-scope-factory.js";
import { SimpleEventBus } from "@novel-master/core/common";
import { modelRequest, type ModelRequestStub } from "./model-request-stub.js";
const sessionApiPromptTokenCache = getInternalRow("sessionApiPromptTokenCache");
import {  type LlmChatResult  } from "../../src/api/model/llm/index.js";
import {  TokenizerRegistry  } from "../../src/api/driver/nmtp.js";
import { BuiltinTools } from "../../src/internal/domain/manager/tool/core/register-builtin-tools.manager.js";
import { mountToolRegistry } from "../helpers/split-tool-registry.js";
import { type VfsManager } from "@/internal/domain/manager/vfs/vfs.manager.js";
import type { MessageRuntimeService } from "../../src/api/service/chat/port/runtime-slice.port.js";
import {  createMemorySessionKkv  } from "../helpers/prompt-layout-test-helpers.js";
import {  chunkCountingFakeFactory, mountTokenizerRegistryForTests  } from "../helpers/mount-tokenizer-registry-for-tests.js";
import type { PromptUsageManager  } from "../../src/internal/domain/manager/tokenizer/prompt-usage.manager.js";
import {  SessionApiPromptTokenEntry  } from "../../src/internal/domain/repository/tokenizer/impl/session-api-prompt-token-store.repository.js";
import {  PROMPT_TOKENS_LAST_USAGE_KEY, SESSION_KKV_DOMAIN_FILE_CACHE, SESSION_KKV_DOMAIN_PROMPT_TOKENS  } from "../../src/api/model/session-kkv/session-kkv-domains.js";
import { VfsRoots } from "../../src/api/model/vfs/vfs-roots.js";
import {  FileCacheCodec  } from "../../src/internal/domain/component/session-kkv/file-cache-codec.js";
import {  ChatTokenEstimateMemo  } from "../../src/internal/domain/manager/tokenizer/chat-token-estimate-memo.manager.js";
import type { SessionKkvPort } from "../../src/api/model/session-kkv/session-kkv.js";
import {  EVENT_AGENT_STEP_COMMITTED, type AgentStepCommittedPayload  } from "../../src/api/model/events/event-types.js";
import {  TokenRatioConditionTrigger  } from "../../src/api/service/compaction-conditions/impl/token-ratio-trigger.js";
import {  BUILTIN_PROVIDER_UUID_ANTHROPIC  } from "../../src/internal/domain/model/provider/builtin-providers.js";

const RUN_MODEL_ID = "anthropic/claude";
const PROJECT_ID = "p-token-cache";
const SESSION_ID = "s-token-cache";

// 本文件经 getNovelMasterTestContext 取共享内存库（repos 真行 / G-1 种的 saved model 行
// 都要 conn），先注册文件级 before/after 夹具再跑用例。
novelMasterTestFixture();

/**
 * 每个用例一个 session KKV：runner 的写/删断言直接落在它上面
 * （写侧是 fire-and-forget，但内存实现同步落 Map，run 返回即可读）。
 */
let sessionKkv: SessionKkvPort;

/**
 * 原对象字面量随对象装配补成类（登记内部行 chatTokenEstimateMemo，成员改实例方法）：
 * 类无依赖、无内存状态（memo 两表留模块级 holder），直构实例调成员与旧对象字面量语义一致。
 */
const chatTokenEstimateMemo = new ChatTokenEstimateMemo();

/** 读 KKV 里落库的 prompt 占用原始值（null = 行不存在 / 已删）。 */
/**
 * di 测试改道（对象装配方案「测试」节）：DefaultAgentRunner 的依赖全部改为类内取值属性经
 * CoreContainer 取——假件登记进登记表（register 进条目，读取时条目优先于行缓存），
 * runner 只直构四个每 run 数据（session / registry / toolCtx）。与原 runnerDeps 逐键对应：
 * modelRequests / eventBus / skills / preferences 是测试可替换的假件，sessionKkv 登记
 * beforeEach 备好的文件级内存假件（原 runnerDeps 传同名变量同款），savedModels 经 repos 行按类取
 * ——登记只拦 ModelPort 的 noop 假件、其余转投真 repos；promptTokenUsage /
 * lastPromptUsage / workplace / messageCheckpoint 走登记表真件（与原缺省填充一致）；
 * compactionConditions / messages 是可选假件（原 deps 同为可选，未传即无压缩评估）。
 */
function registerRunnerDeps(options: {
    session: AgentSession;
    modelRequests: ModelRequestStub;
    registry: ToolRegistry;
    toolCtx: BuiltinToolContext;
    eventBus?: SimpleEventBus;
    skills?: () => AgentRunnerSkills;
    preferences?: AgentRunnerPreferences;
    compactionConditions?: CompactionConditionEvaluator;
    messages?: MessageRuntimeService;
}): { run: (args: Omit<AgentRunOptions, "session" | "toolNames" | "toolCtx" | "includeCompactionOrchestrator">) => Promise<Result<AgentRunResult, AppError>> } {
    const core = freshCore(getNovelMasterTestContext().conn);
    // 现行 runner 经 llmProtocolManager 行发请求（modelRequestService 行已随 model-request
    // 中间层退役）；假件收 LlmChatRequest、回在途请求契约（agent-runner.test 同款）。
    core.register("llmProtocolManager", {
        chat: (_req: LlmChatRequest) => options.modelRequests.request(_req),
    } as unknown as LlmProtocolManager);
    if (options.eventBus != null) core.register("eventBus", options.eventBus);
    if (options.skills != null) core.register("skillsService", options.skills() as unknown as SkillService);
    if (options.preferences != null) core.register("persistentPreferences", options.preferences as unknown as PersistentPreferences);
    if (options.compactionConditions != null) core.register("compactionConditionsService", options.compactionConditions as unknown as CoreSet["compactionConditionsService"]);
    if (options.messages != null) core.register("messageRuntimeService", options.messages as unknown as CoreSet["messageRuntimeService"]);
    registerInternalRow("sessionKkv", sessionKkv);
    // 服务商假件（agent-runner.test 同款）：runner 的 fail-fast 密钥门要求服务商带密钥——
    // 登记 stub 服务商与假密钥，让 run 走到真正的被测路径。
    const stubProvider = new LlmProvider("stub-provider", null, "openai", "https://stub.invalid/v1", "stub", {}, {}, false, 0, 0);
    registerInternalRow("providerManager", {
        queryById: async () => Result.ok(stubProvider),
        queryApiKeyByProvider: async () => Result.ok("stub-api-key"),
    } as unknown as ProviderManager);
    // 原 runnerDeps 不传 compactionConditions 时评估器为 undefined（无评估）；传了才走对话轨压缩链。
    // 构造参数整改：runner 直构零参（生产经内部行 agentRunner 取件），四样每 run 数据
    //（session / toolNames / toolCtx / 对话轨布尔）收进本转接面的 run 入参——调用点
    // runner.run({...}) 形态不变。
    // 全局表是本线的行：freshCore install 清行缓存后，把测试挂的一代表重挂为当代行（工具派发与定义面同源）。
    registerInternalRow("toolRegistry", options.registry);
    const runner = new DefaultAgentRunner();
    const runContext = { session: options.session, toolNames: new Set(options.registry.list()), toolCtx: options.toolCtx, includeCompactionOrchestrator: options.compactionConditions != null };
    return { run: (args) => runner.run({ ...runContext, ...args }) };
}

function rawPromptTokenRow(): Promise<string | null> {
    return sessionKkv.get(SESSION_ID, SESSION_KKV_DOMAIN_PROMPT_TOKENS, PROMPT_TOKENS_LAST_USAGE_KEY).then((row) => unwrap(row));
}

async function parsedPromptTokenRow(): Promise<
    | {
            promptTokens?: number;
            atMs?: number;
            savedModelId?: string;
            anchorSeq?: number;
        }
    | undefined
> {
    const raw = await rawPromptTokenRow();
    return raw == null ? undefined : JSON.parse(raw);
}

/**
 * 预置「上一轮 completed run 落下的」API 占用：热层 + KKV 双写，模拟
 * 重启前的一致状态。非 completed 收尾必须把两层一起清干净。
 */
async function seedPromptTokenEntry(promptTokens: number): Promise<void> {
    sessionApiPromptTokenCache.set(SESSION_ID, {
        promptTokens,
        updatedAt: Date.now(),
    });
    unwrap(await sessionKkv.set(
        SESSION_ID,
        SESSION_KKV_DOMAIN_PROMPT_TOKENS,
        PROMPT_TOKENS_LAST_USAGE_KEY,
        JSON.stringify({
            promptTokens,
            atMs: Date.now(),
            savedModelId: RUN_MODEL_ID,
        })
    ));
}

function minimalDefinition(): AgentDefinition {
    return {
        name: "test",
        prompts: { persist: [], dynamic: [] },
    };
}

function mockVfs(): VfsManager {
    return {
        async read(path: string) {
            return { path, content: "", version: 1, mtimeMs: 0 };
        },
        async write() {
            return { version: 1 };
        },
        async replace() {
            return { version: 1, replacements: 0 };
        },
        async list() {
            return [];
        },
        async glob() {
            return [];
        },
        async grep() {
            return [];
        },
        async delete() {
            return { deleted: true };
        },
    } as unknown as VfsManager;
}

function mockToolCtx(vfs: VfsManager): BuiltinToolContext {
    return {
        vfs,
        projectId: PROJECT_ID,
        sessionId: SESSION_ID,
    };
}

function createMockModel(
    responses: LlmChatResult[],
): ModelRequestStub & { callCount: () => number } {
    let calls = 0;
    return {
        callCount: () => calls,
        request: mock.fn(() => {
            const r = responses[calls];
            calls += 1;
            if (r == null) {
                throw new Error("Unexpected extra model request");
            }

            return modelRequest(() => Result.ok(r));
        }),
    };
}

const defaultRunScope = {
    sessionId: SESSION_ID,
    projectId: PROJECT_ID,
    savedModelId: RUN_MODEL_ID,
    workspaceModelId: RUN_MODEL_ID,
};

/** Outcome 收窄：本文件用例只关心 completed 分支（弃权语义在 resolve-current-prompt-tokens.test.ts）。 */
async function resolveCompleted(...args: Parameters<PromptUsageManager["resolve"]>) {
    const outcome = await getInternalRow("promptUsageManager").resolve(...args);
    assert.equal(outcome.kind, "completed", "非弃权路径必须收成 completed 分支");
    return outcome.value;
}

describe("AgentRunner session API prompt token cache", () => {
    beforeEach(async () => {
        mountTokenizerRegistryForTests({ families: { tiktoken: chunkCountingFakeFactory("tiktoken").factory } });
        sessionApiPromptTokenCache.clearAll();
        sessionKkv = createMemorySessionKkv();
        // di 测试改道：savedModels 走真仓储（repos 行不再拦 noop 假件）——每用例清同 id
        // 旧行再种 RUN_MODEL_ID 的启用行；contextWindow=100000 供 trigger 经 models
        // 行读真值（原注入回调随触发器收编进类内取值属性而退役）。
        const savedModels = new SqliteModelRepository(new TdbcTemplate(getNovelMasterTestContext().conn));
        unwrap(await savedModels.deleteByParams({ id: RUN_MODEL_ID }));
        unwrap(await savedModels.insert({
            id: RUN_MODEL_ID,
            providerId: BUILTIN_PROVIDER_UUID_ANTHROPIC,
            vendorModelId: "claude-test",
            modelName: "test-model",
            settings: {
                schemaVersion: 2,
                internal: { contextWindowTokens: 100000, tokenCounterMode: "auto" },
                generation: { sampling: { enabled: false }, thinkingLevel: "off" },
            },
            enabled: true,
            createdAtMs: 0,
            updatedAtMs: 0,
        }));
    });

    afterEach(() => {
        sessionApiPromptTokenCache.clearAll();
    });

    it("T-T4: completed 且 pick 有值 → set 后 trigger 与 resolve 同值", async () => {
        const session = new InMemoryAgentSession();
        unwrap(await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build()));

        const model = createMockModel([
            {
                blocks: [{ type: "text", text: "done" }],
                raw: {},
                usage: { promptTokens: 4242 },
            },
        ]);

        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const runner = registerRunnerDeps({
            session,
            modelRequests: model,
            registry,
            toolCtx: mockToolCtx(mockVfs()),
        });

        const result = unwrap(await runner.run({
            maxSteps: 3,
            definition: minimalDefinition(),
            ...defaultRunScope,
        }));
        assert.equal(result.stopReason, "completed");
        assert.equal(sessionApiPromptTokenCache.get(SESSION_ID)?.promptTokens, 4242);

        // 写侧双写：session KKV 行带上 promptTokens 与 savedModelId 指纹
        // （两个零读取方的可选加固字段已从值形状里移除，这里只断言仍存在的字段。）
        const row = await parsedPromptTokenRow();
        assert.equal(row?.promptTokens, 4242);
        assert.equal(row?.savedModelId, RUN_MODEL_ID);
        assert.equal(typeof row?.atMs, "number");

        // di 测试改道：家族计数器注册中心退役内部行，改 TokenizerRegistry 登记表常量（与生产 prompt-usage 同款；beforeEach 经 mount 助手 mount）。
        const tokenRegistry = TokenizerRegistry;
        const params = {
            layout: { persist: [], dynamic: [] },
            ctx: { workplaceDisplay: "", messages: [] },
            savedModelId: RUN_MODEL_ID,
            registry: tokenRegistry,
        };

        // 跨重启语义：清掉进程内热层（≈ 进程重启）、只留 KKV，读口仍报同一 API 值
        sessionApiPromptTokenCache.clearAll();
        const afterRestart = await resolveCompleted(SESSION_ID, params);
        assert.equal(afterRestart.source, "api");
        assert.equal(afterRestart.tokenCount, 4242);
        assert.equal(afterRestart.estimated, false);

        const resolved = await resolveCompleted(SESSION_ID, params);
        assert.equal(resolved.source, "api");
        assert.equal(resolved.tokenCount, 4242);

        // di 测试改道：注入回调随触发器收编进类内取值属性而退役（models /
        // promptTokenUsage 行间取）——上下文窗口由 beforeEach 种的 saved model 行
        // （contextWindowTokens=100000）提供，用量读口与 resolve 同链。
        const trigger = new TokenRatioConditionTrigger({ tokenRatio: 0.01 });
        // 4242 > floor(100000*0.01)=1000 → true；且与 resolve 同读 API
        assert.equal(
            unwrap(await trigger.shouldTrigger(session, {
                sessionId: SESSION_ID,
                modelContext: {
                    workspaceModelId: RUN_MODEL_ID,
                    savedModelId: RUN_MODEL_ID,
                },
                promptInput: { messages: [] },
                layout: { persist: [], dynamic: [] },
                ctx: { workplaceDisplay: "", messages: [] },
            })),
            true,
        );
    });

    it("T-T4 (persistMessages=false): overlay completed run 不落热层/KKV", async () => {
        const session = new InMemoryAgentSession();
        unwrap(await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build()));

        // 两步 run：step1 tool_use（usage 4000，chokepoint ② 落 tool_results 后）、
        // step2 收尾文本（usage 5000）。观察点用 STEP_COMMITTED 事件而非压缩评估
        // 回调——压缩评估本身有 persistMessages 守卫（overlay run 不进），而
        // tool_results 相位的事件恰在 anchorStepUsage 之后发布：此刻 run 末
        // invalidate 还没跑，热层若有 overlay 回锚值必被抓到。
        const model = createMockModel([
            {
                blocks: [
                    {
                        type: "tool_use",
                        id: "tu1",
                        name: "demo",
                        input: {},
                    },
                ],
                raw: {},
                usage: { promptTokens: 4_000 },
            },
            {
                blocks: [{ type: "text", text: "done" }],
                raw: {},
                usage: { promptTokens: 5_000 },
            },
        ]);

        const midRunAnchors: Array<unknown> = [];
        const bus = new SimpleEventBus();
        bus.subscribe(
            EVENT_AGENT_STEP_COMMITTED,
            (payload: AgentStepCommittedPayload) => {
                if (payload.phase === "tool_results") {
                    midRunAnchors.push(sessionApiPromptTokenCache.get(SESSION_ID));
                }
            },
        );

        const registry = mountToolRegistry();
        registry.register({
            name: "demo",
            description: () => "demo tool",
            inputSchema: z.object({}),
            run: async () => ({}) as never,
        });

        const runner = registerRunnerDeps({
            session,
            modelRequests: model,
            registry,
            toolCtx: mockToolCtx(mockVfs()),
            eventBus: bus,
        });

        const result = unwrap(await runner.run({
            maxSteps: 5,
            definition: minimalDefinition(),
            ...defaultRunScope,
            persistMessages: false,
        }));
        assert.equal(result.stopReason, "completed");
        assert.ok(
            midRunAnchors.length > 0,
            "step1 的 tool_results 提交事件应至少触发一次"
        );
        // run 进行中：step1 的 anchorStepUsage（chokepoint ②）已执行、run 末
        // invalidate 未跑——此刻热层必须仍为空，overlay 的 usage 不得中途落盘。
        assert.ok(
            midRunAnchors.every((entry) => entry === undefined),
            `overlay run 中途热层不得有回锚值：${JSON.stringify(midRunAnchors)}`
        );
        // run 末：overlay（内存会话）的 usage 不落持久层——热层与 session KKV
        // 行都不写（终值写守卫缺失时此处必红：completed + picked 有值会走 if 分支）。
        assert.equal(sessionApiPromptTokenCache.get(SESSION_ID), undefined);
        assert.equal(await rawPromptTokenRow(), null);
    });

    it("T-T5: cancelled → clear，resolve 回退 local（不保留旧 API）", async () => {
        await seedPromptTokenEntry(7777);

        const session = new InMemoryAgentSession();
        unwrap(await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build()));

        const model = createMockModel([
            {
                blocks: [{ type: "text", text: "should-not-run" }],
                raw: {},
                usage: { promptTokens: 9999 },
            },
        ]);

        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const runner = registerRunnerDeps({
            session,
            modelRequests: model,
            registry,
            toolCtx: mockToolCtx(mockVfs()),
        });

        const controller = new AbortController();
        controller.abort();
        const result = unwrap(await runner.run({
            maxSteps: 3,
            definition: minimalDefinition(),
            ...defaultRunScope,
            scope: AbortScopeFactory.create({ controller }),
        }));
        assert.equal(result.stopReason, "cancelled");
        assert.equal(sessionApiPromptTokenCache.get(SESSION_ID), undefined);
        // 非 completed 收尾必须连 KKV 行一起清：否则重启后从 KKV 读回旧值
        assert.equal(await rawPromptTokenRow(), null);

        // di 测试改道：家族计数器注册中心退役内部行，改 TokenizerRegistry 登记表常量（与生产 prompt-usage 同款；beforeEach 经 mount 助手 mount）。
        const tokenRegistry = TokenizerRegistry;
        const resolved = await resolveCompleted(SESSION_ID, {
            layout: { persist: [], dynamic: [] },
            ctx: { workplaceDisplay: "", messages: [] },
            savedModelId: RUN_MODEL_ID,
            registry: tokenRegistry,
        });
        assert.equal(resolved.source, "local");
    });

    it("T-T5 (max_steps): max_steps → clear，resolve 回退 local（不保留旧 API）", async () => {
        await seedPromptTokenEntry(7777);

        const session = new InMemoryAgentSession();
        unwrap(await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build()));

        const model = createMockModel([
            {
                blocks: [
                    {
                        type: "tool_use",
                        id: "tu1",
                        name: "write",
                        input: { path: "/out.txt", content: "done" },
                    },
                ],
                raw: {},
                usage: { promptTokens: 9999 },
            },
        ]);

        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const runner = registerRunnerDeps({
            session,
            modelRequests: model,
            registry,
            toolCtx: mockToolCtx(mockVfs()),
        });

        const result = unwrap(await runner.run({
            maxSteps: 1,
            definition: minimalDefinition(),
            ...defaultRunScope,
        }));
        assert.equal(result.stopReason, "max_steps");
        assert.equal(sessionApiPromptTokenCache.get(SESSION_ID), undefined);
        // 非 completed 收尾必须连 KKV 行一起清：否则重启后从 KKV 读回旧值
        assert.equal(await rawPromptTokenRow(), null);

        // di 测试改道：家族计数器注册中心退役内部行，改 TokenizerRegistry 登记表常量（与生产 prompt-usage 同款；beforeEach 经 mount 助手 mount）。
        const tokenRegistry = TokenizerRegistry;
        const resolved = await resolveCompleted(SESSION_ID, {
            layout: { persist: [], dynamic: [] },
            ctx: { workplaceDisplay: "", messages: [] },
            savedModelId: RUN_MODEL_ID,
            registry: tokenRegistry,
        });
        assert.equal(resolved.source, "local");
    });

    it("T-T5b: FAILED/throw 后必 clear，resolve 回退 local", async () => {
        await seedPromptTokenEntry(8888);

        const session = new InMemoryAgentSession();
        unwrap(await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build()));

        const model: Pick<DefaultModelRequestService, "request"> = {
            request: mock.fn(() => modelRequest(() => {
                throw new Error("upstream boom");
            })),
        };

        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const runner = registerRunnerDeps({
            session,
            modelRequests: model,
            registry,
            toolCtx: mockToolCtx(mockVfs()),
        });

        await assert.rejects(
            () =>
                runner.run({
                    maxSteps: 3,
                    definition: minimalDefinition(),
                    ...defaultRunScope,
                }),
            /upstream boom/,
        );
        assert.equal(sessionApiPromptTokenCache.get(SESSION_ID), undefined);
        // 非 completed 收尾必须连 KKV 行一起清：否则重启后从 KKV 读回旧值
        assert.equal(await rawPromptTokenRow(), null);

        // di 测试改道：家族计数器注册中心退役内部行，改 TokenizerRegistry 登记表常量（与生产 prompt-usage 同款；beforeEach 经 mount 助手 mount）。
        const tokenRegistry = TokenizerRegistry;
        const resolved = await resolveCompleted(SESSION_ID, {
            layout: { persist: [], dynamic: [] },
            ctx: { workplaceDisplay: "", messages: [] },
            savedModelId: RUN_MODEL_ID,
            registry: tokenRegistry,
        });
        assert.equal(resolved.source, "local");
    });
});

/**
 * 每 step usage 回锚（统计优先口径，2026-09-29）：run 内 step N 请求完成的
 * usage 必须在该 step 全部落库后写进热层/KKV，让 step N+1 的压缩评估直接
 * 命中 api 档——不再为读数付本地整串计数。
 */
describe("AgentRunner 每 step usage 回锚", () => {
    beforeEach(async () => {
        mountTokenizerRegistryForTests({ families: { tiktoken: chunkCountingFakeFactory("tiktoken").factory } });
        sessionApiPromptTokenCache.clearAll();
        sessionKkv = createMemorySessionKkv();
        // di 测试改道：savedModels 走真仓储（repos 行不再拦 noop 假件）——每用例清同 id
        // 旧行再种 RUN_MODEL_ID 的启用行；contextWindow=100000 供 trigger 经 models
        // 行读真值（原注入回调随触发器收编进类内取值属性而退役）。
        const savedModels = new SqliteModelRepository(new TdbcTemplate(getNovelMasterTestContext().conn));
        unwrap(await savedModels.deleteByParams({ id: RUN_MODEL_ID }));
        unwrap(await savedModels.insert({
            id: RUN_MODEL_ID,
            providerId: BUILTIN_PROVIDER_UUID_ANTHROPIC,
            vendorModelId: "claude-test",
            modelName: "test-model",
            settings: {
                schemaVersion: 2,
                internal: { contextWindowTokens: 100000, tokenCounterMode: "auto" },
                generation: { sampling: { enabled: false }, thinkingLevel: "off" },
            },
            enabled: true,
            createdAtMs: 0,
            updatedAtMs: 0,
        }));
    });

    afterEach(() => {
        sessionApiPromptTokenCache.clearAll();
    });

    it("两步 run：step2 的压缩评估命中 step1 回锚的 api 基线（含增量），run 末终值带锚点", async () => {
        const session = new InMemoryAgentSession();
        unwrap(await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build()));

        // step1：tool_use（usage 4000）→ step2：收尾文本（usage 5000）
        const model = createMockModel([
            {
                blocks: [
                    {
                        type: "tool_use",
                        id: "tu1",
                        name: "demo",
                        input: {},
                    },
                ],
                raw: {},
                usage: { promptTokens: 4_000 },
            },
            {
                blocks: [{ type: "text", text: "done" }],
                raw: {},
                usage: { promptTokens: 5_000 },
            },
        ]);

        // di 测试改道：家族计数器注册中心退役内部行，改 TokenizerRegistry 登记表常量（与生产 prompt-usage 同款；beforeEach 经 mount 助手 mount）。
        const tokenRegistry = TokenizerRegistry;
        const seen: { tokenCount: number; counterKind: string }[] = [];

        const registry = mountToolRegistry();
        registry.register({
            name: "demo",
            description: () => "demo tool",
            inputSchema: z.object({}),
            run: async () => ({}) as never,
        });

        const runner = registerRunnerDeps({
            session,
            modelRequests: model,
            registry,
            toolCtx: mockToolCtx(mockVfs()),
            compactionConditions: {
                async shouldRequestCompaction(_s, evaluation) {
                    const resolved = await resolveCompleted(
                        evaluation.sessionId,
                        {
                            layout: evaluation.layout,
                            ctx: evaluation.ctx,
                            savedModelId: evaluation.modelContext.savedModelId,
                            registry: tokenRegistry,
                            ...(evaluation.tools != null
                                ? { tools: evaluation.tools }
                                : {}),
                        }
                    );
                    seen.push({
                        tokenCount: resolved.tokenCount,
                        counterKind: resolved.counterKind,
                    });
                    return Result.ok(false);
                },
                async getHideStartDepth() {
                    return Result.ok(6);
                },
            },
            messages: {
                listBySession: async () => [],
            } as unknown as MessageService,
        });

        const result = unwrap(await runner.run({
            maxSteps: 5,
            definition: minimalDefinition(),
            ...defaultRunScope,
        }));
        assert.equal(result.stopReason, "completed");
        assert.equal(seen.length, 2, "两步各评估一次");

        // step1：无基线 → 本地估算档（counterKind 是驱动家族名，非 api）
        assert.notEqual(seen[0]!.counterKind, "api");

        // step2：step1 的 usage（4000）已回锚 → api 基线 + 锚点后追加消息的增量
        assert.equal(
            seen[1]!.counterKind,
            "api",
            "step1 回锚后，step2 评估必须命中 api 档（零计数）"
        );
        assert.ok(
            seen[1]!.tokenCount > 4_000,
            "api 读值 = 基线 4000 + step1 追加消息（assistant + tool_results）的增量"
        );

        // run 末终值：step2 的 usage 5000，锚点 = step2 提示词末条消息 seq（3）
        const row = await parsedPromptTokenRow();
        assert.equal(row?.promptTokens, 5_000);
        assert.equal(row?.anchorSeq, 3);
        assert.equal(row?.savedModelId, RUN_MODEL_ID);
    });
});

/**
 * G-1：「runner → trigger → 读口」这条真实接线此前零覆盖——把
 * `agent-runner.ts` 里 `tools` 行删掉、或撤掉 sessionKkv 行的登记
 * （registerInternalRow("sessionKkv", …)），不会有任何测试变红。
 *
 * 本组用**真实链路**（真 runner + 真 TokenRatioConditionTrigger + 真读口）
 * 把这两处钉住；自验方式：临时注释掉其中任一处，本组用例必须变红。
 * （repo-as-parameter 归位后 sessionKkv 不再经评估入参递进——触发器经内部行
 * sessionKkv 自取，测试钉的是行的登记接线，与原「runner 递入」同一实例同语义。）
 */
describe("AgentRunner → TokenRatioConditionTrigger → 读口 接线 (G-1)", () => {
    beforeEach(async () => {
        mountTokenizerRegistryForTests({ families: { tiktoken: chunkCountingFakeFactory("tiktoken").factory } });
        sessionApiPromptTokenCache.clearAll();
        sessionKkv = createMemorySessionKkv();
        // di 测试改道：savedModels 走真仓储（repos 行不再拦 noop 假件）——每用例清同 id
        // 旧行再种 RUN_MODEL_ID 的启用行；contextWindow=100000 供 trigger 经 models
        // 行读真值（原注入回调随触发器收编进类内取值属性而退役）。
        const savedModels = new SqliteModelRepository(new TdbcTemplate(getNovelMasterTestContext().conn));
        unwrap(await savedModels.deleteByParams({ id: RUN_MODEL_ID }));
        unwrap(await savedModels.insert({
            id: RUN_MODEL_ID,
            providerId: BUILTIN_PROVIDER_UUID_ANTHROPIC,
            vendorModelId: "claude-test",
            modelName: "test-model",
            settings: {
                schemaVersion: 2,
                internal: { contextWindowTokens: 100000, tokenCounterMode: "auto" },
                generation: { sampling: { enabled: false }, thinkingLevel: "off" },
            },
            enabled: true,
            createdAtMs: 0,
            updatedAtMs: 0,
        }));
    });

    afterEach(() => {
        sessionApiPromptTokenCache.clearAll();
    });

    /**
   * G-1 两条用例都走「真 trigger + 真读口」，只在返回前把读数记下来。
   *
   * 阈值一律设成必触发（tokenRatio 极小 + 超大 contextWindow），保证压缩
   * 评估一定走到读口、不被 `return false` 短路——否则「接线断了」会伪装成
   * 「读口压根没被调」。
   */
    // di 测试改道：注入回调随触发器收编进类内取值属性而退役——上下文窗口由 beforeEach
    // 种的 saved model 行（contextWindowTokens=100000）提供；tokenRatio 0.0001 ⇒ 阈值
    // floor(100000*0.0001)=10，4242 的 api 值必触发（原「超大 contextWindow」同效）。
    const MUST_TRIGGER_OPTIONS = {
        tokenRatio: 0.0001,
    };

    it("T-G1a: 重启（clearAll）后第二轮的压缩评估仍用 KKV 里的 api 值", async () => {
        // 第一轮：正常 completed，落下 4242 的 api 值。
        const firstSession = new InMemoryAgentSession();
        unwrap(await firstSession.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build()));
        const firstModel = createMockModel([
            {
                blocks: [{ type: "text", text: "done" }],
                raw: {},
                usage: { promptTokens: 4242 },
            },
        ]);
        const firstRegistry = mountToolRegistry();
        BuiltinTools.ensure();
        const firstRunner = registerRunnerDeps({
            session: firstSession,
            modelRequests: firstModel,
            registry: firstRegistry,
            toolCtx: mockToolCtx(mockVfs()),
        });
        const first = unwrap(await firstRunner.run({
            maxSteps: 3,
            definition: minimalDefinition(),
            ...defaultRunScope,
        }));
        assert.equal(first.stopReason, "completed");
        assert.equal((await parsedPromptTokenRow())?.promptTokens, 4242);

        // 模拟重启：进程内热层清空，只留 KKV。
        sessionApiPromptTokenCache.clearAll();
        assert.equal(
            sessionApiPromptTokenCache.get(SESSION_ID),
            undefined,
            "热层应已清空，接下来只能靠 KKV"
        );

        // 第二轮：真实链路（触发器经内部行 sessionKkv 自取 → 读口）必须命中 KKV 的
        // api 值 4242，而不是回退本地估算（本地档远小于 4242）。
        const secondSession = new InMemoryAgentSession();
        unwrap(await secondSession.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go again")).build()));
        const secondModel = createMockModel([
            {
                blocks: [{ type: "text", text: "done" }],
                raw: {},
                usage: { promptTokens: 5000 },
            },
        ]);

        // di 测试改道：家族计数器注册中心退役内部行，改 TokenizerRegistry 登记表常量（与生产 prompt-usage 同款；beforeEach 经 mount 助手 mount）。
        const tokenRegistry = TokenizerRegistry;
        const seen: { tokenCount: number; counterKind: string }[] = [];
        const realTrigger = new TokenRatioConditionTrigger(MUST_TRIGGER_OPTIONS);

        const messagesStub = {
            listBySession: async () => [],
        } as unknown as MessageService;

        const secondRegistry = mountToolRegistry();
        BuiltinTools.ensure();
        const secondRunner = registerRunnerDeps({
            session: secondSession,
            modelRequests: secondModel,
            registry: secondRegistry,
            toolCtx: mockToolCtx(mockVfs()),
            compactionConditions: {
                // 代理真实 trigger：先按同一 evaluation 读一次口记录读数，再委托给
                // 真 trigger 走它自己的判定——读数与判定走的是同一条链路。
                async shouldRequestCompaction(session, evaluation) {
                    const resolved = await resolveCompleted(
                        evaluation.sessionId,
                        {
                            layout: evaluation.layout,
                            ctx: evaluation.ctx,
                            savedModelId: evaluation.modelContext.savedModelId,
                            registry: tokenRegistry,
                            ...(evaluation.tools != null
                                ? { tools: evaluation.tools }
                                : {}),
                        },
                    );
                    seen.push({
                        tokenCount: resolved.tokenCount,
                        counterKind: resolved.counterKind,
                    });
                    return realTrigger.shouldTrigger(session, evaluation);
                },
                async getHideStartDepth() {
                    return Result.ok(6);
                },
            },
            messages: messagesStub,
        });

        const second = unwrap(await secondRunner.run({
            maxSteps: 3,
            definition: minimalDefinition(),
            ...defaultRunScope,
        }));
        assert.equal(second.stopReason, "completed");

        assert.ok(seen.length > 0, "压缩评估应至少被调一次");
        for (const reading of seen) {
            assert.equal(
                reading.counterKind,
                "api",
                "热层已清空 → 必须从 KKV 读回 api 值（否则说明 sessionKkv 没接上）"
            );
            assert.equal(reading.tokenCount, 4242);
        }
    });

    it("T-G1b: tool description 变长 → 压缩评估的本地档 tokenCount 明显变大（tools 接上了）", async () => {
        // di 测试改道：家族计数器注册中心退役内部行，改 TokenizerRegistry 登记表常量（与生产 prompt-usage 同款；beforeEach 经 mount 助手 mount）。
        const tokenRegistry = TokenizerRegistry;

        /**
     * 跑一轮真实链路，返回压缩评估读口读到的本地档 tokenCount。
     *
     * 两次调用之间**只改 registry 里那个工具的 description 长度**——提示词、
     * 会话、模型桩、trigger 全部相同。差值即 `tools` 段进序列化串的贡献：
     * 把 agent-runner 里 `tools` 那行删掉，两次读数会完全相等 → 用例变红。
     */
        const runAndReadLocalCount = async (
            description: string
        ): Promise<{ tokenCount: number; toolCount: number }> => {
            const readings: { tokenCount: number; toolCount: number }[] = [];
            const realTrigger = new TokenRatioConditionTrigger(MUST_TRIGGER_OPTIONS);
            const session = new InMemoryAgentSession();
            unwrap(await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build()));
            const model = createMockModel([
                {
                    blocks: [{ type: "text", text: "done" }],
                    raw: {},
                },
            ]);
            const registry = mountToolRegistry();
            registry.register({
                name: "demo",
                description: () => description,
                inputSchema: z.object({}),
                run: async () => ({}) as never,
            });
            const runner = registerRunnerDeps({
                session,
                modelRequests: model,
                registry,
                toolCtx: mockToolCtx(mockVfs()),
                compactionConditions: {
                    async shouldRequestCompaction(s, evaluation) {
                        const resolved = await resolveCompleted(
                            evaluation.sessionId,
                            {
                                layout: evaluation.layout,
                                ctx: evaluation.ctx,
                                savedModelId: evaluation.modelContext.savedModelId,
                                registry: tokenRegistry,
                                ...(evaluation.tools != null
                                    ? { tools: evaluation.tools }
                                    : {}),
                            },
                        );
                        readings.push({
                            tokenCount: resolved.tokenCount,
                            toolCount: evaluation.tools?.length ?? 0,
                        });
                        return realTrigger.shouldTrigger(s, evaluation);
                    },
                    async getHideStartDepth() {
                        return Result.ok(6);
                    },
                },
                messages: {
                    listBySession: async () => [],
                } as unknown as MessageService,
            });
            // 清掉上一轮可能落下的 api 值：两轮都强制走本地档，比的才是 tools 段。
            await SessionApiPromptTokenEntry.invalidate(sessionKkv, SESSION_ID);
            const result = unwrap(await runner.run({
                maxSteps: 3,
                definition: minimalDefinition(),
                ...defaultRunScope,
            }));
            assert.equal(result.stopReason, "completed");
            assert.ok(readings.length > 0, "压缩评估应至少被调一次");
            return readings[0]!;
        };

        const shortRun = await runAndReadLocalCount("短描述");
        const longRun = await runAndReadLocalCount("长描述".repeat(3000));

        assert.equal(shortRun.toolCount, 1, "runner 应把 registry 里的 1 个工具传下去");
        assert.equal(longRun.toolCount, 1);
        assert.ok(
            longRun.tokenCount > shortRun.tokenCount * 10,
            `tools 段应进压缩评估的估算串：short=${shortRun.tokenCount} long=${longRun.tokenCount}`
        );
    });
});

/**
 * r4-core-2（P1）：run 侧曾把 assemble 顺产的 `fingerprint` 丢在解构外，
 * `promptRenderCtx` 里也没有 `workplaceFingerprint` → 压缩评估链（token-ratio
 * trigger 消费 `evaluation.ctx`）全程无指纹：既不命中估算记忆、也不走增量
 * 分解，①②批的收益在 run 侧评估链归零。
 *
 * 本组钉住那一行透传：真 runner + 真 assemble（走 KKV 缓存命中）+ 真读口。
 * 自验方式：删掉 `promptRenderCtx` 里的 `workplaceFingerprint` 一行，本组必红。
 */
describe("AgentRunner → 压缩评估 ctx 的组装指纹透传 (r4-core-2)", () => {
    beforeEach(() => {
        mountTokenizerRegistryForTests({ families: { tiktoken: chunkCountingFakeFactory("tiktoken").factory } });
        sessionApiPromptTokenCache.clearAll();
        sessionKkv = createMemorySessionKkv();
        chatTokenEstimateMemo.clear();
    });

    afterEach(() => {
        sessionApiPromptTokenCache.clearAll();
        chatTokenEstimateMemo.clear();
    });

    it("评估那次 resolve 收到的 ctx.workplaceFingerprint 非空、等于 assemble 产物、且增量分解的按指纹缓存被填充", async () => {
        // sessionId 三合一（workplaceScope / kkvScope 都指自身）：assemble 的
        // kkvSessionId = session.kkvScopeSessionId，必须与下面预置的 KKV 同键。
        const session = new InMemoryAgentSession(SESSION_ID);
        unwrap(await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build()));

        // 规则只存在条目上：真文件树落条目供评估，file_cache 按绝对路径预置——assemble 走
        // 「缓存命中」路径；本用例锁的是「指纹有没有传下去」，不是组装本身。
        const FIXED_MTIME = 1_700_000_000_000;
        const body = "正文甲".repeat(30);
        const SNAP_PATH = `${VfsRoots.sessionWorkplace(PROJECT_ID, SESSION_ID)}/a.md`;
        unwrap(await getNovelMasterTestContext().globalVfs().write(SNAP_PATH, body));
        unwrap(await sessionKkv.set(
            SESSION_ID,
            SESSION_KKV_DOMAIN_FILE_CACHE,
            FileCacheCodec.fileCacheKey("full", SNAP_PATH),
            FileCacheCodec.serializeFileCachePayload({ body, mtimeMs: FIXED_MTIME })
        ));

        const model = createMockModel([
            {
                blocks: [{ type: "text", text: "done" }],
                raw: {},
            },
        ]);
        // di 测试改道：家族计数器注册中心退役内部行，改 TokenizerRegistry 登记表常量（与生产 prompt-usage 同款；beforeEach 经 mount 助手 mount）。
        const tokenRegistry = TokenizerRegistry;
        const evaluatedFingerprints: Array<string | undefined> = [];

        const runner = registerRunnerDeps({
            session,
            modelRequests: model,
            registry: mountToolRegistry(),
            toolCtx: mockToolCtx(mockVfs()),
            compactionConditions: {
                async shouldRequestCompaction(_session, evaluation) {
                    evaluatedFingerprints.push(evaluation.ctx.workplaceFingerprint);
                    // 与真 trigger 同款消费口径（preferEstimate + tools，会话 KKV 由读口
                    // 经内部行自取）：
                    // 指纹若真到了 ctx，这里就会走增量分解并按指纹回填估读缓存。
                    await resolveCompleted(
                        evaluation.sessionId,
                        {
                            layout: evaluation.layout,
                            ctx: evaluation.ctx,
                            savedModelId: evaluation.modelContext.savedModelId,
                            registry: tokenRegistry,
                            ...(evaluation.tools != null
                                ? { tools: evaluation.tools }
                                : {}),
                        },
                        { preferEstimate: true },
                    );
                    return Result.ok(false);
                },
                async getHideStartDepth() {
                    return Result.ok(6);
                },
            },
            messages: {
                listBySession: async () => [],
            } as unknown as MessageService,
        });

        const result = unwrap(await runner.run({
            maxSteps: 1,
            definition: {
                name: "test",
                // 开 workplace 块：否则 assemble 短路返回空指纹，本用例的牙就没了。
                prompts: { workplace: "【done】", persist: [], dynamic: [] },
            },
            ...defaultRunScope,
        }));
        assert.equal(result.stopReason, "completed");
        assert.ok(
            evaluatedFingerprints.length >= 1,
            "压缩评估应至少被调一次（否则本用例观察不到 ctx）"
        );

        const expected = `${SNAP_PATH}|full|${FIXED_MTIME}|${body.length}`;
        for (const fingerprint of evaluatedFingerprints) {
            assert.equal(
                typeof fingerprint,
                "string",
                "评估 ctx 必须带 workplaceFingerprint（run 侧不得丢指纹）"
            );
            assert.ok(
                (fingerprint ?? "").length > 0,
                "评估 ctx 的 workplaceFingerprint 必须非空"
            );
            assert.equal(
                fingerprint,
                expected,
                "指纹应逐字等于 assemble 产物（path|status|mtimeMs|bodyLength）"
            );
            assert.ok(
                chatTokenEstimateMemo.lookupWorkplaceEstimateByFingerprint(fingerprint!) != null,
                "增量分解的按指纹估读缓存应被填充（证明指纹真到了 resolve，而非只到 trigger）"
            );
        }
    });
});
