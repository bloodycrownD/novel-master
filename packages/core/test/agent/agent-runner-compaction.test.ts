/**
 * T-AR1：条件压缩段触发时调 runCompaction（不再调 eventOrchestrator.emit）。
 *
 * 独立成文件的原因：要用 `mock.module` 把压缩执行 ops 的 `run` 替换成 spy，
 * 必须在 import agent-runner 之前执行 mock 注册，参照
 * `user-ops-operation-log-no-diff-hotpath.test.ts` 的范式。
 *
 * §8.2 B1-2 后 runner 构造体绑定 createCompactionOps 产出的 ops（deps 元组
 * 构造期绑死），mock 目标随实现本体同迁 manager 层 run-compaction.manager。
 *
 * 断言口径（对齐 SPEC L272 / Step 4）：
 * 1. `runCompaction` 被调用一次；
 * 2. 收到的 `hideStartDepth` 与 evaluator.getHideStartDepth() 一致；
 * 3. CreateAgentRunnerDeps 已无 eventOrchestrator 字段，run 正常完成即说明
 *    agent-runner 不再经事件编排器走压缩路径。
 */
import assert from "node:assert/strict";
import type { AgentRunResult } from "@/api/model/agent/agent-run-result.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import {  after, describe, it, mock  } from "node:test";
import {  unwrap  } from "../helpers/result-unwrap.js";
import {  Result  } from "../../src/api/common/errors/result.js";
// di 测试改道（拍板⑪）：runner 行依赖改从登记表取，假件经 freshCore / registerInternalRow 登记；
// savedModels 走 noop 启用假件（run 前奏对悬空引用 fail-fast 后，findById→null 会在发请求前被拦）。
import type { CoreSet } from "@/api/registry/core-set.port.js";
import type { CompactionConditionEvaluator } from "@/internal/domain/manager/compaction-conditions/compaction-condition-evaluator.manager.js";
import type { MessageRuntimeService } from "../../src/api/service/message/port/message-runtime.port.js";
import { AgentDefinition } from "@novel-master/core/model/agent";
import {  type BuiltinToolContext  } from "../../src/internal/domain/manager/tool/core/builtin-tool-context.manager.js";
import type { LlmProtocolManager } from "../../src/internal/domain/manager/model/llm-protocol.manager.js";
import type { LlmChatRequest } from "../../src/internal/domain/model/llm/llm-chat-request.js";
import type { InFlightRequest } from "../../src/api/common/cancel/in-flight-request.js";
import {  LlmProvider  } from "../../src/api/model/provider/provider.js";
import type { ProviderManager } from "../../src/internal/domain/manager/provider/provider.manager.js";
/** 模型请求假件：现行 runner 经 llmProtocolManager 行发请求（modelRequestService 行已随
 * model-request 中间层退役，4c8e7b275）；假件收 LlmChatRequest、回在途请求契约。 */
type ModelRequestStub = { request: (req: LlmChatRequest) => InFlightRequest<LlmChatResult> };

import { modelRequest } from "./model-request-stub.js";
import {  type LlmChatResult  } from "../../src/api/model/llm/index.js";
import type { VfsManager } from "@/internal/domain/manager/vfs/vfs.manager.js";

/** 捕获压缩 ops.run 调用参数，供断言。 */
const runCompactionCalls: Array<{
    params: {
        sessionId: unknown;
        hideStartDepth?: unknown;
        trigger?: unknown;
    };
}> = [];

const runCompactionMock = mock.fn(
    async (
        params: {
            sessionId: unknown;
            hideStartDepth?: unknown;
            trigger?: unknown;
        },
    ) => {
        runCompactionCalls.push({ params });
        return { ok: true };
    },
);

// 必须在 import 任何会间接触发 run-compaction 模块加载的代码之前注册 mock。
// agent-runner 构造体绑 ops（§8.2 B1-2），mock 的是 manager 层 ops 工厂。
// di 测试改道：装配改「行间现造 CompactionOps」（原 createCompactionOps 工厂随「不许工厂函数
// 造对象」红线退役），mock 面随之从工厂换成类——runner 的 new CompactionOps() 命中本类，
// run 转发计数桩（记录口径不变：runCompactionCalls）。
mock.module("../../src/internal/domain/manager/compaction-conditions/run-compaction.manager.js", {
    namedExports: {
        CompactionOps: class {
            run = runCompactionMock;
        },
    },
});

// fixture（→ novel-master → @novel-master/core）与 fresh-core（→ @novel-master/core/registry
// → core-rows → run-compaction.service）的静态 import 都会在 mock 注册前把 run-compaction
// 真模块装进 ESM 缓存，mock 拦不住已加载模块——必须统统挪到 mock.module 之后动态加载。
const { getNovelMasterTestContext, novelMasterTestFixture } = await import("../helpers/novel-master-fixture.js");
const { freshCore, getInternalRow, registerInternalRow } = await import("../helpers/fresh-core.js");
const { noopModelRepository } = await import("../helpers/noop-model-repo.js");

import type { AgentRunOptions } from "@/internal/domain/manager/agent/agent-runner.manager.js";
import type { ToolRegistry } from "@/internal/domain/manager/tool/core/tool-registry.manager.js";
const { DefaultAgentRunner } = await import("@/internal/domain/manager/agent/agent-runner.manager.js");
// InMemoryAgentSession 只服务测试，已不在 core/agent 公开面；直接从源模块取（与其余 agent-runner 用例同款）。
const { InMemoryAgentSession } = await import(
    "../../src/internal/domain/component/agent/agent-in-memory-session.js"
);
const { TextBlocks } = await import("@novel-master/core/model/message");
const { BuiltinTools } = await import("@/internal/domain/manager/tool/core/register-builtin-tools.manager.js");
import { mountToolRegistry } from "../helpers/split-tool-registry.js";
import { NovelMasterChatMessage } from '@novel-master/core/model/message';
const { createMemorySessionKkv } = await import(
    "../helpers/prompt-layout-test-helpers.js"
);
// RT-02 牙齿用例必须装**真实** VisibleFloorTrigger（纯 stub 的 evaluator 从不
// list()，第二次读根本不存在 ⇒ listCalls 恒等于 stepCount，断言无牙）。
// di 测试改道：评估组合装配在服务类内、依赖改经登记表取件（构造注入撤除），
// visibleFloor 策略改经真 compactionConditions 行落库（见 seedVisibleFloorPolicy）。

const RUN_MODEL_ID = "anthropic/claude";
const MOCK_PROJECT_ID = "test-project";
const MOCK_SESSION_ID = "test-session";

function minimalDefinition(): AgentDefinition {
    return {
        name: "test",
        prompts: { persist: [], dynamic: [] },
    };
}

function mockVfs(): VfsManager {
    const files = new Map<string, string>();
    return {
        async read(path: string) {
            const content = files.get(path) ?? "";
            return { path, content, version: 1, mtimeMs: 0 };
        },
        async write(path: string, content: string) {
            files.set(path, content);
            return { version: 1 };
        },
        async replace(path: string, oldString: string, newString: string) {
            const c = files.get(path) ?? "";
            files.set(path, c.replace(oldString, newString));
            return { version: 1, replacements: 1 };
        },
        async list() {
            return [...files.keys()];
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
        projectId: MOCK_PROJECT_ID,
        sessionId: MOCK_SESSION_ID,
    };
}

novelMasterTestFixture();

/** di 测试改道（对象装配方案「测试」节·拍板⑪）：原 CreateAgentRunnerDeps 假件逐行登记进一代新
 * 登记表（freshCore 每调一次新建一代，register 只盖同名），runner 的行依赖经类内取值属性从
 * CoreContainer 取；会话 / 工具注册表 / 工具上下文是每 run 数据参数，保持构造实参。savedModels
 * 经 repos 行按类取——run 前奏对悬空/已关闭引用 fail-fast（PROVIDER_MODEL_UNAVAILABLE，无回落），
 * findById 查不到会在发请求前被拦，所以登记只拦 ModelPort 的 noop 启用假件、其余转投真 repos。 */
function runnerDeps(
    deps: {
        readonly session: InstanceType<typeof InMemoryAgentSession> | CountingAgentSession;
        readonly modelRequests: ModelRequestStub;
        readonly registry: ToolRegistry;
        readonly toolCtx: BuiltinToolContext;
        readonly compactionConditions?: CompactionConditionEvaluator;
        readonly messages?: MessageRuntimeService;
    },
): { run: (args: Omit<AgentRunOptions, "session" | "toolNames" | "toolCtx" | "includeCompactionOrchestrator">) => Promise<Result<AgentRunResult, AppError>> } {
    const core = freshCore(getNovelMasterTestContext().conn);
    // 现行 runner 取件行：模型请求走 llmProtocolManager（旧 modelRequestService 行已退役）。
    core.register("llmProtocolManager", {
        chat: (_kind: unknown, req: LlmChatRequest) => deps.modelRequests.request(req),
    } as unknown as LlmProtocolManager);
    if (deps.compactionConditions != null) core.register("compactionConditionsService", deps.compactionConditions as unknown as CoreSet["compactionConditionsService"]);
    if (deps.messages != null) core.register("messageRuntimeService", deps.messages as unknown as CoreSet["messageRuntimeService"]);
    registerInternalRow("sessionKkv", createMemorySessionKkv());
    // di 测试改道：runner 的压缩 ops 已从「构造体绑死」改为压缩分支每 step 经内部行
    // compactionOps 现取（CoreContainer.get("compactionOps")）——上面的 mock.module 只拦
    // 「模块新加载时的类」，拦不住行工厂装载期攥住的真类实例；计数桩改走行位登记
    // （entries 优先于行缓存，run 内现取当代必命中本桩），runCompactionCalls 记录口径不变。
    registerInternalRow("compactionOps", { run: runCompactionMock } as unknown as CoreSet["compactionOps"]);
    // 模型仓储 noop 假件直接登记 modelRepository 行（旧经 repositoryManager.get(ctor) 拦截，该行已随 a768e148c 退役）。
    registerInternalRow("modelRepository", noopModelRepository());
    // 服务商假件：noop 模型回 stub-provider，真 providerManager 查库必 NOT_FOUND——
    // 登记同 id 的 stub 服务商与假密钥，让 run 走到真正的被测路径。
    const stubProvider = new LlmProvider("stub-provider", null, "openai", "https://stub.invalid/v1", "stub", {}, {}, false, 0, 0);
    registerInternalRow("providerManager", {
        queryById: async () => Result.ok(stubProvider),
        queryApiKeyByProvider: async () => Result.ok("stub-api-key"),
    } as unknown as ProviderManager);
    // 构造参数整改：runner 直构零参（生产经内部行 agentRunner 取件），四样每 run 数据
    //（session / toolNames / toolCtx / 对话轨布尔）收进本转接面的 run 入参——调用点
    // runner.run({...}) 形态不变。
    // 全局表是本线的行：freshCore install 清行缓存后，把测试挂的一代表重挂为当代行（工具派发与定义面同源）。
    registerInternalRow("toolRegistry", deps.registry);
    const runner = new DefaultAgentRunner();
    const runContext = { session: deps.session, toolNames: new Set(deps.registry.list()), toolCtx: deps.toolCtx, includeCompactionOrchestrator: true };
    return { run: (args) => runner.run({ ...runContext, ...args }) };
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

/**
 * 构造一个可控的 CompactionConditionEvaluator：首次 shouldRequestCompaction 返回 true，
 * 之后返回 false（避免后续 step 反复触发，与 stepCompactionEmitted 单次门控语义一致）。
 */
function createCompactionConditionsStub(hideStartDepth: number) {
    let firstCall = true;
    return {
        shouldRequestCompaction: mock.fn(async () => {
            const hit = firstCall;
            firstCall = false;
            return Result.ok(hit);
        }),
        getHideStartDepth: mock.fn(async () => Result.ok(hideStartDepth)),
    };
}

after(() => {
    mock.restoreAll();
});

describe("AgentRunner compaction (T-AR1)", () => {
    it("条件压缩命中时直调 runCompaction，传入 evaluator 的 hideStartDepth，不经事件编排器", async () => {
        const session = new InMemoryAgentSession();
        await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build());

        const model = createMockModel([
            {
                blocks: [{ type: "text", text: "done" }],
                raw: {},
            },
        ]);

        const registry = mountToolRegistry();
        BuiltinTools.ensure();

        const HIDE_START_DEPTH = 7;
        const compactionConditions = createCompactionConditionsStub(
            HIDE_START_DEPTH,
        );

        // messages 只需满足 runCompaction 被 mock 后不会真用到；用最小桩即可。
        // 非 null 即可让 agent-runner 走直调分支。
        // di 测试改道：runner 的 listVisibleSessionMessages 新链路每 step 必读 messages 行，桩按 Outcome 读口给「completed 空列表」。
        const messagesStub = {
            listBySession: async () => ({ kind: "completed" as const, value: [] }),
        } as unknown as MessageRuntimeService;

        const runner = runnerDeps({
            session,
            modelRequests: model,
            registry,
            toolCtx: mockToolCtx(mockVfs()),
            compactionConditions,
            messages: messagesStub,
        });

        const result = unwrap(await runner.run({
            maxSteps: 1,
            definition: minimalDefinition(),
            sessionId: MOCK_SESSION_ID,
            projectId: MOCK_PROJECT_ID,
            savedModelId: RUN_MODEL_ID,
            workspaceModelId: RUN_MODEL_ID,
        }));

        // run 正常完成（说明没有触发 "compaction requires messages" 的硬错误，
        // 也没有任何 eventOrchestrator 相关的依赖报错——CreateAgentRunnerDeps 根本没这个字段）。
        assert.equal(result.finished, true);

        // runCompaction 被调一次。
        assert.equal(runCompactionMock.mock.callCount(), 1);
        assert.equal(runCompactionCalls.length, 1);

        // 收到正确的 sessionId / hideStartDepth（projectId 不再是 runCompaction 参数）。
        const call = runCompactionCalls[0];
        assert.equal(call.params.sessionId, MOCK_SESSION_ID);
        assert.equal(call.params.hideStartDepth, HIDE_START_DEPTH);

        // T-CR8：自动压缩路径**不传 trigger**（缺省即 "auto"）——回合中段压缩
        // 不能清 rule_snapshot / file_cache，要保住前缀回合内冻结（2026-09-29 拍板）。
        // 断言用 own-property 而非 `=== undefined`：显式塞 `trigger: undefined` 也会
        // 让后者通过，但把语义钉在「根本没有这个键」上更严。
        assert.equal(
            Object.prototype.hasOwnProperty.call(call.params, "trigger"),
            false,
            "自动压缩不应传 trigger（缺省 auto 即两域保留）",
        );

        // evaluator.getHideStartDepth 在压缩分支被调一次（取 hideStartDepth 用）。
        assert.equal(compactionConditions.getHideStartDepth.mock.callCount(), 1);
        // shouldRequestCompaction 至少被调一次（每个 persist step 前都会评估）。
        assert.ok(
            compactionConditions.shouldRequestCompaction.mock.callCount() >= 1,
        );
    });
});

/**
 * RT-02 计数替身：只加一层计数，其余行为全部转发给 InMemoryAgentSession。
 *
 * 装在 `deps.session` 上 ⇒ runner `:413` 那次读与传给触发器的那次读走同一个
 * 计数器（persistMessages=true 时 runner 实测用的就是 deps.session 本身）。
 */
class CountingAgentSession extends InMemoryAgentSession {
    listCalls = 0;
    override async list() {
        this.listCalls += 1;
        return super.list();
    }
}

/**
 * 装真实 VisibleFloorTrigger 的压缩条件服务：只配 visibleFloor ⇒
 * tokenCounters / models 不会被触碰（triggersFromConditions 只在
 * tokenRatio != null 时才 new TokenRatioConditionTrigger）。
 */
async function seedVisibleFloorPolicy(visibleFloor: number): Promise<void> {
    const core = freshCore(getNovelMasterTestContext().conn);
    await core.get("compactionConditionsService").setConditions({
        schemaVersion: 4,
        enabled: true,
        visibleFloor,
        hideStartDepth: 6,
    });
}

/** 三步 run 的响应序列：step1/step2 各发一次 ls 工具，step3 收尾文本。 */
function threeStepResponses() {
    return [
        {
            blocks: [
                { type: "tool_use" as const, id: "tu1", name: "ls", input: { path: "/" } },
            ],
            raw: {},
        },
        {
            blocks: [
                {
                    type: "tool_use" as const,
                    id: "tu2",
                    name: "ls",
                    input: { path: "/sub" },
                },
            ],
            raw: {},
        },
        {
            blocks: [{ type: "text" as const, text: "done" }],
            raw: {},
        },
    ];
}

describe("AgentRunner RT-02 visibleMessageCount 透传", () => {
    // di 测试改道：runner 的 listVisibleSessionMessages 新链路每 step 必读 messages 行，桩按 Outcome 读口给「completed 空列表」。
    const messagesStub = {
        listBySession: async () => ({ kind: "completed" as const, value: [] }),
    } as unknown as MessageService;

    it("T-RT02-a（计数）：visibleFloor 配置下每个 step 只发一次全会话读", async () => {
        const session = new CountingAgentSession(MOCK_SESSION_ID);
        await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build());

        // visibleFloor: 999 —— 刻意不触发压缩：runCompaction 桩若真跑会改变步数、
        // 干扰 stepCompactionEmitted 的门控语义，把「读次数」这口锅搅浑。
        await seedVisibleFloorPolicy(999);

        const registry = mountToolRegistry();
        BuiltinTools.ensure();

        const runner = runnerDeps({
            session,
            modelRequests: createMockModel(threeStepResponses()),
            registry,
            toolCtx: mockToolCtx(mockVfs()),
            messages: messagesStub,
        });

        const result = unwrap(await runner.run({
            maxSteps: 5,
            definition: minimalDefinition(),
            sessionId: MOCK_SESSION_ID,
            projectId: MOCK_PROJECT_ID,
            savedModelId: RUN_MODEL_ID,
            workspaceModelId: RUN_MODEL_ID,
        }));

        assert.equal(result.stopReason, "completed");
        assert.equal(result.stepsExecuted, 3);

        // 牙齿：把 agent-runner 的 visibleMessageCount 透传删掉（触发器回落自己
        // list()），此处的 3 立刻变 6 并红。
        assert.equal(
            session.listCalls,
            3,
            `每 step 应只发一次全会话读，实测 ${session.listCalls} 次`,
        );
    });

    it("T-RT02-b（语义）：visibleMessageCount 透传后压缩仍按 visibleFloor 命中", async () => {
        const session = new CountingAgentSession(MOCK_SESSION_ID);
        await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build());

        // visibleFloor: 0 —— 任一可见消息即命中，防止「少读一次」被误实现成「不读」。
        await seedVisibleFloorPolicy(0);

        const registry = mountToolRegistry();
        BuiltinTools.ensure();

        const callsBefore = runCompactionCalls.length;

        const runner = runnerDeps({
            session,
            modelRequests: createMockModel(threeStepResponses()),
            registry,
            toolCtx: mockToolCtx(mockVfs()),
            messages: messagesStub,
        });

        const result = unwrap(await runner.run({
            maxSteps: 5,
            definition: minimalDefinition(),
            sessionId: MOCK_SESSION_ID,
            projectId: MOCK_PROJECT_ID,
            savedModelId: RUN_MODEL_ID,
            workspaceModelId: RUN_MODEL_ID,
        }));

        // 步数与 stopReason 口径不变。
        assert.equal(result.stopReason, "completed");
        assert.equal(result.stepsExecuted, 3);

        // 压缩确实按 visibleFloor 命中：stepCompactionEmitted 是**每 step 重置**的门控
        // （runner 循环内声明），所以 visibleFloor=0 时每 step 各命中一次 =
        // stepsExecuted 次。透传删掉后触发器回落 list() 得到同样的条数，这里不变——
        // 即「少读一次」没有变成「不读」。
        assert.equal(
            runCompactionCalls.length - callsBefore,
            result.stepsExecuted,
            "visibleFloor=0 时压缩应每 step 命中一次",
        );
    });

    /**
   * T-RT02-c（口径，CR WA-P2-01）：把 visibleFloor 钉在**条数本身**的边界上。
   *
   * T-RT02-a/b 的 visibleFloor 分别是 999 与 0，都落在阈值的极端外侧 ⇒
   * 只要 visibleMessageCount 是任意正数，两条断言都成立，「误取 prepare 之后
   * 的 visible.length」「误取 prompt 渲染后的条数」这类语义漂移测不出来。
   *
   * 这里把 N 定为夹具的可见条数本身，用 floor=N（`count > floor` 为假 ⇒ 不触发）
   * 与 floor=N-1（触发）夹住阈值：条数 ±1 的漂移必让其中一条红。
   *
   * 夹具再刻意让 promptInput.messages.length = N + 1 ≠ N（一个 persist 合成块），
   * 这样「取渲染后条数」的改法也会被 floor=N 那条当场打红。
   */
    it("T-RT02-c（口径）：visibleMessageCount 等于可见条数本身（floor=N 不触发 / floor=N-1 触发）", async () => {
        // 单步 run：一条纯文本响应，可见条数在整轮里恒定，条数口径可被精确钉住。
        const singleStepResponses = [
            {
                blocks: [{ type: "text" as const, text: "done" }],
                raw: {},
            },
        ];
        // 一个 persist 合成块 ⇒ promptInput.messages 比可见条数多一条。
        const definition: AgentDefinition = {
            name: "test",
            prompts: {
                persistEnabled: true,
                persist: [
                    { name: "prefix", type: "text", role: "user", content: "常驻前缀" },
                ],
                dynamic: [],
            },
        };

        async function runOnce(visibleFloor: number, visibleCount: number) {
            const session = new CountingAgentSession(MOCK_SESSION_ID);
            for (let i = 0; i < visibleCount; i++) {
                await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText(`go-${i}`)).build());
            }
            // N = 装配后 session 里的可见条数本身（与 runner 取值点同口径）
            const n = (await session.list()).length;

            const registry = mountToolRegistry();
            BuiltinTools.ensure();

            const callsBefore = runCompactionCalls.length;
            await seedVisibleFloorPolicy(visibleFloor);
            const runner = runnerDeps({
                session,
                modelRequests: createMockModel(singleStepResponses),
                registry,
                toolCtx: mockToolCtx(mockVfs()),
                messages: messagesStub,
            });

            const result = unwrap(await runner.run({
                maxSteps: 1,
                definition,
                sessionId: MOCK_SESSION_ID,
                projectId: MOCK_PROJECT_ID,
                savedModelId: RUN_MODEL_ID,
                workspaceModelId: RUN_MODEL_ID,
            }));
            return {
                n,
                result,
                compactionCalls: runCompactionCalls.length - callsBefore,
            };
        }

        const VISIBLE = 3;

        // 边界上沿：count === floor ⇒ `count > floor` 为假 ⇒ 不该触发。
        // 条数被多算一条（取了渲染后条数 N+1）时这里立刻红。
        const atFloor = await runOnce(VISIBLE, VISIBLE);
        assert.equal(atFloor.n, VISIBLE, "夹具 N 应等于预置的可见条数");
        assert.equal(atFloor.result.stepsExecuted, 1);
        assert.equal(
            atFloor.compactionCalls,
            0,
            `visibleFloor=N(${atFloor.n}) 时不应触发（count > floor 为假）`,
        );

        // 边界下沿：count === floor + 1 ⇒ 触发。条数被少算一条时这里立刻红。
        const belowFloor = await runOnce(VISIBLE - 1, VISIBLE);
        assert.equal(
            belowFloor.compactionCalls,
            1,
            `visibleFloor=N-1(${belowFloor.n - 1}) 时应触发一次`,
        );
    });
});
