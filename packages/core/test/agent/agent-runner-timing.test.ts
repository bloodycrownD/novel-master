/**
 * T-AR1~3（→ Step 3）：agent-runner 请求计时采集。
 *
 * - 流式请求：firstTokenMs = 首个内容事件（text-delta / thinking-delta）时刻 −
 *   发起时刻，durationMs = await 结束 − 发起（Date.now 打桩控制时间）；
 * - 非流式请求（无 onStream）：firstTokenMs === durationMs（完成时刻口径）；
 * - post-model abort 的 partial append 仍携带耗时字段；result.usage 缺失时
 *   usage 仅含两个耗时字段（token 统计不受影响）。
 */

import {  getNovelMasterTestContext, novelMasterTestFixture  } from "../helpers/novel-master-fixture.js";
import type { AgentRunResult } from "../../src/api/model/agent/agent-run-result.js";
import type { AppError } from "../../src/api/common/errors/app-error.js";
import {  freshCore, getInternalRow, registerInternalRow  } from "../helpers/fresh-core.js";
import type { LlmProtocolManager } from "../../src/internal/domain/manager/model/llm-protocol.manager.js";
import type { LlmChatRequest } from "../../src/internal/domain/model/llm/llm-chat-request.js";
import type { InFlightRequest } from "../../src/api/common/cancel/in-flight-request.js";
import {  LlmProvider  } from "../../src/api/model/provider/provider.js";
import type { ProviderManager } from "../../src/internal/domain/manager/provider/provider.manager.js";
import type { PersistentPreferences } from "../../src/internal/domain/repository/persistent-preferences/port/persistent-preferences.port.js";
import assert from "node:assert/strict";
import {  describe, it, mock  } from "node:test";
import {  Result  } from "../../src/api/common/errors/result.js";
import {  unwrap  } from "../helpers/result-unwrap.js";
import { type AgentDefinition } from "@novel-master/core/model/agent";
import {  DefaultAgentRunner,  type AgentRunOptions  } from "../../src/internal/domain/manager/agent/agent-runner.manager.js";
import type { AgentRunnerPreferences, AgentRunnerSkills } from "../helpers/agent-runner-narrow-types.js";
import type { AgentSession } from "../../src/internal/domain/manager/agent/chat-agent-session.manager.js";
import type { ToolRegistry } from "../../src/internal/domain/manager/tool/core/tool-registry.manager.js";
import {  InMemoryAgentSession  } from "../../src/internal/domain/component/agent/agent-in-memory-session.js";
import { TextBlocks, NovelMasterChatMessage } from '@novel-master/core/model/message';
import {  AbortScopeFactory  } from "../../src/internal/domain/component/abort/abort-scope-factory.js";
import { BuiltinTools } from "../../src/internal/domain/manager/tool/core/register-builtin-tools.manager.js";
import { mountToolRegistry } from "../helpers/split-tool-registry.js";
import {  type BuiltinToolContext  } from "@/internal/domain/model/tool/tool-context.js";
import type { LlmChatResult } from "../../src/api/model/llm/index.js";
/** 模型请求假件：现行 runner 经 llmProtocolManager 行发请求（modelRequestService 行已随
 * model-request 中间层退役，4c8e7b275）；假件收 LlmChatRequest、回在途请求契约。 */
type ModelRequestStub = { request: (req: LlmChatRequest) => InFlightRequest<LlmChatResult> };

import { modelRequest } from "./model-request-stub.js";
import {  createMemorySessionKkv  } from "../helpers/prompt-layout-test-helpers.js";
import { type VfsManager } from "@/internal/domain/manager/vfs/vfs.manager.js";
import {  noopModelRepository  } from "../helpers/noop-model-repo.js";
import { SimpleEventBus } from "@novel-master/core/common";

const RUN_MODEL_ID = "anthropic/claude";
const MOCK_PROJECT_ID = "test-project";
const MOCK_SESSION_ID = "test-session";

/**
 * di 测试改道（对象装配方案「测试」节）：DefaultAgentRunner 的依赖全部改为类内取值属性经
 * CoreContainer 取——假件登记进登记表（register 进条目，读取时条目优先于行缓存），
 * runner 只直构四个每 run 数据（session / registry / toolCtx）。与原 runnerDeps 逐键对应：
 * modelRequests / eventBus / skills / preferences 是测试可替换的假件，sessionKkv 默认登记内存
 * 假件（原 runnerDeps 同款），savedModels 经 repos 行按类取——登记只拦 ModelPort 的
 * noop 假件、其余转投真 repos；workplace / messageCheckpoint
 * 走登记表真件（与原缺省填充一致）。
 */
function registerRunnerDeps(options: {
    session: AgentSession;
    modelRequests: ModelRequestStub;
    registry: ToolRegistry;
    toolCtx: BuiltinToolContext;
    eventBus?: SimpleEventBus;
    skills?: () => AgentRunnerSkills;
    preferences?: AgentRunnerPreferences;
}): { run: (args: Omit<AgentRunOptions, "session" | "toolNames" | "toolCtx" | "includeCompactionOrchestrator">) => Promise<Result<AgentRunResult, AppError>> } {
    const core = freshCore(getNovelMasterTestContext().conn);
    // 现行 runner 取件行：模型请求走 llmProtocolManager（旧 modelRequestService 行已退役）。
    core.register("llmProtocolManager", {
        chat: (_kind: unknown, req: LlmChatRequest) => options.modelRequests.request(req),
    } as unknown as LlmProtocolManager);
    if (options.eventBus != null) core.register("eventBus", options.eventBus);
    if (options.skills != null) core.register("skillManager", options.skills());
    if (options.preferences != null) core.register("persistentPreferences", options.preferences as unknown as PersistentPreferences);
    registerInternalRow("sessionKkv", createMemorySessionKkv());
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
    registerInternalRow("toolRegistry", options.registry);
    const runner = new DefaultAgentRunner();
    const runContext = { session: options.session, toolNames: new Set(options.registry.list()), toolCtx: options.toolCtx, includeCompactionOrchestrator: false };
    return { run: (args) => runner.run({ ...runContext, ...args }) };
}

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

/** 可控时钟：Date.now 打桩后由 mock request 在关键时点推进。 */
function installFakeClock(): { clock: { now: number }; restore: () => void } {
    const clock = { now: 1_700_000_000_000 };
    const handle = mock.method(Date, "now", () => clock.now);
    return { clock, restore: () => handle.mock.restore() };
}

function makeRunner(
    session: InMemoryAgentSession,
    model: ModelRequestStub,
): { run: (args: Omit<AgentRunOptions, "session" | "toolNames" | "toolCtx" | "includeCompactionOrchestrator">) => Promise<Result<AgentRunResult, AppError>> } {
    const registry = mountToolRegistry();
    BuiltinTools.ensure();
    // createRunner 已删（拍板⑥）：原来缺省经工厂填充的两个用量依赖，此处显式传单例。
    return registerRunnerDeps({
        session,
        modelRequests: model,
        registry,
        toolCtx: mockToolCtx(mockVfs()),
    });
}

novelMasterTestFixture();

describe("agent-runner 请求计时采集（T-AR）", () => {
    it("流式请求：firstTokenMs = 首个内容事件时刻 − 发起，durationMs = await 结束 − 发起（T-AR1）", async () => {
        const { clock, restore } = installFakeClock();
        try {
            const session = new InMemoryAgentSession();
            await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build());

            const model: ModelRequestStub = {
                request: (req: LlmChatRequest) => {
                    // 此刻 runner 已记录 requestStartedAtMs；推进时钟模拟各事件时点。
                    const started = Date.now();
                    return modelRequest(() => {
                        clock.now = started + 300;
                        req.onStream?.({ type: "CHAT:THINKING_DELTA", text: "hmm" });
                        clock.now = started + 500;
                        req.onStream?.({ type: "CHAT:TEXT_DELTA", text: "he" });
                        clock.now = started + 2300;
                        const result: LlmChatResult = {
                            blocks: [{ type: "text", text: "hi" }],
                            raw: {},
                            usage: { promptTokens: 10, completionTokens: 20, totalTokens: 30 },
                        };
                        return Result.ok(result);
                    });
                },
            };

            const runner = makeRunner(session, model);
            const result = unwrap(await runner.run({
                maxSteps: 1,
                definition: minimalDefinition(),
                stream: true,
                onStream: () => {},
                ...defaultRunScope,
            }));

            assert.equal(result.stopReason, "completed");
            const msgs = await session.list();
            const assistant = msgs.find((m) => m.role === "assistant");
            assert.ok(assistant, "应 append 一条 assistant message");
            // thinking-delta 先到 → firstTokenMs 取 300ms；await 结束在 2300ms。
            assert.equal(assistant!.usage?.firstTokenMs, 300);
            assert.equal(assistant!.usage?.durationMs, 2300);
            // token 字段照常透传。
            assert.equal(assistant!.usage?.promptTokens, 10);
            assert.equal(assistant!.usage?.completionTokens, 20);
        } finally {
            restore();
        }
    });

    it("非流式请求（无 onStream）：firstTokenMs === durationMs（done 时刻口径，T-AR2）", async () => {
        const { clock, restore } = installFakeClock();
        try {
            const session = new InMemoryAgentSession();
            await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build());

            const model: ModelRequestStub = {
                request: () => {
                    const started = Date.now();
                    clock.now = started + 1800;
                    return modelRequest(() => Result.ok({
                        blocks: [{ type: "text", text: "hi" }],
                        raw: {},
                        usage: { promptTokens: 10, completionTokens: 20, totalTokens: 30 },
                    } satisfies LlmChatResult));
                },
            };

            const runner = makeRunner(session, model);
            const result = unwrap(await runner.run({
                maxSteps: 1,
                definition: minimalDefinition(),
                ...defaultRunScope,
            }));

            assert.equal(result.stopReason, "completed");
            const msgs = await session.list();
            const assistant = msgs.find((m) => m.role === "assistant");
            assert.ok(assistant);
            assert.equal(assistant!.usage?.durationMs, 1800);
            assert.equal(
                assistant!.usage?.firstTokenMs,
                assistant!.usage?.durationMs,
                "非流式 TTFT = 总时长",
            );
        } finally {
            restore();
        }
    });

    it("post-model abort 的 partial append 不携带 usage（T-AR3，行为已变更见断言处注记）", async () => {
        const { clock, restore } = installFakeClock();
        try {
            const session = new InMemoryAgentSession();
            await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build());

            const controller = new AbortController();
            const model: ModelRequestStub = {
                request: () => {
                    const started = Date.now();
                    // 请求进行中 abort，但 request 正常返回（post-model abort 路径）
                    controller.abort();
                    clock.now = started + 900;
                    return modelRequest(() => Result.ok({
                        blocks: [{ type: "text", text: "partial" }],
                        raw: {},
                        // 无 usage：断言 usage 仅含两个耗时字段
                    } satisfies LlmChatResult));
                },
            };

            const runner = makeRunner(session, model);
            const result = unwrap(await runner.run({
                maxSteps: 2,
                definition: minimalDefinition(),
                scope: AbortScopeFactory.create({ controller }),
                ...defaultRunScope,
            }));

            assert.equal(result.stopReason, "cancelled");
            const msgs = await session.list();
            const assistant = msgs.find((m) => m.role === "assistant");
            assert.ok(assistant, "abort 前已写入 partial assistant");
            // 行为变更注记：旧口径「取消时的 partial append 携带耗时字段（firstTokenMs/durationMs）」
            // 已改为「取消时的半截内容不带 usage」——现行 runner 的 post_model abort 分支
            // （agent-runner.manager finalAppendOptions）显式只带 provider/modelName/extra，
            // 注释原文「取消时的半截内容：complete 已插行、不带用量」。计时字段只随正常
            // 完成的 append 落库（usage: { ...result.usage, firstTokenMs, durationMs }）。
            assert.equal(assistant!.usage, undefined, "abort 半截内容不带 usage");
        } finally {
            restore();
        }
    });
});
