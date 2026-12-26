/**
 * AgentRunner 模型请求重试语义。
 *
 * 原 test/provider/model-request-retry.test.ts 测的是 DefaultModelRequestService.request 的
 * 重试循环；该中间层已随 4c8e7b275 退役，重试循环原样搬进 DefaultAgentRunner.run 的协议
 * 请求段（agent-runner.manager.ts 的 while(true) 尝试循环：可重试分类、MAX_REQUEST_RETRIES=2、
 * 200ms 起步指数退避 + 20% 抖动 + 2000ms 上限、已吐可见字不再重试、AbortScope 三类取消）。
 * 本文件按旧用例逐条改写到新入口上，断言意图保持不变；harness 沿用 agent-runner 系列
 * 测试的既有约定（runnerDeps 假件登记 + model-request-stub）。
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { freshCore, registerInternalRow } from "../helpers/fresh-core.js";
import { novelMasterTestFixture, getNovelMasterTestContext } from "../helpers/novel-master-fixture.js";
import { unwrap } from "../helpers/result-unwrap.js";
import { Result } from "../../src/api/common/errors/result.js";
import { AppError, AppErrorOps } from "../../src/api/common/errors/app-error.js";
import { Cancelled, Completed, Failed, type Outcome } from "../../src/api/common/errors/outcome.js";
import type { InFlightRequest } from "../../src/api/common/cancel/in-flight-request.js";
import type { LlmChatResult, LlmStreamEvent } from "../../src/api/model/llm/index.js";
import { LlmProvider } from "../../src/api/model/provider/provider.js";
import type { ProviderManager } from "../../src/internal/domain/manager/provider/provider.manager.js";
import type { LlmProtocolManager } from "../../src/internal/domain/manager/model/llm-protocol.manager.js";
import type { LlmChatRequest } from "../../src/internal/domain/model/llm/llm-chat-request.js";
import { DefaultAgentRunner, type AgentRunOptions } from "../../src/internal/domain/manager/agent/agent-runner.manager.js";
import type { ToolRegistry } from "../../src/internal/domain/manager/tool/core/tool-registry.manager.js";
import { InMemoryAgentSession } from "../../src/internal/domain/component/agent/agent-in-memory-session.js";
import { AbortScopeFactory } from "../../src/internal/domain/component/abort/abort-scope-factory.js";
import { TextBlocks, NovelMasterChatMessage } from '@novel-master/core/model/message';
import { type AgentDefinition } from "@novel-master/core/model/agent";
import { BuiltinTools } from "../../src/internal/domain/manager/tool/core/register-builtin-tools.manager.js";
import { mountToolRegistry } from "../helpers/split-tool-registry.js";
import { createMemorySessionKkv } from "../helpers/prompt-layout-test-helpers.js";
import { noopModelRepository } from "../helpers/noop-model-repo.js";
import { type BuiltinToolContext } from "../../src/internal/domain/manager/tool/core/builtin-tool-context.manager.js";
import { type VfsManager } from "@/internal/domain/manager/vfs/vfs.manager.js";
import type { AgentRunResult } from "../../src/api/model/agent/agent-run-result.js";

const RUN_MODEL_ID = "anthropic/claude";
const PROJECT_ID = "p1";
const SESSION_ID = "s1";

/** 模型请求假件：现行 runner 经 llmProtocolManager 行发请求；假件收 LlmChatRequest、回在途请求契约。 */
type ModelRequestStub = { request: (req: LlmChatRequest) => InFlightRequest<LlmChatResult> };

// registerRunnerDeps 经 getNovelMasterTestContext 取共享内存库，先注册文件级 before/after 夹具再跑用例。
novelMasterTestFixture();

function minimalDefinition(): AgentDefinition {
    return { name: "test", prompts: { persist: [], dynamic: [] } };
}

/** di 测试改道（对象装配方案「测试」节）：runner 依赖经 CoreContainer 登记表取件，
 * session / toolNames / toolCtx / 对话轨布尔是每 run 数据参数。与 agent-runner 系列测试同款。 */
function runnerDeps(deps: {
    readonly session: InMemoryAgentSession;
    readonly modelRequests: ModelRequestStub;
    readonly registry: ToolRegistry;
    readonly toolCtx: BuiltinToolContext;
}): { run: (args: Partial<RunArgs>) => Promise<Result<AgentRunResult, AppError>> } {
    const core = freshCore(getNovelMasterTestContext().conn);
    core.register("llmProtocolManager", {
        chat: (_kind: unknown, req: LlmChatRequest) => deps.modelRequests.request(req),
    } as unknown as LlmProtocolManager);
    registerInternalRow("sessionKkv", createMemorySessionKkv());
    registerInternalRow("modelRepository", noopModelRepository());
    const stubProvider = new LlmProvider("stub-provider", null, "openai", "https://stub.invalid/v1", "stub", {}, {}, false, 0, 0);
    registerInternalRow("providerManager", {
        queryById: async () => Result.ok(stubProvider),
        queryApiKeyByProvider: async () => Result.ok("stub-api-key"),
    } as unknown as ProviderManager);
    registerInternalRow("toolRegistry", deps.registry);
    const runner = new DefaultAgentRunner();
    const runContext = { session: deps.session, toolNames: new Set(deps.registry.list()), toolCtx: deps.toolCtx, includeCompactionOrchestrator: false };
    return { run: (args) => runner.run({ ...runContext, ...args } as AgentRunOptions) };
}

type RunArgs = Omit<AgentRunOptions, "session" | "toolNames" | "toolCtx" | "includeCompactionOrchestrator">;

const defaultRunScope = {
    sessionId: SESSION_ID,
    projectId: PROJECT_ID,
    savedModelId: RUN_MODEL_ID,
    workspaceModelId: RUN_MODEL_ID,
};

function mockVfs(): VfsManager {
    const files = new Map<string, string>();
    return {
        async read(path: string) {
            return { path, content: files.get(path) ?? "", version: 1, mtimeMs: 0 };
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

function mockToolCtx(): BuiltinToolContext {
    return { vfs: mockVfs(), projectId: PROJECT_ID, sessionId: SESSION_ID };
}

const okResult: LlmChatResult = { blocks: [{ type: "text", text: "ok" }], raw: {} };
const completedReq = (result: LlmChatResult = okResult): InFlightRequest<LlmChatResult> => ({
    result: Promise.resolve(new Completed(result)),
    abort: () => {},
});
const failedReq = (error: AppError): InFlightRequest<LlmChatResult> => ({
    result: Promise.resolve(new Failed(error)),
    abort: () => {},
});

/** 生产形状（api/common/net/http-util.ts）：status 进 details，供重试分类读取。 */
const httpError = (status: number) => new AppError("PROVIDER_HTTP_ERROR", { status, detail: `HTTP ${status}: upstream` });

/** 通用装配：预置一条 user 消息的会话 + 按 call 序号决定每次尝试结果的模型假件。 */
async function setupRun(handler: (req: LlmChatRequest, call: number) => InFlightRequest<LlmChatResult>) {
    const session = new InMemoryAgentSession();
    unwrap(await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build()));
    let calls = 0;
    const registry = mountToolRegistry();
    BuiltinTools.ensure();
    const runner = runnerDeps({
        session,
        modelRequests: {
            request: (req) => {
                calls += 1;
                return handler(req, calls);
            },
        },
        registry,
        toolCtx: mockToolCtx(),
    });
    return {
        run: (args: Partial<RunArgs> = {}) =>
            runner.run({ maxSteps: 3, definition: minimalDefinition(), ...defaultRunScope, ...args }),
        calls: () => calls,
    };
}

describe("AgentRunner 模型请求重试", () => {
    it("瞬态 HTTP 500 失败后重试再成功（至多 2 次重试）", async () => {
        const harness = await setupRun((_req, call) => (call < 3 ? failedReq(httpError(500)) : completedReq()));
        const result = unwrap(await harness.run());
        assert.equal(result.stopReason, "completed");
        assert.equal(harness.calls(), 3);
    });

    it("重试耗尽（共 3 次尝试）后交回最后一次失败", async () => {
        const harness = await setupRun(() => failedReq(httpError(500)));
        const outcome = await harness.run();
        assert.ok(!outcome.ok, "应失败");
        if (!outcome.ok) {
            assert.ok(AppErrorOps.is(outcome.error, "PROVIDER_HTTP_ERROR"));
        }
        assert.equal(harness.calls(), 3, "1 次主请求 + 2 次重试");
    });

    it("429 限流重试后成功", async () => {
        const harness = await setupRun((_req, call) => (call === 1 ? failedReq(httpError(429)) : completedReq()));
        const result = unwrap(await harness.run());
        assert.equal(result.stopReason, "completed");
        assert.equal(harness.calls(), 2);
    });

    it("HTTP 400 不重试", async () => {
        const harness = await setupRun(() => failedReq(httpError(400)));
        const outcome = await harness.run();
        assert.ok(!outcome.ok);
        assert.equal(harness.calls(), 1);
    });

    it("非服务商错误重试", async () => {
        const harness = await setupRun((_req, call) =>
            call < 3 ? failedReq(new AppError("INFRA_UNEXPECTED_ERROR", { detail: "ECONNRESET" })) : completedReq());
        const result = unwrap(await harness.run());
        assert.equal(result.stopReason, "completed");
        assert.equal(harness.calls(), 3);
    });

    it("abort 样失败不重试", async () => {
        const harness = await setupRun(() => failedReq(new AppError("PROVIDER_HTTP_ERROR", { detail: "Request aborted" })));
        const outcome = await harness.run();
        assert.ok(!outcome.ok);
        assert.equal(harness.calls(), 1);
    });

    it("首包流超时可重试；空闲流超时不重试", async () => {
        const firstChunk = await setupRun((_req, call) =>
            call < 3
                ? failedReq(new AppError("PROVIDER_STREAM_TIMEOUT", { phase: "first-chunk", detail: "timed out waiting for the first chunk" }))
                : completedReq());
        const firstResult = unwrap(await firstChunk.run());
        assert.equal(firstResult.stopReason, "completed");
        assert.equal(firstChunk.calls(), 3);

        const idle = await setupRun(() => failedReq(new AppError("PROVIDER_STREAM_TIMEOUT", { phase: "idle", detail: "stream idle" })));
        const idleOutcome = await idle.run();
        assert.ok(!idleOutcome.ok);
        if (!idleOutcome.ok) {
            assert.ok(AppErrorOps.is(idleOutcome.error, "PROVIDER_STREAM_TIMEOUT"));
            assert.equal(idleOutcome.error.details?.phase, "idle");
        }
        assert.equal(idle.calls(), 1);
    });

    it("该次尝试已吐出可见内容就不再重试", async () => {
        const harness = await setupRun((req) => {
            req.onStream?.({ type: "CHAT:TEXT_DELTA", text: "半句" });
            return failedReq(new AppError("INFRA_UNEXPECTED_ERROR", { detail: "ECONNRESET" }));
        });
        const seen: string[] = [];
        const outcome = await harness.run({
            stream: true,
            onStream: (ev: LlmStreamEvent) => {
                if (ev.type === "CHAT:TEXT_DELTA") {
                    seen.push(ev.text);
                }
            },
        });
        assert.ok(!outcome.ok);
        assert.equal(harness.calls(), 1);
        assert.deepEqual(seen, ["半句"]);
    });

    it("usage 事件不算可见内容，仍重试", async () => {
        const harness = await setupRun((req, call) => {
            if (call === 1) {
                req.onStream?.({
                    type: "CHAT:USAGE",
                    usage: { promptTokens: 10, completionTokens: 0, totalTokens: 10 },
                });
                return failedReq(new AppError("INFRA_UNEXPECTED_ERROR", { detail: "ECONNRESET" }));
            }
            return completedReq();
        });
        const result = unwrap(await harness.run({ stream: true, onStream: () => {} }));
        assert.equal(result.stopReason, "completed");
        assert.equal(harness.calls(), 2);
    });

    it("发送前已 abort：直接取消，不发起任何尝试也不重试", async () => {
        const harness = await setupRun(() => completedReq());
        const controller = new AbortController();
        controller.abort();
        const result = unwrap(await harness.run({ scope: AbortScopeFactory.create({ controller }) }));
        assert.equal(result.stopReason, "cancelled");
        assert.equal(harness.calls(), 0);
    });

    it("在途时 abort：取消该次尝试且不重试", async () => {
        const session = new InMemoryAgentSession();
        unwrap(await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build()));
        let calls = 0;
        let aborts = 0;
        let notifyChat!: () => void;
        const chatCalled = new Promise<void>((resolve) => {
            notifyChat = resolve;
        });
        let settleChild!: (outcome: Outcome<LlmChatResult>) => void;
        const childResult = new Promise<Outcome<LlmChatResult>>((resolve) => {
            settleChild = resolve;
        });
        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const runner = runnerDeps({
            session,
            modelRequests: {
                request: () => {
                    calls += 1;
                    notifyChat();
                    return {
                        result: childResult,
                        abort: () => {
                            aborts += 1;
                            settleChild(new Cancelled("user-stop"));
                        },
                    };
                },
            },
            registry,
            toolCtx: mockToolCtx(),
        });
        const controller = new AbortController();
        const runPromise = runner.run({
            maxSteps: 3,
            definition: minimalDefinition(),
            ...defaultRunScope,
            scope: AbortScopeFactory.create({ controller }),
        });
        await chatCalled;
        controller.abort();
        const result = unwrap(await runPromise);
        assert.equal(result.stopReason, "cancelled");
        assert.equal(calls, 1);
        assert.ok(aborts >= 1, "正在进行的子请求被终止");
    });

    it("退避等待中 abort：直接取消，不再发起下一次尝试", async () => {
        const harness = await setupRun(() => failedReq(httpError(500)));
        const controller = new AbortController();
        const runPromise = harness.run({ scope: AbortScopeFactory.create({ controller }) });
        // 首次尝试立即失败进入退避（约 240ms）；10ms 后取消，等待被掐断。
        await new Promise<void>((resolve) => {
            setTimeout(resolve, 10);
        });
        controller.abort();
        const result = unwrap(await runPromise);
        assert.equal(result.stopReason, "cancelled");
        assert.equal(harness.calls(), 1);
    });

    it("重试间隔按指数增长、抖动有界且不超上限", async () => {
        const delays: number[] = [];
        const realSetTimeout = globalThis.setTimeout;
        const realRandom = Math.random;
        Math.random = () => 1;
        globalThis.setTimeout = ((fn: (...args: unknown[]) => void, ms?: number) => {
            if (typeof ms === "number") {
                delays.push(ms);
            }
            return realSetTimeout(() => fn(), 0);
        }) as typeof setTimeout;
        try {
            const harness = await setupRun(() => failedReq(httpError(500)));
            const outcome = await harness.run();
            assert.ok(!outcome.ok);
            assert.equal(harness.calls(), 3);
            // 起始 200ms 指数翻倍 + 至高 20% 抖动：240、480；上限 2000ms 兜底。
            assert.deepEqual(delays, [240, 480]);
            assert.ok(delays.every((ms) => ms <= 2_000), "单次间隔不得超过 2000ms 上限");
        } finally {
            globalThis.setTimeout = realSetTimeout;
            Math.random = realRandom;
        }
    });
});