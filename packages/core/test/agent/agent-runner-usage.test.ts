/**
 * T-S2（→ Step 4-6）：agent-runner 把 LLM 响应的 usage 透传到 session.append。
 *
 * - mock LLM 返回 result.usage → agent-runner append 后 InMemoryAgentSession
 *   最后一条 assistant message 携带 usage；
 * - mock LLM 不返回 usage（undefined）→ assistant message 不挂 usage 字段（兼容）。
 */

import assert from "node:assert/strict";
import type { AgentRunResult } from "@/api/model/agent/agent-run-result.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import {  describe, it, mock  } from "node:test";
import {  unwrap, rejectsErr  } from "../helpers/result-unwrap.js";
import {  Result  } from "../../src/api/common/errors/result.js";
import type { LlmProtocolManager } from "../../src/internal/domain/manager/model/llm-protocol.manager.js";
import type { LlmChatRequest } from "../../src/internal/domain/model/llm/llm-chat-request.js";
import { LlmProvider } from "../../src/api/model/provider/provider.js";
import type { ProviderManager } from "../../src/internal/domain/manager/provider/provider.manager.js";
import { type AgentDefinition } from "@novel-master/core/model/agent";
import {  DefaultAgentRunner  } from "@/internal/domain/manager/agent/agent-runner.manager.js";
import type { AgentRunOptions } from "@/internal/domain/manager/agent/agent-runner.manager.js";
import type { ToolRegistry } from "@/internal/domain/manager/tool/core/tool-registry.manager.js";
import {  InMemoryAgentSession  } from "../../src/internal/domain/component/agent/agent-in-memory-session.js";
import { TextBlocks, NovelMasterChatMessage } from '@novel-master/core/model/message';
import { BuiltinTools } from "@/internal/domain/manager/tool/core/register-builtin-tools.manager.js";
import { mountToolRegistry } from "../helpers/split-tool-registry.js";
import {  type BuiltinToolContext  } from "../../src/internal/domain/manager/tool/core/builtin-tool-context.manager.js";
import type { Model } from "@novel-master/core/model/provider";
import { modelRequest, type ModelRequestStub } from "./model-request-stub.js";
import { ModelDefaultSettingsFactory } from "../../src/internal/domain/component/model/model-default-settings.factory.js";
import {  type LlmChatResult  } from "../../src/api/model/llm/index.js";
import {  createMemorySessionKkv  } from "../helpers/prompt-layout-test-helpers.js";
import { type VfsManager } from "@/internal/domain/manager/vfs/vfs.manager.js";
import { SimpleEventBus } from "@novel-master/core/common"
import { EVENT_AGENT_STREAM_USAGE } from "@novel-master/core/model/events";
import {  BUILTIN_PROVIDER_UUID_OPENAI, BUILTIN_PROVIDER_UUID_ANTHROPIC  } from "../../src/internal/domain/model/provider/builtin-providers.js";
import {  SqliteModelRepository  } from "../../src/internal/domain/repository/model/impl/sqlite-model.repository.js";
import { TdbcTemplate } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
// di 测试改道（拍板⑪）：runner 行依赖改从登记表取，假件经 freshCore / registerInternalRow 登记；
// savedModels 的 stub repo 改真仓储落库（run 前奏必读），补共享内存库夹具。
import {  freshCore, getInternalRow, registerInternalRow  } from "../helpers/fresh-core.js";
import {  getNovelMasterTestContext, novelMasterTestFixture  } from "../helpers/novel-master-fixture.js";
import type { CoreSet } from "@/api/registry/core-set.port.js";

const RUN_MODEL_ID = "anthropic/claude";
const MOCK_PROJECT_ID = "test-project";
const MOCK_SESSION_ID = "test-session";

function minimalDefinition(): AgentDefinition {
    return {
        name: "test",
        prompts: { persist: [], dynamic: [] },
    };
}

const defaultRunScope = {
    sessionId: MOCK_SESSION_ID,
    projectId: MOCK_PROJECT_ID,
    savedModelId: RUN_MODEL_ID,
    workspaceModelId: RUN_MODEL_ID,
};

novelMasterTestFixture();

/** di 测试改道（对象装配方案「测试」节·拍板⑪）：原 CreateAgentRunnerDeps 假件逐行登记进一代新
 * 登记表（freshCore 每调一次新建一代，register 只盖同名），runner 的行依赖经类内取值属性从
 * CoreContainer 取；会话 / 工具注册表 / 工具上下文是每 run 数据参数，保持构造实参。
 * savedModels 的 stub repo 改真仓储落库：先清同 id 旧行（DB 按文件共享，前序用例种过同 id 行），
 * 再按 savedModelRow 种行——缺省种旧 noop stub 的「任意 id 启用实体」等价行，null = 悬空（findById 查不到）。 */
async function runnerDeps(
    deps: {
        readonly session: InMemoryAgentSession;
        readonly modelRequests: ModelRequestStub;
        readonly registry: ToolRegistry;
        readonly toolCtx: BuiltinToolContext;
        readonly eventBus?: SimpleEventBus;
        readonly savedModelRow?: Model | null;
    },
): Promise<{ run: (args: Omit<AgentRunOptions, "session" | "toolNames" | "toolCtx" | "includeCompactionOrchestrator">) => Promise<Result<AgentRunResult, AppError>> }> {
    const ctx = getNovelMasterTestContext();
    const core = freshCore(ctx.conn);
    const stubRow: Model = {
        id: RUN_MODEL_ID,
        providerId: BUILTIN_PROVIDER_UUID_ANTHROPIC,
        vendorModelId: "stub-vendor-model",
        modelName: "stub model",
        settings: ModelDefaultSettingsFactory.of("stub-vendor-model"),
        enabled: true,
        createdAtMs: 0,
        updatedAtMs: 0,
    };
    const savedModels = new SqliteModelRepository(new TdbcTemplate(ctx.conn));
    unwrap(await savedModels.deleteByParams({ id: RUN_MODEL_ID }));
    const row = deps.savedModelRow === undefined ? stubRow : deps.savedModelRow;
    if (row != null) { unwrap(await savedModels.insert(row)); }
    // 现行 runner 经 llmProtocolManager 行发请求（modelRequestService 行已随 model-request
    // 中间层退役）；假件收 LlmChatRequest、回在途请求契约（agent-runner.test 同款）。
    core.register("llmProtocolManager", {
        chat: (_kind: unknown, req: LlmChatRequest) => deps.modelRequests.request(req),
    } as unknown as LlmProtocolManager);
    if (deps.eventBus != null) core.register("eventBus", deps.eventBus as unknown as CoreSet["eventBus"]);
    registerInternalRow("sessionKkv", createMemorySessionKkv());
    // 服务商假件（agent-runner.test 同款）：runner 的 fail-fast 密钥门要求服务商带密钥——
    // 登记 stub 服务商与假密钥，让 run 走到真正的被测路径。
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

function createMockModel(responses: LlmChatResult[]): ModelRequestStub {
    let calls = 0;
    return {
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

function savedModelFixture(overrides: Partial<Model> = {}): Model {
    return {
        id: RUN_MODEL_ID,
        // 内置 OpenAI 固定 UUID → 协议推断为 openai（区别于 fallback anthropic）。
        providerId: BUILTIN_PROVIDER_UUID_OPENAI,
        vendorModelId: "gpt-5.2",
        modelName: "GPT-5.2",
        settings: ModelDefaultSettingsFactory.of("gpt-5.2"),
        enabled: true,
        createdAtMs: 0,
        updatedAtMs: 0,
        ...overrides,
    };
}

describe("agent-runner usage passthrough (T-S2)", () => {
    it("LLM 响应带 usage → assistant append 携带 usage", async () => {
        const session = new InMemoryAgentSession();
        await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build());

        const usage = { promptTokens: 10, completionTokens: 20, totalTokens: 30 };
        const model = createMockModel([
            {
                blocks: [{ type: "text", text: "hi" }],
                raw: {},
                usage,
            },
        ]);

        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const runner = await runnerDeps({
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

        assert.equal(result.stopReason, "completed");
        const msgs = await session.list();
        const assistant = msgs.find((m) => m.role === "assistant");
        assert.ok(assistant, "应 append 一条 assistant message");
        // token 字段原样透传；耗时字段自未次迭代起随 usage 一并采集（T-AR）。
        const { firstTokenMs, durationMs, ...tokenUsage } = assistant!.usage!;
        assert.ok(tokenUsage != null);
        assert.deepEqual(tokenUsage, usage);
        assert.ok(typeof firstTokenMs === "number");
        assert.ok(typeof durationMs === "number");
    });

    it("LLM 响应无 usage（undefined）→ assistant usage 仅含耗时字段（兼容）", async () => {
        const session = new InMemoryAgentSession();
        await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build());

        const model = createMockModel([
            {
                blocks: [{ type: "text", text: "hi" }],
                raw: {},
                // 不带 usage
            },
        ]);

        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const runner = await runnerDeps({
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

        assert.equal(result.stopReason, "completed");
        const msgs = await session.list();
        const assistant = msgs.find((m) => m.role === "assistant");
        assert.ok(assistant);
        // 无 token usage 时 usage 仅含两个耗时字段（token 统计不受影响）。
        const keys = Object.keys(assistant!.usage ?? {}).sort();
        assert.deepEqual(keys, ["durationMs", "firstTokenMs"]);
    });

    it("多 round tool-call 每条 assistant 各自带 usage", async () => {
        const session = new InMemoryAgentSession();
        await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build());

        const firstUsage = { promptTokens: 11, completionTokens: 22, totalTokens: 33 };
        const secondUsage = { promptTokens: 44, completionTokens: 55, totalTokens: 99 };
        const model = createMockModel([
            {
                blocks: [
                    { type: "tool_use", id: "t1", name: "ls", input: { path: "/" } },
                ],
                raw: {},
                usage: firstUsage,
            },
            {
                blocks: [{ type: "text", text: "done" }],
                raw: {},
                usage: secondUsage,
            },
        ]);

        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const runner = await runnerDeps({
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
        const msgs = await session.list();
        const assistants = msgs.filter((m) => m.role === "assistant");
        assert.equal(assistants.length, 2, "两轮各一条 assistant");
        for (const [i, expected] of [firstUsage, secondUsage].entries()) {
            const { firstTokenMs, durationMs, ...tokenUsage } = assistants[i]!.usage!;
            assert.deepEqual(tokenUsage, expected);
            assert.ok(typeof firstTokenMs === "number");
            assert.ok(typeof durationMs === "number");
        }
    });
});

describe("agent-runner 流中 usage 事件（T-M4）", () => {
    /** 每 step 捕获 runner 装配的 onStream，供用例在请求期间注入流中 usage 事件。 */
    function createStreamingMockModel(
        steps: Array<{
            streamUsage?: number[];
            result: LlmChatResult;
        }>,
    ): ModelRequestStub {
        let calls = 0;
        return {
            request: mock.fn((params: LlmChatRequest) => {
                const step = steps[calls];
                calls += 1;
                if (step == null) {
                    throw new Error("Unexpected extra model request");
                }
                return modelRequest(() => {
                    for (const completionTokens of step.streamUsage ?? []) {
                        params.onStream?.({
                            type: "CHAT:USAGE",
                            usage: { completionTokens },
                        });
                    }
                    return Result.ok(step.result);
                });
            }),
        };
    }

    it("多 step：流中 step 口径换算 run 级累计、每 step 请求 done 后补发一条 run 级终值事件", async () => {
        const session = new InMemoryAgentSession();
        await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build());
        const bus = new SimpleEventBus();
        const usagePayloads: Array<{
            sessionId: string;
            runId: string;
            completionTokens: number;
            source: string;
        }> = [];
        bus.subscribe(EVENT_AGENT_STREAM_USAGE, (p: { sessionId: string; runId: string; completionTokens: number; source: string }) => usagePayloads.push(p));

        // step1：流中累计 5→10（step 口径），done 终值 12（如流中最后一块后的校正）；
        // step1 带 tool_use 触发 step2：流中累计 3，done 终值 7。
        const model = createStreamingMockModel([
            {
                streamUsage: [5, 10],
                result: {
                    blocks: [{ type: "tool_use", id: "t1", name: "ls", input: { path: "/" } }],
                    raw: {},
                    usage: { promptTokens: 1, completionTokens: 12, totalTokens: 13 },
                },
            },
            {
                streamUsage: [3],
                result: {
                    blocks: [{ type: "text", text: "done" }],
                    raw: {},
                    usage: { promptTokens: 2, completionTokens: 7, totalTokens: 9 },
                },
            },
        ]);

        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const runner = await runnerDeps({
            session,
            modelRequests: model,
            registry,
            toolCtx: mockToolCtx(mockVfs()),
            eventBus: bus,
            });

        const result = unwrap(await runner.run({
            maxSteps: 3,
            definition: minimalDefinition(),
            stream: true,
            ...defaultRunScope,
        }));

        assert.equal(result.stopReason, "completed");
        // step1 流中（基线 0）：5、10 → done 补发 12；
        // step2 流中（基线 12）：12+3=15 → done 补发 12+7=19。
        assert.deepEqual(
            usagePayloads.map((p) => p.completionTokens),
            [5, 10, 12, 15, 19],
        );
        for (const p of usagePayloads) {
            assert.equal(p.sessionId, MOCK_SESSION_ID);
            assert.equal(p.source, "usage");
            assert.ok(p.runId.length > 0);
        }
    });

    it("step done 无 usage（三方网关不给）→ 不并入不补发，全程零 usage 事件", async () => {
        const session = new InMemoryAgentSession();
        await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build());
        const bus = new SimpleEventBus();
        const usagePayloads: unknown[] = [];
        bus.subscribe(EVENT_AGENT_STREAM_USAGE, (p) => usagePayloads.push(p));

        const model = createStreamingMockModel([
            {
                // 流中零 usage 事件段（openai 网关不给 usage 的典型形态）
                result: {
                    blocks: [{ type: "text", text: "hi" }],
                    raw: {},
                },
            },
        ]);

        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const runner = await runnerDeps({
            session,
            modelRequests: model,
            registry,
            toolCtx: mockToolCtx(mockVfs()),
            eventBus: bus,
            });

        const result = unwrap(await runner.run({
            maxSteps: 1,
            definition: minimalDefinition(),
            stream: true,
            ...defaultRunScope,
        }));

        assert.equal(result.stopReason, "completed");
        assert.equal(usagePayloads.length, 0);
    });
});

describe("agent-runner 不再向 session 传 provider/modelName（T-S3）", () => {
    it("assistant append 不带 provider/modelName；来源快照由 MessageManager 落库时按会话解析", async () => {
        const session = new InMemoryAgentSession();
        await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build());

        const model = createMockModel([
            {
                blocks: [{ type: "text", text: "hi" }],
                raw: {},
            },
        ]);

        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const runner = await runnerDeps({
            session,
            modelRequests: model,
            registry,
            toolCtx: mockToolCtx(mockVfs()),
            // 旧 stub repo 覆盖改真仓储落库：协议推断命中内置 OpenAI UUID。
            savedModelRow: savedModelFixture(),
            });

        const result = unwrap(await runner.run({
            maxSteps: 1,
            definition: minimalDefinition(),
            ...defaultRunScope,
        }));

        assert.equal(result.stopReason, "completed");
        const msgs = await session.list();
        const assistant = msgs.find((m) => m.role === "assistant");
        assert.ok(assistant, "应 append 一条 assistant message");
        // 旧口径 runner 自己推断协议与 vendorModelId 传给 append；现在由
        // MessageManager 落库时从会话解析，runner 只给消息实体本身。provider
        // 列已随消息实体退役（字段不存在），modelName 未赋值即 undefined。
        assert.equal(assistant!.modelName, undefined);
    });

    it("saved model 查不到 → run 前奏 fail-fast PROVIDER_MODEL_UNAVAILABLE，无回落", async () => {
        // 旧口径「查不到降级 append 不带 model_name 继续跑」已被前奏收紧取代
        // （模型启用开关运行时检查）：悬空引用在发任何请求前直接失败。
        const session = new InMemoryAgentSession();
        await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build());

        const requestCalls = mock.fn(() =>
            modelRequest(() => Result.ok({ blocks: [{ type: "text" as const, text: "hi" }], raw: {} })),
        );
        const model = { request: requestCalls } as unknown as Pick<DefaultModelRequestService, "request">;

        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        // runnerDeps 默认的 noop repo 现返回启用实体；这里显式覆盖为「查不到」。
        const runner = await runnerDeps({
        session,
        modelRequests: model,
        registry,
        toolCtx: mockToolCtx(mockVfs()),
        savedModelRow: null,
        });

        await rejectsErr(
            () => runner.run({ maxSteps: 1, definition: minimalDefinition(), ...defaultRunScope }),
            // 跨模块断言：runner 经 @novel-master/core（dist）装配，其 AppError 与
            // src 侧 AppErrorOps 的 instanceof 不同树——直读 key 属性断言。
            (e) => assert.equal((e as { key?: string }).key, "PROVIDER_MODEL_UNAVAILABLE"),
        );
        assert.equal(requestCalls.mock.callCount(), 0, "前奏 fail-fast：不发任何模型请求（无回落）");
    });

    it("saved model 已关闭 → run 前奏 fail-fast PROVIDER_MODEL_UNAVAILABLE（与悬空同码）", async () => {
        const session = new InMemoryAgentSession();
        await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build());

        const requestCalls = mock.fn(() =>
            modelRequest(() => Result.ok({ blocks: [{ type: "text" as const, text: "hi" }], raw: {} })),
        );
        const model = { request: requestCalls } as unknown as Pick<DefaultModelRequestService, "request">;

        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const runner = await runnerDeps({
        session,
        modelRequests: model,
        registry,
        toolCtx: mockToolCtx(mockVfs()),
        savedModelRow: savedModelFixture({ enabled: false }),
        });

        await rejectsErr(
            () => runner.run({ maxSteps: 1, definition: minimalDefinition(), ...defaultRunScope }),
            (e) => assert.equal((e as { key?: string }).key, "PROVIDER_MODEL_UNAVAILABLE"),
        );
        assert.equal(requestCalls.mock.callCount(), 0, "前奏 fail-fast：不发任何模型请求（无回落）");
    });
});
