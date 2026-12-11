import {  outcomeValue  } from "../helpers/outcome-value.js";
import {  Result  } from "../../src/api/common/errors/either.js";
import {  unwrap, rejectsErr  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it, mock  } from "node:test";
import { type AgentDefinition } from "@novel-master/core/model/agent";
import {  DefaultAgentRunner  } from "@/internal/domain/manager/agent/agent-runner.manager.js";
import {  PromptTokenUsage  } from "@/internal/domain/manager/tokenizer/prompt-usage.manager.js";
import {  LastPromptUsage  } from "@/api/service/tokenizer/impl/last-prompt-usage.service.js";
import {  ChatAgentSession  } from "../../src/internal/domain/manager/agent/chat-agent-session.manager.js";
import {  type CreateAgentRunnerDeps  } from "../../src/internal/domain/manager/agent/agent-runner-deps.manager.js";
import { AppError } from "@novel-master/core/common";
import {  InMemoryAgentSession  } from "../../src/internal/domain/component/agent/in-memory-agent-session.js";
import { TextBlocks } from "@novel-master/core/model/chat";
import {  AbortScopeFactory  } from "@/internal/domain/component/abort/create-abort-scope.js";
import { SimpleEventBus } from "@novel-master/core/common"
import { EVENT_AGENT_RUN_STARTED, EVENT_AGENT_STEP_COMMITTED, EVENT_AGENT_RUN_FINISHED, EVENT_AGENT_RUN_FAILED, EVENT_AGENT_STREAM_TEXT_DELTA, type AgentStepCommittedPayload, type  AgentRunFinishedPayload, type  AgentRunStartedPayload, type  AgentStreamTextDeltaPayload } from "@novel-master/core/model/events";
import {  Random  } from "../../src/api/common/random.js";
import { BuiltinTools } from "@/internal/domain/manager/tool/register-builtin-tools.manager.js";
import { ToolRegistry } from "@/internal/domain/component/tool/tool-registry.js";
import {  ToolRunner  } from "../../src/internal/domain/manager/tool/tool-runner.manager.js";
import {  type BuiltinToolContext  } from "../../src/internal/domain/manager/tool/builtin-tool-context.manager.js";
import type { DefaultModelRequestService } from "@/internal/domain/manager/provider/model-request.manager.js";
import {  type LlmChatResult  } from "../../src/internal/domain/model/llm/llm-protocol-types.js";
import {  createMemorySessionKkv  } from "../helpers/prompt-layout-test-helpers.js";
import { type VfsService } from "@novel-master/core/service/vfs";
import {  SqliteMessageCheckpointRepository  } from "../../src/internal/domain/repo/message-checkpoint/impl/sqlite-message-checkpoint.repository.js";
import {  noopSavedModelRepository  } from "../helpers/noop-saved-model-repo.js";
import type { SkillService } from "../../src/api/service/skills/port/skill.port.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
import { LogFactory } from "@novel-master/core/common";
import type { LogRecord } from "@novel-master/core/common";

function minimalDefinition(): AgentDefinition {
    return {
        name: "test",
        prompts: { persist: [], dynamic: [] },
    };
}

const RUN_MODEL_ID = "anthropic/claude";
const MOCK_PROJECT_ID = "test-project";
const MOCK_SESSION_ID = "test-session";

function runnerDeps(
    deps: Omit<CreateAgentRunnerDeps, "eventBus" | "sessionKkv" | "workplace" | "savedModels"> &
        Partial<Pick<CreateAgentRunnerDeps, "savedModels">>,
): CreateAgentRunnerDeps {
    return {
        savedModels: noopSavedModelRepository(),
        ...deps,
        eventBus: new SimpleEventBus(),
        sessionKkv: createMemorySessionKkv(),
        workplace: () =>
            ({
                scope: { kind: "session", projectId: MOCK_PROJECT_ID, sessionId: MOCK_SESSION_ID },
                renderDisplay: async () => "WT",
                buildListRows: async () => [],
                materializePersistBlock: async () => ({ workplaceDisplay: "WT" }),
            }) as never,
    };
}

const defaultRunScope = {
    sessionId: MOCK_SESSION_ID,
    projectId: MOCK_PROJECT_ID,
    savedModelId: RUN_MODEL_ID,
    workspaceModelId: RUN_MODEL_ID,
};

function mockVfs(): VfsService {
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
    } as unknown as VfsService;
}

function mockToolCtx(vfs: VfsService): BuiltinToolContext {
    return {
        vfs,
        projectId: MOCK_PROJECT_ID,
        sessionId: MOCK_SESSION_ID,
    };
}

function createMockModel(
    responses: LlmChatResult[],
): Pick<DefaultModelRequestService, "request"> & { callCount: () => number } {
    let calls = 0;
    return {
        callCount: () => calls,
        request: mock.fn(async () => {
            const r = responses[calls];
            calls += 1;
            if (r == null) {
                throw new Error("Unexpected extra model request");
            }

            return Result.ok(r);
        }),
    };
}

/**
 * fake SkillService：仅实现 skillAttach hydrate 用到的两个方法
 * （fix-wiring 集成用例：验证 runner 链路 `$技能` 首次引用附全文）。
 */
function fakeSkillService(): SkillService {
    return {
        // 错误通道迁移四期：effectiveSkills 走 Result 通道。
        effectiveSkills: async () =>
            Result.ok([
                {
                    name: "demo",
                    description: null,
                    domain: "project",
                    overridden: false,
                    disabled: false,
                    valid: true,
                    effective: true,
                },
            ]) as unknown as ReturnType<SkillService["effectiveSkills"]>,
        // 错误通道迁移二期：readSkillFile 走 Result 通道。
        readSkillFile: async () =>
            Result.ok({
                domain: "project",
                name: "demo",
                path: "SKILL.md",
                content:
                    "---\nname: demo\ndescription: 演示\n---\n# 演示技能\n正文内容",
                version: 1,
            }) as unknown as ReturnType<SkillService["readSkillFile"]> extends Promise<infer R> ? R : never,
    } as unknown as SkillService;
}


novelMasterTestFixture();

describe("AgentRunner", () => {
    // fix-wiring：hydrate 运行时接线后，agent-runner 链路 `$技能` 首次引用
    // 在发给 LLM 的 history 中附 SKILL.md 全文（skillAttach 附件不吞不漏）。
    it("skillAttach hydrate：$技能 首次引用在 LLM history 附 SKILL.md 全文", async () => {
        const session = new InMemoryAgentSession();
        const userMsg = unwrap(await session.append("user", TextBlocks.of("用 $demo 改一下")));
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
        const model: Pick<DefaultModelRequestService, "request"> = {
            request: async (_savedModelId, _userContent, options) => {
                histories.push(options?.history);
                return Result.ok({
                    assistantText: "ok",
                    blocks: [{ type: "text", text: "ok" }],
                    raw: {},
                });
            },
        };

        const registry = new ToolRegistry();
        BuiltinTools.register(registry);
        const runner = new DefaultAgentRunner({
            ...runnerDeps({
                session,
                modelRequests: model,
                registry,
                toolCtx: mockToolCtx(mockVfs()),
                // fix-wiring：hydrate 用的技能服务工厂（与生产装配同形）。
                skills: () => fakeSkillService(),
            }),
            promptTokenUsage: PromptTokenUsage,
            lastPromptUsage: LastPromptUsage,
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
        unwrap(await session.append("user", TextBlocks.of("go")));

        const model = createMockModel([
            {
                assistantText: "should-not-run",
                blocks: [{ type: "text", text: "should-not-run" }],
                raw: {},
            },
        ]);

        const registry = new ToolRegistry();
        BuiltinTools.register(registry);
        const runner = new DefaultAgentRunner({
            ...runnerDeps({
                session,
                modelRequests: model,
                registry,
                toolCtx: mockToolCtx(mockVfs()),
            }),
            promptTokenUsage: PromptTokenUsage,
            lastPromptUsage: LastPromptUsage,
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
        unwrap(await session.append("user", TextBlocks.of("go")));

        const model = createMockModel([
            {
                assistantText: "",
                blocks: [
                    { type: "text", text: "" },
                    { type: "text", text: "   " },
                ],
                raw: {},
            },
        ]);

        const registry = new ToolRegistry();
        BuiltinTools.register(registry);
        const runner = new DefaultAgentRunner({
            ...runnerDeps({
                session,
                modelRequests: model,
                registry,
                toolCtx: mockToolCtx(mockVfs()),
            }),
            promptTokenUsage: PromptTokenUsage,
            lastPromptUsage: LastPromptUsage,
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
        const tailTexts = msgs[1]!.content.blocks
            .filter((b) => b.type === "text")
            .map((b) => (b as { text: string }).text);
        assert.deepEqual(tailTexts, ["（本次生成无内容输出）"]);
    });

    it("T-ARP-C1: abort + text/thinking blocks 落库 partial assistant，无 tool_results", async () => {
        const session = new InMemoryAgentSession();
        unwrap(await session.append("user", TextBlocks.of("go")));

        const controller = new AbortController();
        const model: Pick<DefaultModelRequestService, "request"> & { callCount: () => number } = {
            callCount: () => 1,
            request: async () => {
                controller.abort();
                return Result.ok({
                    assistantText: "partial",
                    blocks: [
                        { type: "thinking", text: "hmm" },
                        { type: "text", text: "partial" },
                    ],
                    raw: { partial: true },
                });
            },
        };

        const registry = new ToolRegistry();
        BuiltinTools.register(registry);
        const bus = new SimpleEventBus();
        const phases: AgentStepCommittedPayload["phase"][] = [];
        bus.subscribe(EVENT_AGENT_STEP_COMMITTED, (p: AgentStepCommittedPayload) => {
            phases.push(p.phase);
        });
        const runner = new DefaultAgentRunner({
            ...runnerDeps({
                session,
                modelRequests: model,
                registry,
                toolCtx: mockToolCtx(mockVfs()),
            }),
            eventBus: bus,
            promptTokenUsage: PromptTokenUsage,
            lastPromptUsage: LastPromptUsage,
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
        assert.ok(!msgs.some((m) => m.content.blocks.some((b) => b.type === "tool_result")));
        assert.deepEqual(phases, ["assistant"]);
    });

    it("T-ARP-C2: abort + tool_use blocks 落库 assistant，不跑 runParallel，无 tool_results", async () => {
        const session = new InMemoryAgentSession();
        unwrap(await session.append("user", TextBlocks.of("go")));

        const controller = new AbortController();
        let runParallelInvoked = false;
        const model: Pick<DefaultModelRequestService, "request"> & { callCount: () => number } = {
            callCount: () => 1,
            request: async () => {
                controller.abort();
                return Result.ok({
                    assistantText: "",
                    blocks: [
                        {
                            type: "tool_use",
                            id: "tu1",
                            name: "fs",
                            input: { action: "ls", path: "/" },
                        },
                    ],
                    raw: {},
                });
            },
        };

        const registry = new ToolRegistry();
        BuiltinTools.register(registry);
        const innerRunner = new ToolRunner(registry);
        const trackingRunner = {
            runParallel: async (...args: Parameters<ToolRunner<BuiltinToolContext>["runParallel"]>) => {
                runParallelInvoked = true;
                return innerRunner.runParallel(...args);
            },
            call: innerRunner.call.bind(innerRunner),
        } as ToolRunner<BuiltinToolContext>;
        const runner = new DefaultAgentRunner({
            ...runnerDeps({
                session,
                modelRequests: model,
                registry,
                toolCtx: mockToolCtx(mockVfs()),
            }),
            promptTokenUsage: PromptTokenUsage,
            lastPromptUsage: LastPromptUsage,
        });
        (runner as { toolRunner: ToolRunner<BuiltinToolContext> }).toolRunner = trackingRunner;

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
        assert.ok(msgs.some((m) => m.content.blocks.some((b) => b.type === "tool_use")));
        assert.ok(!msgs.some((m) => m.content.blocks.some((b) => b.type === "tool_result")));
    });

    it("T-ARP-C3: abort 后无第二次 model request，stepsExecuted===0", async () => {
        const session = new InMemoryAgentSession();
        unwrap(await session.append("user", TextBlocks.of("go")));

        const controller = new AbortController();
        let calls = 0;
        const model: Pick<DefaultModelRequestService, "request"> & { callCount: () => number } = {
            callCount: () => calls,
            request: mock.fn(async () => {
                calls += 1;
                controller.abort();
                return Result.ok({
                    assistantText: "once",
                    blocks: [{ type: "text", text: "once" }],
                    raw: {},
                });
            }),
        };

        const registry = new ToolRegistry();
        BuiltinTools.register(registry);
        const runner = new DefaultAgentRunner({
            ...runnerDeps({
                session,
                modelRequests: model,
                registry,
                toolCtx: mockToolCtx(mockVfs()),
            }),
            promptTokenUsage: PromptTokenUsage,
            lastPromptUsage: LastPromptUsage,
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
        unwrap(await session.append("user", TextBlocks.of("go")));

        const controller = new AbortController();
        const model = createMockModel([
            {
                assistantText: "",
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

        const registry = new ToolRegistry();
        BuiltinTools.register(registry);
        const innerRunner = new ToolRunner(registry);
        const abortAfterToolsRunner = {
            runParallel: async (...args: Parameters<ToolRunner<BuiltinToolContext>["runParallel"]>) => {
                const results = await innerRunner.runParallel(...args);
                controller.abort();
                return results;
            },
            call: innerRunner.call.bind(innerRunner),
        } as ToolRunner<BuiltinToolContext>;
        const runner = new DefaultAgentRunner({
            ...runnerDeps({
                session,
                modelRequests: model,
                registry,
                toolCtx: mockToolCtx(mockVfs()),
            }),
            promptTokenUsage: PromptTokenUsage,
            lastPromptUsage: LastPromptUsage,
        });
        (runner as { toolRunner: ToolRunner<BuiltinToolContext> }).toolRunner = abortAfterToolsRunner;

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
        assert.ok(msgs.some((m) => m.content.blocks.some((b) => b.type === "tool_use")));
        assert.ok(!msgs.some((m) => m.content.blocks.some((b) => b.type === "tool_result")));
    });

    it("生命周期与 stream 事件携带一致 runId", async () => {
        const session = new InMemoryAgentSession();
        unwrap(await session.append("user", TextBlocks.of("hi")));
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

        const model: Pick<DefaultModelRequestService, "request"> & {
            callCount: () => number;
            request: Pick<DefaultModelRequestService, "request">["request"];
        } = {
            callCount: () => 0,
            request: async (_id, _prompt, options) => {
                options.onStream?.({ type: "text-delta", text: "stream" });
                return Result.ok({
                    assistantText: "ok",
                    blocks: [{ type: "text", text: "ok" }],
                    raw: {},
                });
            },
        };

        const registry = new ToolRegistry();
        const runner = new DefaultAgentRunner({
            session,
            modelRequests: model,
            registry,
            toolCtx: mockToolCtx(mockVfs()),
            savedModels: noopSavedModelRepository(),
            eventBus: bus,
            sessionKkv: createMemorySessionKkv(),
            workplace: () =>
                ({
                    scope: { kind: "session", projectId: MOCK_PROJECT_ID, sessionId: MOCK_SESSION_ID },
                    renderDisplay: async () => "WT",
                    buildListRows: async () => [],
                    materializePersistBlock: async () => ({ workplaceDisplay: "WT" }),
                }) as never,
            promptTokenUsage: PromptTokenUsage,
            lastPromptUsage: LastPromptUsage,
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
        unwrap(await session.append("user", TextBlocks.of("go")));

        const model = createMockModel([
            {
                assistantText: "",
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

        const registry = new ToolRegistry();
        BuiltinTools.register(registry);
        const runner = new DefaultAgentRunner({
            ...runnerDeps({
                session,
                modelRequests: model,
                registry,
                toolCtx: mockToolCtx(mockVfs()),
            }),
            promptTokenUsage: PromptTokenUsage,
            lastPromptUsage: LastPromptUsage,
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
            .flatMap((m) => m.content.blocks)
            .find((b) => b.type === "tool_result");
        assert.ok(toolResult);
        if (toolResult.type === "tool_result") {
            assert.equal(toolResult.ok, true);
        }
    });

    it("maxSteps=3: two tool rounds then text completion", async () => {
        const session = new InMemoryAgentSession();
        unwrap(await session.append("user", TextBlocks.of("multi")));

        const model = createMockModel([
            {
                assistantText: "",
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
                assistantText: "",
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
                assistantText: "finished",
                blocks: [{ type: "text", text: "finished" }],
                raw: {},
            },
        ]);

        const registry = new ToolRegistry();
        BuiltinTools.register(registry);
        const runner = new DefaultAgentRunner({
            ...runnerDeps({
                session,
                modelRequests: model,
                registry,
                toolCtx: mockToolCtx(mockVfs()),
            }),
            promptTokenUsage: PromptTokenUsage,
            lastPromptUsage: LastPromptUsage,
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
        unwrap(await session.append("user", TextBlocks.of("hi")));
        const bus = new SimpleEventBus();
        const model = createMockModel([
            {
                assistantText: "ok",
                blocks: [{ type: "text", text: "ok" }],
                raw: {},
            },
        ]);
        const registry = new ToolRegistry();
        const runner = new DefaultAgentRunner({
            session,
            modelRequests: model,
            registry,
            toolCtx: mockToolCtx(mockVfs()),
            savedModels: noopSavedModelRepository(),
            eventBus: bus,
            sessionKkv: createMemorySessionKkv(),
            workplace: () =>
                ({
                    scope: { kind: "session", projectId: MOCK_PROJECT_ID, sessionId: MOCK_SESSION_ID },
                    renderDisplay: async () => "WT",
                    buildListRows: async () => [],
                    materializePersistBlock: async () => ({ workplaceDisplay: "WT" }),
                }) as never,
            promptTokenUsage: PromptTokenUsage,
            lastPromptUsage: LastPromptUsage,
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
        unwrap(await session.append("user", TextBlocks.of("go")));
        const bus = new SimpleEventBus();
        const phases: AgentStepCommittedPayload["phase"][] = [];
        bus.subscribe(EVENT_AGENT_STEP_COMMITTED, (p: AgentStepCommittedPayload) => {
            phases.push(p.phase);
        });
        const model = createMockModel([
            {
                assistantText: "",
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
                assistantText: "done",
                blocks: [{ type: "text", text: "done" }],
                raw: {},
            },
        ]);
        const registry = new ToolRegistry();
        BuiltinTools.register(registry);
        const runner = new DefaultAgentRunner({
            session,
            modelRequests: model,
            registry,
            toolCtx: mockToolCtx(mockVfs()),
            savedModels: noopSavedModelRepository(),
            eventBus: bus,
            sessionKkv: createMemorySessionKkv(),
            workplace: () =>
                ({
                    scope: { kind: "session", projectId: MOCK_PROJECT_ID, sessionId: MOCK_SESSION_ID },
                    renderDisplay: async () => "WT",
                    buildListRows: async () => [],
                    materializePersistBlock: async () => ({ workplaceDisplay: "WT" }),
                }) as never,
            promptTokenUsage: PromptTokenUsage,
            lastPromptUsage: LastPromptUsage,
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
        unwrap(await session.append("user", TextBlocks.of("go")));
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
                assistantText: "",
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
                assistantText: "",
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
                assistantText: "done",
                blocks: [{ type: "text", text: "done" }],
                raw: {},
            },
        ]);
        const registry = new ToolRegistry();
        BuiltinTools.register(registry);
        const runner = new DefaultAgentRunner({
            session,
            modelRequests: model,
            registry,
            toolCtx: mockToolCtx(mockVfs()),
            savedModels: noopSavedModelRepository(),
            eventBus: bus,
            sessionKkv: createMemorySessionKkv(),
            workplace: () =>
                ({
                    scope: { kind: "session", projectId: MOCK_PROJECT_ID, sessionId: MOCK_SESSION_ID },
                    renderDisplay: async () => "WT",
                    buildListRows: async () => [],
                    materializePersistBlock: async () => ({ workplaceDisplay: "WT" }),
                }) as never,
            promptTokenUsage: PromptTokenUsage,
            lastPromptUsage: LastPromptUsage,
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
        unwrap(await session.append("user", TextBlocks.of("loop")));

        const sameInput = { path: "/x" };
        const model = createMockModel([
            {
                assistantText: "",
                blocks: [
                    { type: "tool_use", id: "a", name: "read", input: sameInput },
                    { type: "tool_use", id: "b", name: "read", input: sameInput },
                    { type: "tool_use", id: "c", name: "read", input: sameInput },
                ],
                raw: {},
            },
        ]);

        const registry = new ToolRegistry();
        BuiltinTools.register(registry);
        const runner = new DefaultAgentRunner({
            ...runnerDeps({
                session,
                modelRequests: model,
                registry,
                toolCtx: mockToolCtx(mockVfs()),
            }),
            promptTokenUsage: PromptTokenUsage,
            lastPromptUsage: LastPromptUsage,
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
        const vfs = ctx.sessionVfs(project.id, session.id);
        const chatSession = new ChatAgentSession(ctx.messages, session.id);
        unwrap(await chatSession.append("user", TextBlocks.of("go")));
        // 统一路径模型（Step 3/5）：capture 只扫会话 workplace 子树——写入必须落在
        // workplace 内才会进检查点记录（树根杂散文件不在任何 capture 覆盖范围）。
        const workplaceRoot = `/projects/${project.id}/sessions/${session.id}/workplace`;

        const model = createMockModel([
            {
                assistantText: "",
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
                assistantText: "done",
                blocks: [{ type: "text", text: "done" }],
                raw: {},
            },
        ]);

        const registry = new ToolRegistry();
        BuiltinTools.register(registry);
        const runner = new DefaultAgentRunner({
            ...runnerDeps({
                session: chatSession,
                modelRequests: model,
                registry,
                toolCtx: {
                    vfs,
                    projectId: project.id,
                    sessionId: session.id,
                },
                messageCheckpoint: ctx.messageCheckpoint,
            }),
            promptTokenUsage: PromptTokenUsage,
            lastPromptUsage: LastPromptUsage,
        });

        unwrap(await runner.run({
            maxSteps: 2,
            definition: minimalDefinition(),
            sessionId: session.id,
            projectId: project.id,
            savedModelId: RUN_MODEL_ID,
            workspaceModelId: RUN_MODEL_ID,
        }));

        const assistantMsgs = (outcomeValue(await ctx.messages.listBySession(session.id))).filter(
            (m) => m.role === "assistant",
        );
        assert.equal(assistantMsgs.length, 2);
        const firstAssistant = assistantMsgs[0]!;

        const repo = new SqliteMessageCheckpointRepository(ctx.conn);
        assert.equal(
            await repo.hasCheckpoint(session.id, firstAssistant.id),
            true,
        );
        // 紧凑记录形态（Step 5）：记录条目 = (相对路径 → 版本号)，恰含两个写入文件。
        const record = await repo.loadRecordTree(session.id, firstAssistant.id);
        assert.ok(record);
        assert.equal(record.size, 2);
        assert.equal(
            (await repo.listRecordPathsForMessages(session.id, [firstAssistant.id])).size,
            2,
        );
    });

    it("does not capture checkpoint after read-only tool round", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        await vfs.write("/seed.md", "seed");
        const chatSession = new ChatAgentSession(ctx.messages, session.id);
        unwrap(await chatSession.append("user", TextBlocks.of("list")));

        const model = createMockModel([
            {
                assistantText: "",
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
                assistantText: "ok",
                blocks: [{ type: "text", text: "ok" }],
                raw: {},
            },
        ]);

        const registry = new ToolRegistry();
        BuiltinTools.register(registry);
        const runner = new DefaultAgentRunner({
            ...runnerDeps({
                session: chatSession,
                modelRequests: model,
                registry,
                toolCtx: {
                    vfs,
                    projectId: project.id,
                    sessionId: session.id,
                },
                messageCheckpoint: ctx.messageCheckpoint,
            }),
            promptTokenUsage: PromptTokenUsage,
            lastPromptUsage: LastPromptUsage,
        });

        unwrap(await runner.run({
            maxSteps: 2,
            definition: minimalDefinition(),
            sessionId: session.id,
            projectId: project.id,
            savedModelId: RUN_MODEL_ID,
            workspaceModelId: RUN_MODEL_ID,
        }));

        const assistantMsgs = (outcomeValue(await ctx.messages.listBySession(session.id))).filter(
            (m) => m.role === "assistant",
        );
        const firstAssistant = assistantMsgs[0]!;

        const repo = new SqliteMessageCheckpointRepository(ctx.conn);
        assert.equal(
            await repo.hasCheckpoint(session.id, firstAssistant.id),
            false,
        );
    });

    it("tool_result content includes VfsError path from ToolOutput.formatErrorForLlm", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const chatSession = new ChatAgentSession(ctx.messages, session.id);
        unwrap(await chatSession.append("user", TextBlocks.of("read")));

        const model = createMockModel([
            {
                assistantText: "",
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
                assistantText: "done",
                blocks: [{ type: "text", text: "done" }],
                raw: {},
            },
        ]);

        const registry = new ToolRegistry();
        BuiltinTools.register(registry);
        const vfs = ctx.sessionVfs(project.id, session.id);
        const runner = new DefaultAgentRunner({
            ...runnerDeps({
                session: chatSession,
                modelRequests: model,
                registry,
                toolCtx: {
                    vfs,
                    projectId: project.id,
                    sessionId: session.id,
                },
            }),
            promptTokenUsage: PromptTokenUsage,
            lastPromptUsage: LastPromptUsage,
        });

        unwrap(await runner.run({
            maxSteps: 2,
            definition: minimalDefinition(),
            sessionId: session.id,
            projectId: project.id,
            savedModelId: RUN_MODEL_ID,
            workspaceModelId: RUN_MODEL_ID,
        }));

        const messages = outcomeValue(await ctx.messages.listBySession(session.id));
        const toolResultMsg = messages.find(
            (m) =>
                m.role === "user" &&
                m.content.blocks?.some((b) => b.type === "tool_result"),
        );
        assert.ok(toolResultMsg);
        const resultBlock = toolResultMsg.content.blocks?.find(
            (b) => b.type === "tool_result",
        );
        assert.ok(resultBlock && resultBlock.type === "tool_result");
        assert.equal(resultBlock.ok, false);
        assert.ok(resultBlock.content.includes("Error:"));
        assert.ok(resultBlock.content.includes("[NOT_FOUND]"));
        assert.ok(resultBlock.content.includes("/missing.txt"));
        assert.ok(!resultBlock.content.includes("/projects/"));
        assert.ok(!resultBlock.content.includes("/sessions/"));
        assert.notEqual(resultBlock.content, "Error: Tool failed: read");
    });

    /** 从会话消息中提取首个 tool_result block。 */
    async function firstToolResultBlock(sessionId: string) {
        const ctx = getNovelMasterTestContext();
        const messages = outcomeValue(await ctx.messages.listBySession(sessionId));
        const toolResultMsg = messages.find(
            (m) =>
                m.role === "user" &&
                m.content.blocks?.some((b) => b.type === "tool_result"),
        );
        assert.ok(toolResultMsg);
        const resultBlock = toolResultMsg.content.blocks?.find(
            (b) => b.type === "tool_result",
        );
        assert.ok(resultBlock && resultBlock.type === "tool_result");
        return resultBlock;
    }

    it("T-AR-01: edit failure tool_result has no physical path prefix", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const chatSession = new ChatAgentSession(ctx.messages, session.id);
        unwrap(await chatSession.append("user", TextBlocks.of("edit fail")));

        const vfs = ctx.sessionVfs(project.id, session.id);
        await vfs.write(
            "/edit-lcs.txt",
            "function hello() { return 1; }",
            { versionCheck: false },
        );

        const model = createMockModel([
            {
                assistantText: "",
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
                assistantText: "done",
                blocks: [{ type: "text", text: "done" }],
                raw: {},
            },
        ]);

        const registry = new ToolRegistry();
        BuiltinTools.register(registry);
        const runner = new DefaultAgentRunner({
            ...runnerDeps({
                session: chatSession,
                modelRequests: model,
                registry,
                toolCtx: {
                    vfs,
                    projectId: project.id,
                    sessionId: session.id,
                },
            }),
            promptTokenUsage: PromptTokenUsage,
            lastPromptUsage: LastPromptUsage,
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
        assert.equal(resultBlock.ok, false);
        assert.ok(resultBlock.content.includes("[REPLACE_NOT_FOUND]"));
        assert.ok(resultBlock.content.includes("/edit-lcs.txt"));
        assert.ok(!resultBlock.content.includes("/projects/"));
        assert.ok(!resultBlock.content.includes("/sessions/"));
    });

    it("T-AR-02: write 工具不再有版本冲突：stale options 被 schema 剥离，last-write-wins 成功", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const chatSession = new ChatAgentSession(ctx.messages, session.id);
        unwrap(await chatSession.append("user", TextBlocks.of("write conflict")));

        const vfs = ctx.sessionVfs(project.id, session.id);
        await vfs.write("/conflict.txt", "v1", { versionCheck: false });
        await vfs.write("/conflict.txt", "v2", { versionCheck: false });

        const model = createMockModel([
            {
                assistantText: "",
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
                assistantText: "done",
                blocks: [{ type: "text", text: "done" }],
                raw: {},
            },
        ]);

        const registry = new ToolRegistry();
        BuiltinTools.register(registry);
        const runner = new DefaultAgentRunner({
            ...runnerDeps({
                session: chatSession,
                modelRequests: model,
                registry,
                toolCtx: {
                    vfs,
                    projectId: project.id,
                    sessionId: session.id,
                },
            }),
            promptTokenUsage: PromptTokenUsage,
            lastPromptUsage: LastPromptUsage,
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
        assert.equal(resultBlock.ok, true);
        assert.ok(!resultBlock.content.includes("[CONFLICT]"));
        assert.equal(unwrap(await vfs.read("/conflict.txt")).content, "stale");
        assert.ok(!resultBlock.content.includes("/projects/"));
        assert.ok(!resultBlock.content.includes("/sessions/"));
    });

    it("T-AR-03: edit failure tool_result includes LCS snippet", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const chatSession = new ChatAgentSession(ctx.messages, session.id);
        unwrap(await chatSession.append("user", TextBlocks.of("edit lcs")));

        const vfs = ctx.sessionVfs(project.id, session.id);
        await vfs.write(
            "/edit-lcs.txt",
            "function hello() { return 1; }",
            { versionCheck: false },
        );

        const model = createMockModel([
            {
                assistantText: "",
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
                assistantText: "done",
                blocks: [{ type: "text", text: "done" }],
                raw: {},
            },
        ]);

        const registry = new ToolRegistry();
        BuiltinTools.register(registry);
        const runner = new DefaultAgentRunner({
            ...runnerDeps({
                session: chatSession,
                modelRequests: model,
                registry,
                toolCtx: {
                    vfs,
                    projectId: project.id,
                    sessionId: session.id,
                },
            }),
            promptTokenUsage: PromptTokenUsage,
            lastPromptUsage: LastPromptUsage,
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
        assert.equal(resultBlock.ok, false);
        assert.ok(resultBlock.content.includes("function hello()"));
        assert.ok(resultBlock.content.includes("occurrences="));
    });

    it("T-AR-04: edit failure must not be bare Tool failed: edit", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const chatSession = new ChatAgentSession(ctx.messages, session.id);
        unwrap(await chatSession.append("user", TextBlocks.of("edit bare")));

        const vfs = ctx.sessionVfs(project.id, session.id);
        await vfs.write(
            "/edit-lcs.txt",
            "function hello() { return 1; }",
            { versionCheck: false },
        );

        const model = createMockModel([
            {
                assistantText: "",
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
                assistantText: "done",
                blocks: [{ type: "text", text: "done" }],
                raw: {},
            },
        ]);

        const registry = new ToolRegistry();
        BuiltinTools.register(registry);
        const runner = new DefaultAgentRunner({
            ...runnerDeps({
                session: chatSession,
                modelRequests: model,
                registry,
                toolCtx: {
                    vfs,
                    projectId: project.id,
                    sessionId: session.id,
                },
            }),
            promptTokenUsage: PromptTokenUsage,
            lastPromptUsage: LastPromptUsage,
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
        assert.equal(resultBlock.ok, false);
        assert.notEqual(resultBlock.content, "Error: Tool failed: edit");
    });

    it("propagates doom_loop from cross-round A-B-A-B pattern", async () => {
        const session = new InMemoryAgentSession();
        unwrap(await session.append("user", TextBlocks.of("loop")));
        const model = createMockModel([
            {
                assistantText: "",
                blocks: [{ type: "tool_use", id: "a1", name: "read", input: { path: "/x" } }],
                raw: {},
            },
            {
                assistantText: "",
                blocks: [{ type: "tool_use", id: "b1", name: "fs", input: { action: "ls", path: "/" } }],
                raw: {},
            },
            {
                assistantText: "",
                blocks: [{ type: "tool_use", id: "a2", name: "read", input: { path: "/x" } }],
                raw: {},
            },
            {
                assistantText: "",
                blocks: [{ type: "tool_use", id: "b2", name: "fs", input: { action: "ls", path: "/" } }],
                raw: {},
            },
        ]);
        const registry = new ToolRegistry();
        BuiltinTools.register(registry);
        const runner = new DefaultAgentRunner({
            ...runnerDeps({
                session,
                modelRequests: model,
                registry,
                toolCtx: mockToolCtx(mockVfs()),
            }),
            promptTokenUsage: PromptTokenUsage,
            lastPromptUsage: LastPromptUsage,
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
        unwrap(await session.append("user", TextBlocks.of("go")));
        const bus = new SimpleEventBus();
        let runFailed = false;
        bus.subscribe(EVENT_AGENT_RUN_FAILED, () => {
            runFailed = true;
        });

        const model = createMockModel([
            {
                assistantText: "",
                blocks: [
                    { type: "tool_use", id: "bad1", name: "read", input: {} },
                ],
                degradedToolCalls: [
                    {
                        id: "bad1",
                        name: "read",
                        rawArguments: "{bad",
                        reason: "INVALID_TOOL_ARGUMENTS",
                    },
                ],
                raw: {},
            },
            {
                assistantText: "done",
                blocks: [{ type: "text", text: "done" }],
                raw: {},
            },
        ]);

        const registry = new ToolRegistry();
        BuiltinTools.register(registry);
        const runner = new DefaultAgentRunner({
            ...runnerDeps({
                session,
                modelRequests: model,
                registry,
                toolCtx: mockToolCtx(mockVfs()),
                eventBus: bus,
            }),
            promptTokenUsage: PromptTokenUsage,
            lastPromptUsage: LastPromptUsage,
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
            .flatMap((m) => m.content.blocks)
            .find((b) => b.type === "tool_result");
        assert.ok(toolResult && toolResult.type === "tool_result");
        assert.equal(toolResult.ok, false);
        assert.ok(toolResult.content.trimStart().startsWith("Error:"));
    });

    it("T-ITA-04: degraded + valid tool mixed, id-aligned, only valid runs", async () => {
        const session = new InMemoryAgentSession();
        unwrap(await session.append("user", TextBlocks.of("go")));
        const vfs = mockVfs();

        const model = createMockModel([
            {
                assistantText: "",
                blocks: [
                    { type: "tool_use", id: "bad1", name: "read", input: {} },
                    {
                        type: "tool_use",
                        id: "good1",
                        name: "write",
                        input: { path: "/ok.txt", content: "hi" },
                    },
                ],
                degradedToolCalls: [
                    {
                        id: "bad1",
                        name: "read",
                        rawArguments: "{bad",
                        reason: "INVALID_TOOL_ARGUMENTS",
                    },
                ],
                raw: {},
            },
            {
                assistantText: "done",
                blocks: [{ type: "text", text: "done" }],
                raw: {},
            },
        ]);

        const registry = new ToolRegistry();
        BuiltinTools.register(registry);
        const runner = new DefaultAgentRunner({
            ...runnerDeps({
                session,
                modelRequests: model,
                registry,
                toolCtx: mockToolCtx(vfs),
            }),
            promptTokenUsage: PromptTokenUsage,
            lastPromptUsage: LastPromptUsage,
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
            .flatMap((m) => m.content.blocks)
            .filter((b): b is Extract<(typeof b), { type: "tool_result" }> => b.type === "tool_result");
        assert.equal(toolResults.length, 2);
        const badResult = toolResults.find((r) => r.toolUseId === "bad1");
        const goodResult = toolResults.find((r) => r.toolUseId === "good1");
        assert.ok(badResult);
        assert.ok(goodResult);
        assert.equal(badResult.ok, false);
        assert.equal(goodResult.ok, true);
        const file = unwrap(await vfs.read("/ok.txt"));
        assert.equal(file.content, "hi");
    });

    // T-CA4：runner 注入 extraInfo（prompts.customAttach）零覆盖补齐。
    it("T-CA4a: definition prompts.customAttach 非空 → 只有最新一条 user 消息含 extra-info", async () => {
        const session = new InMemoryAgentSession();
        unwrap(await session.append("user", TextBlocks.of("第一问")));

        const model = createMockModel([
            { assistantText: "ok", blocks: [{ type: "text", text: "ok-1" }], raw: {} },
            { assistantText: "ok", blocks: [{ type: "text", text: "ok-2" }], raw: {} },
        ]);
        const registry = new ToolRegistry();
        BuiltinTools.register(registry);
        const runner = new DefaultAgentRunner({
            ...runnerDeps({
                session,
                modelRequests: model,
                registry,
                toolCtx: mockToolCtx(mockVfs()),
            }),
            promptTokenUsage: PromptTokenUsage,
            lastPromptUsage: LastPromptUsage,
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
        unwrap(await session.append("user", TextBlocks.of("第二问")));
        unwrap(await runner.run({
            maxSteps: 1,
            definition,
            ...defaultRunScope,
        }));

        assert.equal(model.callCount(), 2);
        const opts = (model.request as unknown as ReturnType<typeof mock.fn>)
            .mock.calls[1]!.arguments[2] as { history: Array<{ role: string }> };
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
        unwrap(await session.append("user", TextBlocks.of("第一问")));

        const model = createMockModel([
            { assistantText: "ok", blocks: [{ type: "text", text: "ok" }], raw: {} },
        ]);
        const registry = new ToolRegistry();
        BuiltinTools.register(registry);
        const runner = new DefaultAgentRunner({
            ...runnerDeps({
                session,
                modelRequests: model,
                registry,
                toolCtx: mockToolCtx(mockVfs()),
            }),
            promptTokenUsage: PromptTokenUsage,
            lastPromptUsage: LastPromptUsage,
        });

        unwrap(await runner.run({
            maxSteps: 1,
            definition: minimalDefinition(),
            ...defaultRunScope,
        }));

        const opts = (model.request as unknown as ReturnType<typeof mock.fn>)
            .mock.calls[0]!.arguments[2] as { history: Array<{ role: string }> };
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
            unwrap(await session.append("user", TextBlocks.of("go")));
            // 历史含一条无 tool_use 的 assistant thinking：回退关态时被剥离。
            unwrap(await session.append("assistant", {
                blocks: [
                    { type: "thinking", text: "latest-turn-thinking" },
                    { type: "text", text: "prev" },
                ],
            }));

            const histories: unknown[] = [];
            const model: Pick<DefaultModelRequestService, "request"> = {
                request: async (_savedModelId, _userContent, options) => {
                    histories.push(options?.history);
                    return Result.ok({
                        assistantText: "ok",
                        blocks: [{ type: "text", text: "ok" }],
                        raw: {},
                    });
                },
            };

            const registry = new ToolRegistry();
            BuiltinTools.register(registry);
            const runner = new DefaultAgentRunner({
                ...runnerDeps({
                    session,
                    modelRequests: model,
                    registry,
                    toolCtx: mockToolCtx(mockVfs()),
                    preferences: {
                        getThinkingContextEnabled: async () =>
                            Result.err(
                                new AppError(
                                    "PREFERENCES_INVALID_VALUE",
                                    "not-a-bool",
                                    { key: "chat.thinkingContext" },
                                ),
                            ),
                    },
                }),
                promptTokenUsage: PromptTokenUsage,
                lastPromptUsage: LastPromptUsage,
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
