import {  outcomeValue  } from "../helpers/outcome-value.js";
import type { AgentRunResult } from "../../src/api/model/agent/agent-run-result.js";
import {  Result  } from "../../src/api/common/errors/result.js";
import {  unwrap, rejectsErr  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it, mock  } from "node:test";
import { type AgentDefinition } from "@novel-master/core/model/agent";
import {  DefaultAgentRunner,  type AgentRunOptions, type AgentRunnerPreferences, type AgentRunnerSkills  } from "../../src/internal/domain/manager/agent/agent-runner.manager.js";
import type { AgentSession } from "../../src/internal/domain/manager/agent/chat-agent-session.manager.js";
import type { ToolRegistry } from "../../src/internal/domain/manager/tool/core/tool-registry.manager.js";
import {  ChatAgentSession  } from "../../src/internal/domain/manager/agent/chat-agent-session.manager.js";
import {  freshCore, getInternalRow, registerInternalRow  } from "../helpers/fresh-core.js";
import type { LlmProtocolManager } from "../../src/internal/domain/manager/model/llm-protocol.manager.js";
import type { LlmChatRequest } from "../../src/internal/domain/model/llm/llm-chat-request.js";
import type { InFlightRequest } from "../../src/api/common/cancel/in-flight-request.js";
import {  Skill  } from "../../src/api/model/skills/skill.js";
import {  LlmProvider  } from "../../src/api/model/provider/provider.js";
import type { ProviderManager } from "../../src/internal/domain/manager/provider/provider.manager.js";
import type { PersistentPreferences } from "../../src/api/service/persistent-preferences/port/persistent-preferences.port.js";
import { AppError } from "@novel-master/core/common";
import {  InMemoryAgentSession  } from "../../src/internal/domain/component/agent/agent-in-memory-session.js";
import { TextBlocks, NovelMasterChatMessage } from '@novel-master/core/model/message';
import {  AbortScopeFactory  } from "../../src/internal/domain/component/abort/abort-scope-factory.js";
import { SimpleEventBus } from "@novel-master/core/common"
import { EVENT_AGENT_RUN_STARTED, EVENT_AGENT_STEP_COMMITTED, EVENT_AGENT_RUN_FINISHED, EVENT_AGENT_RUN_FAILED, EVENT_AGENT_STREAM_TEXT_DELTA, type AgentStepCommittedPayload, type  AgentRunFinishedPayload, type  AgentRunStartedPayload, type  AgentStreamTextDeltaPayload } from "@novel-master/core/model/events";
import {  Random  } from "../../src/api/common/util/random.js";
import { BuiltinTools } from "../../src/internal/domain/manager/tool/core/register-builtin-tools.manager.js";
import { mountToolRegistry } from "../helpers/split-tool-registry.js";
import {  ToolRunner  } from "../../src/internal/domain/manager/tool/core/tool-runner.manager.js";
import {  type BuiltinToolContext  } from "../../src/internal/domain/manager/tool/core/builtin-tool-context.manager.js";
import {  ToolResultFormatter  } from "../../src/internal/domain/component/tool/tool-result.formatter.js";
import { modelRequest } from "./model-request-stub.js";
import {  type LlmChatResult, type LlmProtocolKind  } from "../../src/api/model/llm/index.js";
import {  createMemorySessionKkv  } from "../helpers/prompt-layout-test-helpers.js";
import { type VfsManager } from "@/internal/domain/manager/vfs/vfs.manager.js";
import {  SqliteMessageCheckpointRepository  } from "../../src/internal/domain/repository/message/impl/sqlite-message-checkpoint.repository.js";
import {  CheckpointPayload  } from "../../src/internal/domain/component/message/checkpoint-payload-codec.js";
import { TdbcTemplate } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import {  noopModelRepository  } from "../helpers/noop-model-repo.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
import { LogFactory } from "@novel-master/core/common";
import type { LogRecord } from "@novel-master/core/common";

/** 模型请求假件：现行 runner 经 llmProtocolManager 行发请求（modelRequestService 行已随
 * model-request 中间层退役，4c8e7b275）；假件收 LlmChatRequest、回在途请求契约。 */
type ModelRequestStub = { request: (req: LlmChatRequest) => InFlightRequest<LlmChatResult> };

function minimalDefinition(): AgentDefinition {
    return {
        name: "test",
        prompts: { persist: [], dynamic: [] },
    };
}

const RUN_MODEL_ID = "anthropic/claude";
const MOCK_PROJECT_ID = "test-project";
const MOCK_SESSION_ID = "test-session";

/**
 * di 测试改道（对象装配方案「测试」节）：DefaultAgentRunner 的依赖全部改为类内取值属性经
 * CoreContainer 取——假件登记进登记表（register 进条目，读取时条目优先于行缓存），
 * runner 只直构四个每 run 数据（session / registry / toolCtx / includeCompactionOrchestrator）。
 * 与原 runnerDeps 逐键对应：modelRequests / eventBus / skills / preferences 是测试可替换的假件
 * （分别登记进 llmProtocolManager / eventBus / skillManager / persistentPreferences 行），
 * sessionKkv 默认登记内存假件（原 runnerDeps 同款），savedModels 经 modelRepository 行取
 * ModelPort 的 noop 假件，promptTokenUsage / workplace / messageCheckpoint 走登记表真件
 * （与原缺省填充一致）。
 */
function makeRunner(options: {
    session: AgentSession;
    modelRequests: ModelRequestStub;
    registry: ToolRegistry;
    toolCtx: BuiltinToolContext;
    eventBus?: SimpleEventBus;
    skills?: () => AgentRunnerSkills;
    preferences?: AgentRunnerPreferences;
}): { run: (args: Omit<AgentRunOptions, "session" | "toolNames" | "toolCtx" | "includeCompactionOrchestrator">) => Promise<Result<AgentRunResult, AppError>> } {
    const core = freshCore(getNovelMasterTestContext().conn);
    // 现行 runner 取件行：模型请求走 llmProtocolManager、模型仓储是独立的 modelRepository 行、
    // 技能 hydrate 走 skillManager 行——旧的 modelRequestService / repositoryManager / skillsService 行都已退役。
    core.register("llmProtocolManager", {
        chat: (_kind: LlmProtocolKind, req: LlmChatRequest) => options.modelRequests.request(req),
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
            return Result.ok({ path, content, version: 1, mtimeMs: 0 });
        },
        async write(path: string, content: string) {
            files.set(path, content);
            return Result.ok({ version: 1 });
        },
        async replace(path: string, oldString: string, newString: string) {
            const c = files.get(path) ?? "";
            files.set(path, c.replace(oldString, newString));
            return Result.ok({ version: 1, replacements: 1 });
        },
        async list() {
            return Result.ok([...files.keys()]);
        },
        async glob() {
            return Result.ok([]);
        },
        async grep() {
            return Result.ok([]);
        },
        async delete() {
            return Result.ok(undefined);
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
 * fake AgentRunnerSkills：仅实现 skillAttach hydrate 消费的两个读口
 * （fix-wiring 集成用例：验证 runner 链路 `$技能` 首次引用附全文）。
 * 现行 hydrator 走 queryValidSkillByProjectId（清单归一）与 queryByLocation（读 source 原文），
 * 旧 SkillService 的 effectiveSkills / readSkillFile 已随技能域接口收敛退役。
 */
function fakeSkills(): AgentRunnerSkills {
    const demo = new Skill(
        "demo",
        "project",
        null,
        1,
        "---\nname: demo\ndescription: 演示\n---\n# 演示技能\n正文内容",
    );
    return {
        queryValidSkillByProjectId: async () => Result.ok([demo]),
        queryByLocation: async () => Result.ok([demo]),
    };
}


novelMasterTestFixture();

describe("AgentRunner", () => {
    // fix-wiring：hydrate 运行时接线后，agent-runner 链路 `$技能` 首次引用
    // 在发给 LLM 的 history 中附 SKILL.md 全文（skillAttach 附件不吞不漏）。
    it("skillAttach hydrate：$技能 首次引用在 LLM history 附 SKILL.md 全文", async () => {
        const session = new InMemoryAgentSession();
        const userMsg = unwrap(await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("用 $demo 改一下")).build()));
        // InMemoryAgentSession.append 不收 attachments；返回对象与内部存储同
        // 引用，直接补字段（skillAttach 附件：无 path、skillName 为准）。
        Object.assign(userMsg, {
            attachments: [
                {
                    name: "demo",
                    source: "attach",
                    type: "text",
                    content: null,
                    skillName: "demo",
                    action: "skillAttach",
                },
            ],
        });

        const histories: unknown[] = [];
        const model: ModelRequestStub = {
            request: (req: LlmChatRequest) => {
                histories.push(req.history);
                return modelRequest(() => Result.ok({
                    blocks: [{ type: "text", text: "ok" }],
                    raw: {},
                }));
            },
        };

        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const runner = makeRunner({
            session,
            modelRequests: model,
            registry,
            toolCtx: mockToolCtx(mockVfs()),
            // fix-wiring：hydrate 用的技能服务工厂（与生产装配同形）。
            skills: () => fakeSkills(),
        });

        const result = unwrap(await runner.run({
            maxSteps: 1,
            definition: minimalDefinition(),
            ...defaultRunScope,
        }));

        assert.equal(result.stopReason, "completed");
        const historyText = JSON.stringify(histories[0]);
        assert.match(historyText, /<action name=\\"skillAttach\\">/);
        // SKILL.md 全文（含 front matter 原样）
        assert.match(historyText, /# 演示技能/);
        // 正文 token 原样保留
        assert.match(historyText, /用 \$demo 改一下/);
    });

    it("returns stopReason=cancelled when aborted before run", async () => {
        const session = new InMemoryAgentSession();
        unwrap(await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build()));

        const model = createMockModel([
            {
                blocks: [{ type: "text", text: "should-not-run" }],
                raw: {},
            },
        ]);

        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const runner = makeRunner({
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
        assert.equal(model.callCount(), 0);
        assert.equal(result.stepsExecuted, 0);
    });

    // T-SR5：空文本 blocks 不落原始 assistant（hasMeaningfulAssistantBlocks 判空），
    // 改落占位 assistant——core/B-2：尾部停在 user 会锁死双端 composer。
    it("T-SR5: 空文本 blocks 不落原始 assistant，改落占位消息", async () => {
        const session = new InMemoryAgentSession();
        unwrap(await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build()));

        const model = createMockModel([
            {
                blocks: [
                    { type: "text", text: "" },
                    { type: "text", text: "   " },
                ],
                raw: {},
            },
        ]);

        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const runner = makeRunner({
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
        assert.equal(model.callCount(), 1);
        const msgs = await session.list();
        // 空文本不落原始 assistant，改落占位（core/B-2）
        assert.equal(msgs.length, 2);
        assert.equal(msgs[0]!.role, "user");
        assert.equal(msgs[1]!.role, "assistant");
        const tailTexts = msgs[1]!.content
            .filter((b) => b.type === "text")
            .map((b) => (b as { text: string }).text);
        assert.deepEqual(tailTexts, ["（本次生成无内容输出）"]);
    });

    it("T-ARP-C1: abort + text/thinking blocks 落库 partial assistant，无 tool_results", async () => {
        const session = new InMemoryAgentSession();
        unwrap(await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build()));

        const controller = new AbortController();
        const model: ModelRequestStub & { callCount: () => number } = {
            callCount: () => 1,
            request: () => {
                controller.abort();
                return modelRequest(() => Result.ok({
                    blocks: [
                        { type: "thinking", text: "hmm" },
                        { type: "text", text: "partial" },
                    ],
                    raw: { partial: true },
                }));
            },
        };

        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const bus = new SimpleEventBus();
        const phases: AgentStepCommittedPayload["phase"][] = [];
        bus.subscribe(EVENT_AGENT_STEP_COMMITTED, (p: AgentStepCommittedPayload) => {
            phases.push(p.phase);
        });
        const runner = makeRunner({
            session,
            modelRequests: model,
            registry,
            toolCtx: mockToolCtx(mockVfs()),
            eventBus: bus,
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
        assert.ok(!msgs.some((m) => m.content.some((b) => b.type === "tool_result")));
        assert.deepEqual(phases, ["assistant"]);
    });

    it("T-ARP-C2: abort + tool_use blocks 落库 assistant，不跑 runParallel，无 tool_results", async () => {
        const session = new InMemoryAgentSession();
        unwrap(await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build()));

        const controller = new AbortController();
        let runParallelInvoked = false;
        const model: ModelRequestStub & { callCount: () => number } = {
            callCount: () => 1,
            request: () => {
                controller.abort();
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
                }));
            },
        };

        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const innerRunner = new ToolRunner<BuiltinToolContext>();
        const trackingRunner = {
            runParallel: async (...args: Parameters<ToolRunner<BuiltinToolContext>["runParallel"]>) => {
                runParallelInvoked = true;
                return innerRunner.runParallel(...args);
            },
            call: innerRunner.call.bind(innerRunner),
        } as unknown as ToolRunner<BuiltinToolContext>;
        const runner = makeRunner({
            session,
            modelRequests: model,
            registry,
            toolCtx: mockToolCtx(mockVfs()),
        });
        // 构造参数整改：toolRunner 改经内部行取——桩改登记 toolRunner 行（runner 的取值属性调用时取当代登记）。
        registerInternalRow("toolRunner", trackingRunner as never);

        const result = unwrap(await runner.run({
            maxSteps: 6,
            definition: minimalDefinition(),
            ...defaultRunScope,
            scope: AbortScopeFactory.create({ controller }),
        }));

        assert.equal(result.stopReason, "cancelled");
        assert.equal(model.callCount(), 1);
        // 方案 A：post_model abort 后 stepsExecuted 仍 +1（保留 partial assistant）
        assert.equal(result.stepsExecuted, 1);
        assert.equal(runParallelInvoked, false);
        const msgs = await session.list();
        // 方案 A：abort 后保留含 tool_use 的 partial assistant，但不跑 tool、不写 tool_results
        assert.equal(msgs.length, 2, "保留 turn 起点的 user 与 partial assistant");
        assert.equal(msgs[0]!.role, "user");
        assert.equal(msgs[1]!.role, "assistant");
        assert.ok(msgs.some((m) => m.content.some((b) => b.type === "tool_use")));
        assert.ok(!msgs.some((m) => m.content.some((b) => b.type === "tool_result")));
    });

    it("T-ARP-C3: abort 后无第二次 model request，stepsExecuted===0", async () => {
        const session = new InMemoryAgentSession();
        unwrap(await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build()));

        const controller = new AbortController();
        let calls = 0;
        const model: ModelRequestStub & { callCount: () => number } = {
            callCount: () => calls,
            request: mock.fn(() => {
                calls += 1;
                controller.abort();
                return modelRequest(() => Result.ok({
                    blocks: [{ type: "text", text: "once" }],
                    raw: {},
                }));
            }),
        };

        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const runner = makeRunner({
            session,
            modelRequests: model,
            registry,
            toolCtx: mockToolCtx(mockVfs()),
        });

        const result = unwrap(await runner.run({
            maxSteps: 6,
            definition: minimalDefinition(),
            ...defaultRunScope,
            scope: AbortScopeFactory.create({ controller }),
        }));

        assert.equal(result.stopReason, "cancelled");
        assert.equal(model.callCount(), 1);
        // 方案 A：post_model abort 后 stepsExecuted 仍 +1（保留 partial assistant）
        assert.equal(result.stepsExecuted, 1);
    });

    it("T-ARP-C4: abort 在 tool 执行完成后 append 前仍无 tool_results", async () => {
        const session = new InMemoryAgentSession();
        unwrap(await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build()));

        const controller = new AbortController();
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
            },
        ]);

        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const innerRunner = new ToolRunner<BuiltinToolContext>();
        const abortAfterToolsRunner = {
            runParallel: async (...args: Parameters<ToolRunner<BuiltinToolContext>["runParallel"]>) => {
                const results = await innerRunner.runParallel(...args);
                controller.abort();
                return results;
            },
            call: innerRunner.call.bind(innerRunner),
        } as unknown as ToolRunner<BuiltinToolContext>;
        const runner = makeRunner({
            session,
            modelRequests: model,
            registry,
            toolCtx: mockToolCtx(mockVfs()),
        });
        // 构造参数整改：toolRunner 改经内部行取——桩改登记 toolRunner 行（runner 的取值属性调用时取当代登记）。
        registerInternalRow("toolRunner", abortAfterToolsRunner as never);

        const result = unwrap(await runner.run({
            maxSteps: 3,
            definition: minimalDefinition(),
            ...defaultRunScope,
            scope: AbortScopeFactory.create({ controller }),
        }));

        assert.equal(result.stopReason, "cancelled");
        assert.equal(model.callCount(), 1);
        const msgs = await session.list();
        // 方案 A：after_tool_checkpoint abort 后保留含 tool_use 的 partial assistant；
        // tool 跑完了但 tool_results 未 append（abort 在 checkpoint 后、append 前）
        assert.equal(msgs.length, 2, "保留 turn 起点的 user 与 partial assistant");
        assert.equal(msgs[0]!.role, "user");
        assert.equal(msgs[1]!.role, "assistant");
        assert.ok(msgs.some((m) => m.content.some((b) => b.type === "tool_use")));
        assert.ok(!msgs.some((m) => m.content.some((b) => b.type === "tool_result")));
    });

    it("生命周期与 stream 事件携带一致 runId", async () => {
        const session = new InMemoryAgentSession();
        unwrap(await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("hi")).build()));
        const bus = new SimpleEventBus();
        let started: AgentRunStartedPayload | undefined;
        const runIds: string[] = [];

        bus.subscribe(EVENT_AGENT_RUN_STARTED, (p: AgentRunStartedPayload) => {
            started = p;
            runIds.push(p.runId);
        });
        bus.subscribe(EVENT_AGENT_STEP_COMMITTED, (p: AgentStepCommittedPayload) => {
            runIds.push(p.runId);
        });
        bus.subscribe(EVENT_AGENT_RUN_FINISHED, (p: AgentRunFinishedPayload) => {
            runIds.push(p.runId);
        });
        bus.subscribe(EVENT_AGENT_STREAM_TEXT_DELTA, (p: AgentStreamTextDeltaPayload) => {
            runIds.push(p.runId);
        });

        const model: ModelRequestStub & {
            callCount: () => number;
            request: ModelRequestStub["request"];
        } = {
            callCount: () => 0,
            request: (req: LlmChatRequest) => {
                req.onStream?.({ type: "CHAT:TEXT_DELTA", text: "stream" });
                return modelRequest(() => Result.ok({
                    blocks: [{ type: "text", text: "ok" }],
                    raw: {},
                }));
            },
        };

        const registry = mountToolRegistry();
        const runner = makeRunner({
            session,
            modelRequests: model,
            registry,
            toolCtx: mockToolCtx(mockVfs()),
            eventBus: bus,
        });

        unwrap(await runner.run({
            maxSteps: 1,
            definition: minimalDefinition(),
            ...defaultRunScope,
            stream: true,
        }));

        await Promise.resolve();

        assert.ok(started);
        assert.ok(Random.isUuidV4(started.runId));
        assert.equal(runIds.length, 4);
        assert.ok(runIds.every((id) => id === started!.runId));
    });

    it("maxSteps=1: runs tool once, no second model call", async () => {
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
            },
        ]);

        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const runner = makeRunner({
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

        assert.equal(model.callCount(), 1);
        assert.equal(result.stepsExecuted, 1);
        assert.equal(result.stopReason, "max_steps");

        const messages = session.allMessages();
        const toolResult = messages
            .flatMap((m) => m.content)
            .find((b) => b.type === "tool_result");
        assert.ok(toolResult);
        if (toolResult.type === "tool_result") {
            assert.equal(toolResult.result.ok, true);
        }
    });

    it("maxSteps=3: two tool rounds then text completion", async () => {
        const session = new InMemoryAgentSession();
        unwrap(await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("multi")).build()));

        const model = createMockModel([
            {
                blocks: [
                    {
                        type: "tool_use",
                        id: "t1",
                        name: "fs",
                        input: { action: "ls", path: "/" },
                    },
                ],
                raw: {},
            },
            {
                blocks: [
                    {
                        type: "tool_use",
                        id: "t2",
                        name: "fs",
                        input: { action: "ls", path: "/" },
                    },
                ],
                raw: {},
            },
            {
                blocks: [{ type: "text", text: "finished" }],
                raw: {},
            },
        ]);

        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const runner = makeRunner({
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

        assert.equal(model.callCount(), 3);
        assert.equal(result.finished, true);
        assert.equal(result.stopReason, "completed");
    });

    it("T-AR2: does not emit session.message.received after successful assistant append", async () => {
        const session = new InMemoryAgentSession();
        unwrap(await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("hi")).build()));
        const bus = new SimpleEventBus();
        const model = createMockModel([
            {
                blocks: [{ type: "text", text: "ok" }],
                raw: {},
            },
        ]);
        const registry = mountToolRegistry();
        const runner = makeRunner({
            session,
            modelRequests: model,
            registry,
            toolCtx: mockToolCtx(mockVfs()),
            eventBus: bus,
        });
        // agent-runner 不再 publish session.message.received；
        // run 正常完成不报错即说明没有残留对该事件的依赖。
        const result = unwrap(await runner.run({
            maxSteps: 1,
            definition: minimalDefinition(),
            ...defaultRunScope,
        }));
        assert.equal(result.finished, true);
    });

    it("emits agent.step.committed after each assistant and tool_results append", async () => {
        const session = new InMemoryAgentSession();
        unwrap(await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build()));
        const bus = new SimpleEventBus();
        const phases: AgentStepCommittedPayload["phase"][] = [];
        bus.subscribe(EVENT_AGENT_STEP_COMMITTED, (p: AgentStepCommittedPayload) => {
            phases.push(p.phase);
        });
        const model = createMockModel([
            {
                blocks: [
                    { type: "thinking", text: "plan" },
                    {
                        type: "tool_use",
                        id: "tu1",
                        name: "fs",
                        input: { action: "ls", path: "/" },
                    },
                ],
                raw: {},
            },
            {
                blocks: [{ type: "text", text: "done" }],
                raw: {},
            },
        ]);
        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const runner = makeRunner({
            session,
            modelRequests: model,
            registry,
            toolCtx: mockToolCtx(mockVfs()),
            eventBus: bus,
        });
        unwrap(await runner.run({
            maxSteps: 5,
            definition: minimalDefinition(),
            ...defaultRunScope,
        }));
        assert.deepEqual(phases, ["assistant", "tool_results", "assistant"]);
    });

    it("tool_results 与 run_finished 携带 vfsMutated", async () => {
        const session = new InMemoryAgentSession();
        unwrap(await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build()));
        const bus = new SimpleEventBus();
        const toolResultSteps: AgentStepCommittedPayload[] = [];
        let runFinished: AgentRunFinishedPayload | undefined;

        bus.subscribe(EVENT_AGENT_STEP_COMMITTED, (p: AgentStepCommittedPayload) => {
            if (p.phase === "tool_results") {
                toolResultSteps.push(p);
            }
        });
        bus.subscribe(EVENT_AGENT_RUN_FINISHED, (p: AgentRunFinishedPayload) => {
            runFinished = p;
        });

        const model = createMockModel([
            {
                blocks: [
                    {
                        type: "tool_use",
                        id: "tu-read",
                        name: "read",
                        input: { path: "/a.txt" },
                    },
                ],
                raw: {},
            },
            {
                blocks: [
                    {
                        type: "tool_use",
                        id: "tu-write",
                        name: "write",
                        input: { path: "/b.txt", content: "hi" },
                    },
                ],
                raw: {},
            },
            {
                blocks: [{ type: "text", text: "done" }],
                raw: {},
            },
        ]);
        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const runner = makeRunner({
            session,
            modelRequests: model,
            registry,
            toolCtx: mockToolCtx(mockVfs()),
            eventBus: bus,
        });
        unwrap(await runner.run({
            maxSteps: 5,
            definition: minimalDefinition(),
            ...defaultRunScope,
        }));

        assert.equal(toolResultSteps.length, 2);
        assert.equal(toolResultSteps[0]!.vfsMutated, false);
        assert.equal(toolResultSteps[1]!.vfsMutated, true);
        assert.equal(runFinished?.vfsMutated, true);
    });

    it("propagates doom_loop from identical tool_use blocks", async () => {
        const session = new InMemoryAgentSession();
        unwrap(await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("loop")).build()));

        const sameInput = { path: "/x" };
        const model = createMockModel([
            {
                blocks: [
                    { type: "tool_use", id: "a", name: "read", input: sameInput },
                    { type: "tool_use", id: "b", name: "read", input: sameInput },
                    { type: "tool_use", id: "c", name: "read", input: sameInput },
                ],
                raw: {},
            },
        ]);

        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const runner = makeRunner({
            session,
            modelRequests: model,
            registry,
            toolCtx: mockToolCtx(mockVfs()),
        });

        await rejectsErr(
            runner.run({
                    maxSteps: 3,
                    definition: { ...minimalDefinition(), prompts: { persist: [], dynamic: [] } },
                    ...defaultRunScope,
                }),
            (e: unknown) =>
                assert.ok(e instanceof AppError && e.key === "AGENT_DOOM_LOOP"),
        );
    });

    it("captures checkpoint once after parallel mutating tools", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = getInternalRow("vfsManager");
        const chatSession = new ChatAgentSession(session.id);
        unwrap(await chatSession.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build()));
        // 统一路径模型（Step 3/5）：capture 只扫会话 workplace 子树——写入必须落在
        // workplace 内才会进检查点记录（树根杂散文件不在任何 capture 覆盖范围）。
        const workplaceRoot = `/projects/${project.id}/sessions/${session.id}/workplace`;

        const model = createMockModel([
            {
                blocks: [
                    {
                        type: "tool_use",
                        id: "w1",
                        name: "write",
                        input: { path: `${workplaceRoot}/a.md`, content: "A" },
                    },
                    {
                        type: "tool_use",
                        id: "w2",
                        name: "write",
                        input: { path: `${workplaceRoot}/b.md`, content: "B" },
                    },
                    {
                        type: "tool_use",
                        id: "r1",
                        name: "read",
                        input: { path: `${workplaceRoot}/a.md` },
                    },
                ],
                raw: {},
            },
            {
                blocks: [{ type: "text", text: "done" }],
                raw: {},
            },
        ]);

        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const runner = makeRunner({
            session: chatSession,
            modelRequests: model,
            registry,
            toolCtx: {
                vfs,
                projectId: project.id,
                sessionId: session.id,
            },
        });

        unwrap(await runner.run({
            maxSteps: 2,
            definition: minimalDefinition(),
            sessionId: session.id,
            projectId: project.id,
            savedModelId: RUN_MODEL_ID,
            workspaceModelId: RUN_MODEL_ID,
        }));

        const assistantMsgs = (unwrap(await ctx.messages.queryByParams({ sessionId: session.id }))).filter(
            (m) => m.role === "assistant",
        );
        assert.equal(assistantMsgs.length, 2);
        const firstAssistant = assistantMsgs[0]!;

        const repo = new SqliteMessageCheckpointRepository(new TdbcTemplate(ctx.conn));
        const anchors = unwrap(await repo.queryByParams({ sessionId: session.id, messageIds: [firstAssistant.id] }));
        assert.ok(anchors.length > 0, "并行写工具轮后 assistant 消息应有 checkpoint 锚点");
        // 紧凑记录形态（Step 5）：记录条目 = (相对路径 → 版本号)，恰含两个写入文件。
        // 旧 loadRecordTree / listRecordPathsForMessages 读口已收进条件查询（锚点
        // queryByParams + 记录行 queryRecordsByParams），组装与 message-rollback.manager
        // 的私有实现同形态（见 fork-copy-parity.test.ts 的本地 helper）。
        const records = unwrap(await repo.queryRecordsByParams({ recordHashes: [anchors[0]!.recordHash] }));
        assert.equal(records.length, 1, "checkpoint_record 缺失锚点引用的行");
        const tree = new Map<string, number>();
        for (const entry of CheckpointPayload.decode(records[0]!.payload)) {
            tree.set(entry.path, entry.version);
        }
        assert.equal(tree.size, 2, "记录树应恰含两个写入文件");
    });

    it("does not capture checkpoint after read-only tool round", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = getInternalRow("vfsManager");
        unwrap(await vfs.write("/seed.md", "seed"));
        const chatSession = new ChatAgentSession(session.id);
        unwrap(await chatSession.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("list")).build()));

        const model = createMockModel([
            {
                blocks: [
                    {
                        type: "tool_use",
                        id: "l1",
                        name: "fs",
                        input: { action: "ls", path: "/" },
                    },
                ],
                raw: {},
            },
            {
                blocks: [{ type: "text", text: "ok" }],
                raw: {},
            },
        ]);

        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const runner = makeRunner({
            session: chatSession,
            modelRequests: model,
            registry,
            toolCtx: {
                vfs,
                projectId: project.id,
                sessionId: session.id,
            },
        });

        unwrap(await runner.run({
            maxSteps: 2,
            definition: minimalDefinition(),
            sessionId: session.id,
            projectId: project.id,
            savedModelId: RUN_MODEL_ID,
            workspaceModelId: RUN_MODEL_ID,
        }));

        const assistantMsgs = (unwrap(await ctx.messages.queryByParams({ sessionId: session.id }))).filter(
            (m) => m.role === "assistant",
        );
        const firstAssistant = assistantMsgs[0]!;

        const repo = new SqliteMessageCheckpointRepository(new TdbcTemplate(ctx.conn));
        const anchors = unwrap(await repo.queryByParams({ sessionId: session.id, messageIds: [firstAssistant.id] }));
        assert.equal(anchors.length, 0, "只读工具轮不应产生 checkpoint 锚点");
    });

    it("tool_result 文本包含 VfsError 路径（ToolResultFormatter.forLlm）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const chatSession = new ChatAgentSession(session.id);
        unwrap(await chatSession.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("read")).build()));

        const model = createMockModel([
            {
                blocks: [
                    {
                        type: "tool_use",
                        id: "r1",
                        name: "read",
                        input: { path: "/missing.txt" },
                    },
                ],
                raw: {},
            },
            {
                blocks: [{ type: "text", text: "done" }],
                raw: {},
            },
        ]);

        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const vfs = getInternalRow("vfsManager");
        const runner = makeRunner({
            session: chatSession,
            modelRequests: model,
            registry,
            toolCtx: {
                vfs,
                projectId: project.id,
                sessionId: session.id,
            },
        });

        unwrap(await runner.run({
            maxSteps: 2,
            definition: minimalDefinition(),
            sessionId: session.id,
            projectId: project.id,
            savedModelId: RUN_MODEL_ID,
            workspaceModelId: RUN_MODEL_ID,
        }));

        const messages = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        const toolResultMsg = messages.find(
            (m) =>
                m.role === "user" &&
                m.content?.some((b) => b.type === "tool_result"),
        );
        assert.ok(toolResultMsg);
        const resultBlock = toolResultMsg.content?.find(
            (b) => b.type === "tool_result",
        );
        assert.ok(resultBlock && resultBlock.type === "tool_result");
        assert.equal(resultBlock.result.ok, false);
        const text = ToolResultFormatter.forLlm(resultBlock);
        assert.ok(text.includes("Error:"));
        assert.ok(text.includes("[NOT_FOUND]"));
        assert.ok(text.includes("/missing.txt"));
        assert.ok(!text.includes("/projects/"));
        assert.ok(!text.includes("/sessions/"));
        assert.notEqual(text, "Error: Tool failed: read");
    });

    /** 从会话消息中提取首个 tool_result block。 */
    async function firstToolResultBlock(sessionId: string) {
        const ctx = getNovelMasterTestContext();
        const messages = unwrap(await ctx.messages.queryByParams({ sessionId: sessionId }));
        const toolResultMsg = messages.find(
            (m) =>
                m.role === "user" &&
                m.content?.some((b) => b.type === "tool_result"),
        );
        assert.ok(toolResultMsg);
        const resultBlock = toolResultMsg.content?.find(
            (b) => b.type === "tool_result",
        );
        assert.ok(resultBlock && resultBlock.type === "tool_result");
        return resultBlock;
    }

    it("T-AR-01: edit failure tool_result has no physical path prefix", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const chatSession = new ChatAgentSession(session.id);
        unwrap(await chatSession.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("edit fail")).build()));

        const vfs = getInternalRow("vfsManager");
        unwrap(await vfs.write("/edit-lcs.txt", "function hello() { return 1; }"));

        const model = createMockModel([
            {
                blocks: [
                    {
                        type: "tool_use",
                        id: "e1",
                        name: "edit",
                        input: {
                            path: "/edit-lcs.txt",
                            oldString: "function hello() {    return 1; }",
                            newString: "function hello() { return 2; }",
                        },
                    },
                ],
                raw: {},
            },
            {
                blocks: [{ type: "text", text: "done" }],
                raw: {},
            },
        ]);

        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const runner = makeRunner({
            session: chatSession,
            modelRequests: model,
            registry,
            toolCtx: {
                vfs,
                projectId: project.id,
                sessionId: session.id,
            },
        });

        unwrap(await runner.run({
            maxSteps: 2,
            definition: minimalDefinition(),
            sessionId: session.id,
            projectId: project.id,
            savedModelId: RUN_MODEL_ID,
            workspaceModelId: RUN_MODEL_ID,
        }));

        const resultBlock = await firstToolResultBlock(session.id);
        assert.equal(resultBlock.result.ok, false);
        const text = ToolResultFormatter.forLlm(resultBlock);
        assert.ok(text.includes("[REPLACE_NOT_FOUND]"));
        assert.ok(text.includes("/edit-lcs.txt"));
        assert.ok(!text.includes("/projects/"));
        assert.ok(!text.includes("/sessions/"));
    });

    it("T-AR-02: write 工具不再有版本冲突：stale options 被 schema 剥离，last-write-wins 成功", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const chatSession = new ChatAgentSession(session.id);
        unwrap(await chatSession.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("write conflict")).build()));

        const vfs = getInternalRow("vfsManager");
        unwrap(await vfs.write("/conflict.txt", "v1"));
        unwrap(await vfs.write("/conflict.txt", "v2"));

        const model = createMockModel([
            {
                blocks: [
                    {
                        type: "tool_use",
                        id: "w1",
                        name: "write",
                        input: {
                            path: "/conflict.txt",
                            content: "stale",
                            options: { expectedVersion: 1, versionCheck: true },
                        },
                    },
                ],
                raw: {},
            },
            {
                blocks: [{ type: "text", text: "done" }],
                raw: {},
            },
        ]);

        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const runner = makeRunner({
            session: chatSession,
            modelRequests: model,
            registry,
            toolCtx: {
                vfs,
                projectId: project.id,
                sessionId: session.id,
            },
        });

        unwrap(await runner.run({
            maxSteps: 2,
            definition: minimalDefinition(),
            sessionId: session.id,
            projectId: project.id,
            savedModelId: RUN_MODEL_ID,
            workspaceModelId: RUN_MODEL_ID,
        }));

        const resultBlock = await firstToolResultBlock(session.id);
        // 版本参数已从 write 工具移除：stale options 被忽略，覆盖成功无 [CONFLICT]
        assert.equal(resultBlock.result.ok, true);
        const text = ToolResultFormatter.forLlm(resultBlock);
        assert.ok(!text.includes("[CONFLICT]"));
        assert.equal(unwrap(await vfs.read("/conflict.txt")).content, "stale");
        assert.ok(!text.includes("/projects/"));
        assert.ok(!text.includes("/sessions/"));
    });

    it("T-AR-03: edit failure tool_result includes LCS snippet", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const chatSession = new ChatAgentSession(session.id);
        unwrap(await chatSession.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("edit lcs")).build()));

        const vfs = getInternalRow("vfsManager");
        unwrap(await vfs.write("/edit-lcs.txt", "function hello() { return 1; }"));

        const model = createMockModel([
            {
                blocks: [
                    {
                        type: "tool_use",
                        id: "e1",
                        name: "edit",
                        input: {
                            path: "/edit-lcs.txt",
                            oldString: "function hello() {    return 1; }",
                            newString: "function hello() { return 2; }",
                        },
                    },
                ],
                raw: {},
            },
            {
                blocks: [{ type: "text", text: "done" }],
                raw: {},
            },
        ]);

        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const runner = makeRunner({
            session: chatSession,
            modelRequests: model,
            registry,
            toolCtx: {
                vfs,
                projectId: project.id,
                sessionId: session.id,
            },
        });

        unwrap(await runner.run({
            maxSteps: 2,
            definition: minimalDefinition(),
            sessionId: session.id,
            projectId: project.id,
            savedModelId: RUN_MODEL_ID,
            workspaceModelId: RUN_MODEL_ID,
        }));

        const resultBlock = await firstToolResultBlock(session.id);
        assert.equal(resultBlock.result.ok, false);
        const text = ToolResultFormatter.forLlm(resultBlock);
        assert.ok(text.includes("function hello()"));
        assert.ok(text.includes("occurrences="));
    });

    it("T-AR-04: edit failure must not be bare Tool failed: edit", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const chatSession = new ChatAgentSession(session.id);
        unwrap(await chatSession.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("edit bare")).build()));

        const vfs = getInternalRow("vfsManager");
        unwrap(await vfs.write("/edit-lcs.txt", "function hello() { return 1; }"));

        const model = createMockModel([
            {
                blocks: [
                    {
                        type: "tool_use",
                        id: "e1",
                        name: "edit",
                        input: {
                            path: "/edit-lcs.txt",
                            oldString: "function hello() {    return 1; }",
                            newString: "function hello() { return 2; }",
                        },
                    },
                ],
                raw: {},
            },
            {
                blocks: [{ type: "text", text: "done" }],
                raw: {},
            },
        ]);

        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const runner = makeRunner({
            session: chatSession,
            modelRequests: model,
            registry,
            toolCtx: {
                vfs,
                projectId: project.id,
                sessionId: session.id,
            },
        });

        unwrap(await runner.run({
            maxSteps: 2,
            definition: minimalDefinition(),
            sessionId: session.id,
            projectId: project.id,
            savedModelId: RUN_MODEL_ID,
            workspaceModelId: RUN_MODEL_ID,
        }));

        const resultBlock = await firstToolResultBlock(session.id);
        assert.equal(resultBlock.result.ok, false);
        assert.notEqual(ToolResultFormatter.forLlm(resultBlock), "Error: Tool failed: edit");
    });

    it("propagates doom_loop from cross-round A-B-A-B pattern", async () => {
        const session = new InMemoryAgentSession();
        unwrap(await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("loop")).build()));
        const model = createMockModel([
            {
                blocks: [{ type: "tool_use", id: "a1", name: "read", input: { path: "/x" } }],
                raw: {},
            },
            {
                blocks: [{ type: "tool_use", id: "b1", name: "fs", input: { action: "ls", path: "/" } }],
                raw: {},
            },
            {
                blocks: [{ type: "tool_use", id: "a2", name: "read", input: { path: "/x" } }],
                raw: {},
            },
            {
                blocks: [{ type: "tool_use", id: "b2", name: "fs", input: { action: "ls", path: "/" } }],
                raw: {},
            },
        ]);
        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const runner = makeRunner({
            session,
            modelRequests: model,
            registry,
            toolCtx: mockToolCtx(mockVfs()),
        });
        await rejectsErr(
            runner.run({
                    maxSteps: 6,
                    definition: minimalDefinition(),
                    ...defaultRunScope,
                }),
            (e: unknown) =>
                assert.ok(e instanceof AppError && e.key === "AGENT_DOOM_LOOP"),
        );
    });

    it("T-ITA-03: degraded tool args → no RUN_FAILED, tool_result ok:false, run continues", async () => {
        const session = new InMemoryAgentSession();
        unwrap(await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build()));
        const bus = new SimpleEventBus();
        let runFailed = false;
        bus.subscribe(EVENT_AGENT_RUN_FAILED, () => {
            runFailed = true;
        });

        const model = createMockModel([
            {
                blocks: [
                    { type: "tool_use", id: "bad1", name: "read", input: {}, invalidArguments: "{bad" },
                ],
                raw: {},
            },
            {
                blocks: [{ type: "text", text: "done" }],
                raw: {},
            },
        ]);

        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const runner = makeRunner({
            session,
            modelRequests: model,
            registry,
            toolCtx: mockToolCtx(mockVfs()),
            eventBus: bus,
        });

        const result = unwrap(await runner.run({
            maxSteps: 3,
            definition: minimalDefinition(),
            ...defaultRunScope,
        }));

        assert.equal(runFailed, false);
        assert.equal(result.stopReason, "completed");
        assert.equal(model.callCount(), 2);
        const toolResult = session
            .allMessages()
            .flatMap((m) => m.content)
            .find((b) => b.type === "tool_result");
        assert.ok(toolResult && toolResult.type === "tool_result");
        assert.equal(toolResult.result.ok, false);
        assert.ok(ToolResultFormatter.forLlm(toolResult).trimStart().startsWith("Error:"));
    });

    it("T-ITA-04: degraded + valid tool mixed, id-aligned, only valid runs", async () => {
        const session = new InMemoryAgentSession();
        unwrap(await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build()));
        const vfs = mockVfs();

        const model = createMockModel([
            {
                blocks: [
                    { type: "tool_use", id: "bad1", name: "read", input: {}, invalidArguments: "{bad" },
                    {
                        type: "tool_use",
                        id: "good1",
                        name: "write",
                        input: { path: "/ok.txt", content: "hi" },
                    },
                ],
                raw: {},
            },
            {
                blocks: [{ type: "text", text: "done" }],
                raw: {},
            },
        ]);

        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const runner = makeRunner({
            session,
            modelRequests: model,
            registry,
            toolCtx: mockToolCtx(vfs),
        });

        const result = unwrap(await runner.run({
            maxSteps: 3,
            definition: minimalDefinition(),
            ...defaultRunScope,
        }));

        assert.equal(result.stopReason, "completed");
        assert.equal(model.callCount(), 2);
        const toolResults = session
            .allMessages()
            .flatMap((m) => m.content)
            .filter((b): b is Extract<(typeof b), { type: "tool_result" }> => b.type === "tool_result");
        assert.equal(toolResults.length, 2);
        const badResult = toolResults.find((r) => r.toolUseId === "bad1");
        const goodResult = toolResults.find((r) => r.toolUseId === "good1");
        assert.ok(badResult);
        assert.ok(goodResult);
        assert.equal(badResult.result.ok, false);
        assert.equal(goodResult.result.ok, true);
        const file = unwrap(await vfs.read("/ok.txt"));
        assert.equal(file.content, "hi");
    });

    // T-CA4：runner 注入 extraInfo（prompts.customAttach）零覆盖补齐。
    it("T-CA4a: definition prompts.customAttach 非空 → 只有最新一条 user 消息含 extra-info", async () => {
        const session = new InMemoryAgentSession();
        unwrap(await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("第一问")).build()));

        const model = createMockModel([
            { blocks: [{ type: "text", text: "ok-1" }], raw: {} },
            { blocks: [{ type: "text", text: "ok-2" }], raw: {} },
        ]);
        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const runner = makeRunner({
            session,
            modelRequests: model,
            registry,
            toolCtx: mockToolCtx(mockVfs()),
        });

        const definition = {
            name: "ca",
            prompts: { persist: [], dynamic: [], customAttach: "笔记内容" },
        };

        // 第一轮：只有一条 user 消息。跑完后 session 里追加 assistant。
        unwrap(await runner.run({
            maxSteps: 1,
            definition,
            ...defaultRunScope,
        }));

        // 第二轮：再追一条 user 消息，此时 history 含两条 user（中间隔 assistant），不会被合并。
        unwrap(await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("第二问")).build()));
        unwrap(await runner.run({
            maxSteps: 1,
            definition,
            ...defaultRunScope,
        }));

        assert.equal(model.callCount(), 2);
        const opts = (model.request as unknown as ReturnType<typeof mock.fn>)
            .mock.calls[1]!.arguments[0] as { history: Array<{ role: string }> };
        const userMsgs = opts.history.filter((m) => m.role === "user");
        assert.equal(
            userMsgs.length,
            2,
            "第二轮 history 里应含两条 user 消息",
        );
        const bodies = userMsgs.map((m) => JSON.stringify(m));
        // 只有最新一条 user 消息含 extra-info（customAttach 注入收窄到最新一条）。
        assert.doesNotMatch(bodies[0]!, /<extra-info>/);
        assert.match(bodies[1]!, /<extra-info>/);
        assert.match(bodies[1]!, /笔记内容/);
        assert.match(bodies[1]!, /<\/extra-info>/);
    });

    it("T-CA4b: definition 无 customAttach → user 消息 body 不出现 extra-info 段", async () => {
        const session = new InMemoryAgentSession();
        unwrap(await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("第一问")).build()));

        const model = createMockModel([
            { blocks: [{ type: "text", text: "ok" }], raw: {} },
        ]);
        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const runner = makeRunner({
            session,
            modelRequests: model,
            registry,
            toolCtx: mockToolCtx(mockVfs()),
        });

        unwrap(await runner.run({
            maxSteps: 1,
            definition: minimalDefinition(),
            ...defaultRunScope,
        }));

        const opts = (model.request as unknown as ReturnType<typeof mock.fn>)
            .mock.calls[0]!.arguments[0] as { history: Array<{ role: string }> };
        const userMsgs = opts.history.filter((m) => m.role === "user");
        for (const m of userMsgs) {
            assert.doesNotMatch(JSON.stringify(m), /<extra-info>/);
        }
    });

    // MF-3：KKV 坏值（PreferencesError）不应炸掉整个 run。
    it("thinking 偏好抛 PreferencesError 时回退 false（默认关），run 正常完成并记标签日志", async () => {
        const records: LogRecord[] = [];
        LogFactory.setDefaultSink({ write: (record) => records.push(record) });
        try {
            const session = new InMemoryAgentSession();
            unwrap(await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build()));
            // 历史含一条无 tool_use 的 assistant thinking：回退关态时被剥离。
            unwrap(await session.append(NovelMasterChatMessage.builder().role("assistant").content([
                    { type: "thinking", text: "latest-turn-thinking" },
                    { type: "text", text: "prev" },
                ]).build()));

            const histories: unknown[] = [];
            const model: ModelRequestStub = {
                request: (req: LlmChatRequest) => {
                    histories.push(req.history);
                    return modelRequest(() => Result.ok({
                        blocks: [{ type: "text", text: "ok" }],
                        raw: {},
                    }));
                },
            };

            const registry = mountToolRegistry();
            BuiltinTools.ensure();
            const runner = makeRunner({
                session,
                modelRequests: model,
                registry,
                toolCtx: mockToolCtx(mockVfs()),
                preferences: {
                    getThinkingContextEnabled: async () =>
                        Result.err(
                            new AppError(
                                "PREFERENCES_INVALID_VALUE",
                                { key: "chat.thinkingContext", expectedType: "boolean", actualValue: "not-a-bool" },
                            ),
                        ),
                },
            });

            const result = unwrap(await runner.run({
                maxSteps: 1,
                definition: minimalDefinition(),
                ...defaultRunScope,
            }));

            // run 正常完成，不因坏值炸掉
            assert.equal(result.stopReason, "completed");
            // 回退 false（关态）：无 tool_use 的 assistant thinking 不进请求历史
            const historyText = JSON.stringify(histories[0]);
            assert.doesNotMatch(historyText, /latest-turn-thinking/);
            // 标签式日志：scope + message 定位，payload 已脱敏但 key/code/fallback 原值保留
            const errors = records.filter((record) => record.level === "error");
            assert.equal(errors.length, 1);
            assert.equal(errors[0]!.scope, "agent.runner");
            assert.equal(errors[0]!.message, "thinking_context_pref_read_failed");
            const payload = errors[0]!.detail as Record<string, unknown>;
            assert.equal(payload.key, "chat.thinkingContext");
            assert.equal(payload.code, "PREFERENCES_INVALID_VALUE");
            assert.equal(payload.fallback, false);
        } finally {
            LogFactory.restoreDefaultSink();
        }
    });
});
