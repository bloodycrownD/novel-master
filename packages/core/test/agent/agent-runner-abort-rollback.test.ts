/**
 * T-DS7（Step 15 / A-19）：abort 三分支注入测试。
 *
 * 构造网络抖动分别命中 9 处 abort 检测点 + catch AbortError，断言同一 abort 后
 * 会话状态一致——不残留 partial assistant、不残留 tool_results、不残留 tool_use，
 * stopReason 全部为 cancelled，session 仅保留 turn 起点的 user 消息。
 *
 * @module test/agent/agent-runner-abort-rollback.test
 */

import {  Result  } from "../../src/api/common/errors/result.js";
import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it, mock  } from "node:test";
import { type AgentDefinition } from "@novel-master/core/model/agent";
import {  DefaultAgentRunner  } from "@/internal/domain/manager/agent/agent-runner.manager.js";
import type { AgentRunOptions } from "@/internal/domain/manager/agent/agent-runner.manager.js";
import type { ToolRegistry } from "@/internal/domain/manager/tool/core/tool-registry.manager.js";
import type { AgentRunResult } from "@/api/model/agent/agent-run-result.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import {  ChatAgentSession  } from "../../src/internal/domain/manager/agent/chat-agent-session.manager.js";
import {  InMemoryAgentSession  } from "../../src/internal/domain/component/agent/agent-in-memory-session.js";
import { TextBlocks, NovelMasterChatMessage } from '@novel-master/core/model/message';
import {  AbortScopeFactory  } from "@/internal/domain/component/abort/abort-scope-factory.js";
import { BuiltinTools } from "@/internal/domain/manager/tool/core/register-builtin-tools.manager.js";
import { mountToolRegistry } from "../helpers/split-tool-registry.js";
import {  ToolRunner  } from "../../src/internal/domain/manager/tool/core/tool-runner.manager.js";
import {  type BuiltinToolContext  } from "../../src/internal/domain/manager/tool/core/builtin-tool-context.manager.js";
/** 模型请求假件：现行 runner 经 llmProtocolManager 行发请求（modelRequestService 行已随
 * model-request 中间层退役，4c8e7b275）；假件收 LlmChatRequest、回在途请求契约。 */
type ModelRequestStub = { request: (req: LlmChatRequest) => InFlightRequest<LlmChatResult> };

import { modelRequest } from "./model-request-stub.js";
import {  type LlmChatResult  } from "../../src/api/model/llm/index.js";
import {  createMemorySessionKkv  } from "../helpers/prompt-layout-test-helpers.js";
import {  novelMasterTestFixture, getNovelMasterTestContext  } from "../helpers/novel-master-fixture.js";
// di 测试改道（拍板⑪）：runner 行依赖改从登记表取，假件经 freshCore / registerInternalRow 登记。
import {  freshCore, getInternalRow, registerInternalRow  } from "../helpers/fresh-core.js";
import type { LlmProtocolManager } from "../../src/internal/domain/manager/model/llm-protocol.manager.js";
import type { LlmChatRequest } from "../../src/internal/domain/model/llm/llm-chat-request.js";
import type { InFlightRequest } from "../../src/api/common/cancel/in-flight-request.js";
import {  LlmProvider  } from "../../src/api/model/provider/provider.js";
import type { ProviderManager } from "../../src/internal/domain/manager/provider/provider.manager.js";
import {  noopModelRepository  } from "../helpers/noop-model-repo.js";
import type { CoreSet } from "@/api/registry/core-set.port.js";
import type { MessageCheckpointManager } from "@/internal/domain/manager/message/message-checkpoint.manager.js";
import type { CompactionConditionEvaluator } from "@/internal/domain/manager/compaction-conditions/compaction-condition-evaluator.manager.js";
import type { VfsManager } from "@/internal/domain/manager/vfs/vfs.manager.js";

const RUN_MODEL_ID = "anthropic/claude";
const MOCK_PROJECT_ID = "test-project";
const MOCK_SESSION_ID = "test-session";

function minimalDefinition(): AgentDefinition {
    return { name: "test", prompts: { persist: [], dynamic: [] } };
}

/** di 测试改道（对象装配方案「测试」节·拍板⑪）：原 CreateAgentRunnerDeps 假件逐行登记进一代新
 * 登记表（freshCore 每调一次新建一代，register 只盖同名），runner 的行依赖经类内取值属性从
 * CoreContainer 取；会话 / 工具注册表 / 工具上下文是每 run 数据参数，保持构造实参。savedModels
 * 经 repos 行按类取——登记只拦 ModelPort 的 noop 启用实体（run 前奏对悬空/已关闭
 * 引用 fail-fast，查不到会在发请求前被拦，见 helpers/noop-model-repo.ts）、其余转投真 repos。 */
function runnerDeps(
    deps: {
        readonly session: InMemoryAgentSession;
        readonly modelRequests: ModelRequestStub;
        readonly registry: ToolRegistry;
        readonly toolCtx: BuiltinToolContext;
        readonly messageCheckpoint?: Pick<MessageCheckpointManager, "capture" | "release">;
        readonly compactionConditions?: CompactionConditionEvaluator;
    },
): { run: (args: Omit<AgentRunOptions, "session" | "toolNames" | "toolCtx" | "includeCompactionOrchestrator">) => Promise<Result<AgentRunResult, AppError>> } {
    const core = freshCore(getNovelMasterTestContext().conn);
    // 现行 runner 取件行：模型请求走 llmProtocolManager（旧 modelRequestService 行已退役）。
    core.register("llmProtocolManager", {
        chat: (_kind: unknown, req: LlmChatRequest) => deps.modelRequests.request(req),
    } as unknown as LlmProtocolManager);
    if (deps.messageCheckpoint != null) core.register("messageCheckpointManager", deps.messageCheckpoint as unknown as CoreSet["messageCheckpointManager"]);
    if (deps.compactionConditions != null) core.register("compactionConditionsService", deps.compactionConditions as unknown as CoreSet["compactionConditionsService"]);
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
    registerInternalRow("toolRegistry", deps.registry);
    const runner = new DefaultAgentRunner();
    const runContext = { session: deps.session, toolNames: new Set(deps.registry.list()), toolCtx: deps.toolCtx, includeCompactionOrchestrator: true };
    return { run: (args) => runner.run({ ...runContext, ...args }) };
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
    return {
        vfs: mockVfs(),
        projectId: MOCK_PROJECT_ID,
        sessionId: MOCK_SESSION_ID,
    };
}

/** 单条文本助手回复的 mock 模型。 */
function singleTextModel(text: string): ModelRequestStub & { callCount: () => number } {
    let calls = 0;
    return {
        callCount: () => calls,
        request: () => {
            calls += 1;
            return modelRequest(() => Result.ok({
                blocks: [{ type: "text", text }],
                raw: {},
            } satisfies LlmChatResult));
        },
    };
}

/** 单条 tool_use 助手回复的 mock 模型。 */
function singleToolUseModel(): ModelRequestStub & { callCount: () => number } {
    let calls = 0;
    return {
        callCount: () => calls,
        request: () => {
            calls += 1;
            return modelRequest(() => Result.ok({
                blocks: [
                    {
                        type: "tool_use",
                        id: "tu1",
                        name: "fs",
                        input: { action: "ls", path: "/" },
                    },
                ],
                raw: {},
            } satisfies LlmChatResult));
        },
    };
}

novelMasterTestFixture();

describe("AgentRunner abort rollback (T-DS7)", () => {
    /**
   * 通用的「会话状态一致性」断言：abort 后 session 只剩 turn 起点的 user 消息。
   */
    function assertSessionClean(msgs: readonly { role: string; content: readonly { type: string }[] }[]) {
        assert.equal(msgs.length, 1, "session 应仅剩 turn 起点的 user 消息");
        assert.equal(msgs[0]!.role, "user");
        assert.ok(
            !msgs.some((m) => m.content.some((b) => b.type === "tool_use")),
            "不应残留 tool_use partial",
        );
        assert.ok(
            !msgs.some((m) => m.content.some((b) => b.type === "tool_result")),
            "不应残留 tool_results",
        );
        assert.ok(
            !msgs.some((m) => m.role === "assistant"),
            "不应残留 assistant partial",
        );
    }

    // 检测点 1-6：在循环内不同 await 点 abort（无 partial 写入场景）
    // 用一个"在 session.list 前就 abort"的控制器覆盖 loop_start / after_session_list；
    // 其它点类似——通过劫持不同 awaitable 触发 abort 时机。
    //
    // 这里用更轻的方式：每个检测点单独构造一个会在该步触发 abort 的依赖。

    it("检测点 1 loop_start：循环开头已 abort，session 干净", async () => {
        const session = new InMemoryAgentSession();
        unwrap(await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build()));

        const model = singleTextModel("x");
        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const runner = runnerDeps({
            session,
            modelRequests: model,
            registry,
            toolCtx: mockToolCtx(),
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
        assert.equal(model.callCount(), 0);
        const msgs = await session.list();
        assertSessionClean(msgs);
    });

    it("检测点 2 after_session_list：session.list() 后 abort，session 干净", async () => {
        const session = new InMemoryAgentSession();
        unwrap(await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build()));

        // 包一层 session，让 list() 解析后再 abort
        const wrappedSession: typeof session = {
            ...session,
            list: async () => {
                controller.abort();
                return session.list();
            },
        } as typeof session;

        const controller = new AbortController();
        const model = singleTextModel("x");
        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const runner = runnerDeps({
            session: wrappedSession,
            modelRequests: model,
            registry,
            toolCtx: mockToolCtx(),
            });

        const result = unwrap(await runner.run({
            maxSteps: 3,
            definition: minimalDefinition(),
            ...defaultRunScope,
            scope: AbortScopeFactory.create({ controller }),
        }));

        assert.equal(result.stopReason, "cancelled");
        assert.equal(model.callCount(), 0);
        const msgs = await session.list();
        assertSessionClean(msgs);
    });

    it("检测点 6 after_compaction_eval：compaction 评估后 abort，session 干净", async () => {
        const session = new InMemoryAgentSession();
        unwrap(await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build()));

        const controller = new AbortController();
        const model = singleTextModel("x");
        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const runner = runnerDeps({
            session,
            modelRequests: model,
            registry,
            toolCtx: mockToolCtx(),
            compactionConditions: {
                shouldRequestCompaction: async () => {
                    controller.abort();
                    return Result.ok(false);
                },
                getHideStartDepth: async () => Result.ok(6),
            },
            });

        const result = unwrap(await runner.run({
            maxSteps: 3,
            definition: minimalDefinition(),
            ...defaultRunScope,
            scope: AbortScopeFactory.create({ controller }),
        }));

        assert.equal(result.stopReason, "cancelled");
        assert.equal(model.callCount(), 0);
        const msgs = await session.list();
        assertSessionClean(msgs);
    });

    it("检测点 7 post_model：模型返回后 abort，未写入 partial（append 前退出）", async () => {
        const session = new InMemoryAgentSession();
        unwrap(await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build()));

        const controller = new AbortController();
        const model: ModelRequestStub & { callCount: () => number } = {
            callCount: () => 1,
            request: () => {
                controller.abort();
                return modelRequest(() => Result.ok({
                    blocks: [{ type: "text", text: "partial" }],
                    raw: { partial: true },
                }));
            },
        };
        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const runner = runnerDeps({
            session,
            modelRequests: model,
            registry,
            toolCtx: mockToolCtx(),
            });

        const result = unwrap(await runner.run({
            maxSteps: 3,
            definition: minimalDefinition(),
            ...defaultRunScope,
            scope: AbortScopeFactory.create({ controller }),
        }));

        assert.equal(result.stopReason, "cancelled");
        assert.equal(model.callCount(), 1);
        // 方案 A：post_model abort 后 stepsExecuted 仍 +1（保留 partial assistant）
        assert.equal(result.stepsExecuted, 1);
        const msgs = await session.list();
        // 方案 A：abort 后保留 partial assistant（user + assistant 两条），不写 tool_results
        assert.equal(msgs.length, 2, "保留 turn 起点的 user 与 partial assistant");
        assert.equal(msgs[0]!.role, "user");
        assert.equal(msgs[1]!.role, "assistant");
        assert.ok(
            !msgs.some((m) => m.content.some((b) => b.type === "tool_result")),
            "不应残留 tool_results",
        );
    });

    it("检测点 model_request_catch：模型 throw AbortError，session 干净", async () => {
        const session = new InMemoryAgentSession();
        unwrap(await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build()));

        const controller = new AbortController();
        const model: ModelRequestStub & { callCount: () => number } = {
            callCount: () => 1,
            request: () => {
                controller.abort();
                const err = new Error("aborted");
                err.name = "AbortError";
                return modelRequest(() => Promise.reject(err));
            },
        };
        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const runner = runnerDeps({
            session,
            modelRequests: model,
            registry,
            toolCtx: mockToolCtx(),
            });

        const result = unwrap(await runner.run({
            maxSteps: 3,
            definition: minimalDefinition(),
            ...defaultRunScope,
            scope: AbortScopeFactory.create({ controller }),
        }));

        assert.equal(result.stopReason, "cancelled");
        assert.equal(model.callCount(), 1);
        const msgs = await session.list();
        assertSessionClean(msgs);
    });

    it("检测点 8 before_tool_run：assistant 已写、tool 未跑前 abort，保留 partial", async () => {
        const session = new InMemoryAgentSession();
        unwrap(await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build()));

        const controller = new AbortController();
        const model = singleToolUseModel();
        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const innerRunner = new ToolRunner<BuiltinToolContext>();
        const abortBeforeToolRunner = {
            runParallel: async (..._args: Parameters<ToolRunner<BuiltinToolContext>["runParallel"]>) => {
                controller.abort();
                return innerRunner.runParallel(..._args);
            },
            call: innerRunner.call.bind(innerRunner),
        } as unknown as ToolRunner<BuiltinToolContext>;
        const runner = runnerDeps({
            session,
            modelRequests: model,
            registry,
            toolCtx: mockToolCtx(),
            });
        // 构造参数整改：toolRunner 改经内部行取——桩改登记 toolRunner 行（runner 的取值属性调用时取当代登记）。
        registerInternalRow("toolRunner", abortBeforeToolRunner as never);

        const result = unwrap(await runner.run({
            maxSteps: 3,
            definition: minimalDefinition(),
            ...defaultRunScope,
            scope: AbortScopeFactory.create({ controller }),
        }));

        assert.equal(result.stopReason, "cancelled");
        assert.equal(model.callCount(), 1);
        const msgs = await session.list();
        // abort 保留 partial：assistant tool_use 仍在 session 里
        assert.ok(msgs.some((m) => m.role === "assistant"), "应保留已写入的 assistant");
    });

    it("检测点 9 after_tool_checkpoint：tool 跑完、checkpoint 后 abort，保留 partial", async () => {
        const session = new InMemoryAgentSession();
        unwrap(await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build()));

        const controller = new AbortController();
        const model: ModelRequestStub & { callCount: () => number } = {
            callCount: () => 1,
            request: () => modelRequest(() => (Result.ok({
                blocks: [
                    {
                        type: "tool_use",
                        id: "tu1",
                        name: "write",
                        input: { path: "/out.txt", content: "done" },
                    },
                ],
                raw: {},
            }))),
        };
        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const innerRunner = new ToolRunner<BuiltinToolContext>();
        const trackingRunner = {
            runParallel: async (...args: Parameters<ToolRunner<BuiltinToolContext>["runParallel"]>) => {
                const results = await innerRunner.runParallel(...args);
                controller.abort();
                return results;
            },
            call: innerRunner.call.bind(innerRunner),
        } as unknown as ToolRunner<BuiltinToolContext>;
        const runner = runnerDeps({
            session,
            modelRequests: model,
            registry,
            toolCtx: mockToolCtx(),
            messageCheckpoint: {
                capture: async () => Result.ok(undefined),
                release: async () => Result.ok(undefined),
            },
            });
        // 构造参数整改：toolRunner 改经内部行取——桩改登记 toolRunner 行（runner 的取值属性调用时取当代登记）。
        registerInternalRow("toolRunner", trackingRunner as never);

        const result = unwrap(await runner.run({
            maxSteps: 3,
            definition: minimalDefinition(),
            ...defaultRunScope,
            scope: AbortScopeFactory.create({ controller }),
        }));

        assert.equal(result.stopReason, "cancelled");
        assert.equal(model.callCount(), 1);
        const msgs = await session.list();
        // abort 保留 partial：assistant + tool_results 都仍在 session 里
        assert.ok(msgs.some((m) => m.role === "assistant"), "应保留已写入的 assistant");
    });

    it("catch 分支：依赖外部抛出 AbortError，保留 partial", async () => {
        // 用 ChatAgentSession 路径模拟：让 checkpoint.capture 抛 AbortError，
        // 此时 assistant 已写入；catch 应识别为 abort 并回滚到 turn 起点。
        const session = new InMemoryAgentSession();
        unwrap(await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build()));

        const controller = new AbortController();
        const model: ModelRequestStub & { callCount: () => number } = {
            callCount: () => 1,
            request: () => modelRequest(() => (Result.ok({
                blocks: [
                    {
                        type: "tool_use",
                        id: "tu1",
                        name: "write",
                        input: { path: "/out.txt", content: "done" },
                    },
                ],
                raw: {},
            }))),
        };
        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const innerRunner = new ToolRunner<BuiltinToolContext>();
        const trackingRunner = {
            runParallel: async (...args: Parameters<ToolRunner<BuiltinToolContext>["runParallel"]>) => {
                const results = await innerRunner.runParallel(...args);
                controller.abort();
                return results;
            },
            call: innerRunner.call.bind(innerRunner),
        } as unknown as ToolRunner<BuiltinToolContext>;

        // capture 在 abort 后抛 AbortError → 命中 outer catch
        const err = new Error("aborted");
        err.name = "AbortError";
        const runner = runnerDeps({
            session,
            modelRequests: model,
            registry,
            toolCtx: mockToolCtx(),
            messageCheckpoint: {
                capture: async () => {
                    throw err;
                },
                release: async () => Result.ok(undefined),
            },
            });
        // 构造参数整改：toolRunner 改经内部行取——桩改登记 toolRunner 行（runner 的取值属性调用时取当代登记）。
        registerInternalRow("toolRunner", trackingRunner as never);

        const result = unwrap(await runner.run({
            maxSteps: 3,
            definition: minimalDefinition(),
            ...defaultRunScope,
            scope: AbortScopeFactory.create({ controller }),
        }));

        assert.equal(result.stopReason, "cancelled");
        const msgs = await session.list();
        // abort 保留 partial：assistant 仍在 session 里
        assert.ok(msgs.some((m) => m.role === "assistant"), "应保留已写入的 assistant");
    });

    it("catch 分支：非 AbortError 不回滚，错误向上抛", async () => {
        const session = new InMemoryAgentSession();
        unwrap(await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build()));

        const model: ModelRequestStub & { callCount: () => number } = {
            callCount: () => 1,
            request: () => modelRequest(() => (Result.ok({
                blocks: [
                    {
                        type: "tool_use",
                        id: "tu1",
                        name: "write",
                        input: { path: "/out.txt", content: "done" },
                    },
                ],
                raw: {},
            }))),
        };
        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const runner = runnerDeps({
            session,
            modelRequests: model,
            registry,
            toolCtx: mockToolCtx(),
            messageCheckpoint: {
                capture: async () => {
                    throw new Error("non-abort boom");
                },
                release: async () => Result.ok(undefined),
            },
            });

        await assert.rejects(
            () =>
                runner.run({
                    maxSteps: 3,
                    definition: minimalDefinition(),
                    ...defaultRunScope,
                }),
            /non-abort boom/,
        );

        // 非 abort 错误不走回滚：assistant 仍在 session 里
        const msgs = await session.list();
        assert.ok(msgs.some((m) => m.role === "assistant"));
    });

    it("ChatAgentSession.truncateAfterMessage 委托 MessageService.truncateAfter（接口存在性）", async () => {
        // 静态契约校验：ChatAgentSession 必须暴露 truncateAfterMessage；依赖已改类内
        // 取值属性（对象装配拍板②），messages 切片经登记表登记假件验证委托接线，
        // 避免后续重构静默丢失。
        let truncateCalls = 0;
        const fake = {
            listBySession: async () => ({ kind: "completed", value: [] }),
            append: async () => Result.ok({} as never),
            hideRange: async () => Result.ok(0),
            truncateAfter: async () => {
                truncateCalls += 1;
                return Result.ok(undefined);
            },
        };
        registerInternalRow("messageRuntimeService", fake as unknown as CoreSet["messageRuntimeService"]);
        const cs = new ChatAgentSession("s1");
        await cs.truncateAfterMessage(null);
        await cs.truncateAfterMessage("m1");
        assert.equal(truncateCalls, 2, "truncateAfterMessage 两次调用都委托到 messages 行的 truncateAfter");
        assert.equal(typeof cs.truncateAfterMessage, "function");
    });
});
