/**
 * 尾部解锁落 assistant 消息的两种收尾（run-fail-composer-lock + core/B-2）：
 *
 * 1. run 失败时主 catch 在 EVENT_AGENT_RUN_FAILED 发出前落一条 assistant 错误
 *    消息——会话尾部变 assistant 后双端 composer 的连续 user 守卫
 *    （lastMessageIsPlainUserText）自然解锁，错误也从一次性 toast 变为持久
 *    可回查。豁免两条：abort/cancelled（保留 partial 语义）、persistMessages
 *    =false（EphemeralOverlay 不落库）；幂等防御：本轮已有 assistant 落库
 *    （多步中途失败）不再追加，避免双条。
 * 2.（core/B-2）run 成功但空回复（blocks 为空或全空白文本）时落 assistant
 *    占位消息（「（本次生成无内容输出）」，不带 usage/raw），FINISHED 照发；
 *    豁免与幂等口径同款，否则尾部停在 user 会同样锁死 composer。
 *
 * @module test/agent/agent-runner-failure-message
 */

import {  getNovelMasterTestContext, novelMasterTestFixture  } from "../helpers/novel-master-fixture.js";
import type { AgentRunResult } from "../../src/api/model/agent/agent-run-result.js";
import type { SkillService } from "../../src/api/service/skills/port/skill.port.js";
import {  freshCore, getInternalRow, registerInternalRow  } from "../helpers/fresh-core.js";
import {  SqliteModelRepository  } from "../../src/internal/domain/repository/model/impl/sqlite-model.repository.js";
import type { PersistentPreferences } from "../../src/api/service/persistent-preferences/port/persistent-preferences.port.js";
import assert from "node:assert/strict";
import {  Result  } from "../../src/api/common/errors/result.js";
import {  describe, it  } from "node:test";
import {  unwrap, rejectsErr  } from "../helpers/result-unwrap.js";
import { type AgentDefinition } from "@novel-master/core/model/agent";
import {  DefaultAgentRunner, type AgentRunnerPreferences, type AgentRunnerSkills  } from "../../src/internal/domain/manager/agent/agent-runner.manager.js";
import type { AgentSession } from "../../src/internal/domain/manager/agent/chat-agent-session.manager.js";
import type { AgentRunOptions } from "../../src/internal/domain/manager/agent/agent-runner.manager.js";
import type { ToolRegistry } from "../../src/internal/domain/manager/tool/core/tool-registry.manager.js";
import {  InMemoryAgentSession  } from "../../src/internal/domain/component/agent/agent-in-memory-session.js";
import { TextBlocks } from "@novel-master/core/model/message";
import {  AbortScopeFactory  } from "../../src/internal/domain/component/abort/abort-scope-factory.js";
import { SimpleEventBus } from "@novel-master/core/common"
import { EVENT_AGENT_RUN_FAILED, EVENT_AGENT_RUN_FINISHED, type AgentRunFailedPayload, type  AgentRunFinishedPayload } from "@novel-master/core/model/events";
import { BuiltinTools } from "../../src/internal/domain/manager/tool/core/register-builtin-tools.manager.js";
import { mountToolRegistry } from "../helpers/split-tool-registry.js";
import {  type BuiltinToolContext  } from "../../src/internal/domain/manager/tool/core/builtin-tool-context.manager.js";
import type { DefaultModelRequestService } from "../../src/internal/domain/manager/model/model-request.manager.js";
import { modelRequest } from "./model-request-stub.js";
import {  type LlmChatResult  } from "../../src/api/model/llm/index.js";
import {  AppError, AppErrorOps  } from "../../src/api/common/errors/app-error.js";
import {  createMemorySessionKkv  } from "../helpers/prompt-layout-test-helpers.js";
import {  noopModelRepository  } from "../helpers/noop-model-repo.js";
import type { VfsManager } from "@/internal/domain/manager/vfs/vfs.manager.js";

const RUN_MODEL_ID = "anthropic/claude";
const MOCK_PROJECT_ID = "test-project";
const MOCK_SESSION_ID = "test-session";

/**
 * di 测试改道（对象装配方案「测试」节）：DefaultAgentRunner 的依赖全部改为类内取值属性经
 * CoreContainer 取——假件登记进登记表（register 进条目，读取时条目优先于行缓存），
 * runner 只直构四个每 run 数据（session / registry / toolCtx）。与原 runnerDeps 逐键对应：
 * modelRequests / eventBus / skills / preferences 是测试可替换的假件，sessionKkv 默认登记内存
 * 假件（原 runnerDeps 同款），savedModels 经 repos 行按类取——登记只拦 ModelPort 的
 * noop 假件、其余转投真 repos；promptTokenUsage / lastPromptUsage / workplace / messageCheckpoint
 * 走登记表真件（与原缺省填充一致）。
 */
function registerRunnerDeps(options: {
    session: AgentSession;
    modelRequests: Pick<DefaultModelRequestService, "request">;
    registry: ToolRegistry;
    toolCtx: BuiltinToolContext;
    eventBus?: SimpleEventBus;
    skills?: () => AgentRunnerSkills;
    preferences?: AgentRunnerPreferences;
}): { run: (args: Omit<AgentRunOptions, "session" | "toolNames" | "toolCtx" | "includeCompactionOrchestrator">) => Promise<Result<AgentRunResult, AppError>> } {
    const core = freshCore(getNovelMasterTestContext().conn);
    core.register("modelRequestService", options.modelRequests as DefaultModelRequestService);
    if (options.eventBus != null) core.register("eventBus", options.eventBus);
    if (options.skills != null) core.register("skillsService", options.skills() as unknown as SkillService);
    if (options.preferences != null) core.register("persistentPreferences", options.preferences as unknown as PersistentPreferences);
    registerInternalRow("sessionKkv", createMemorySessionKkv());
    const realRepos = getInternalRow("repositoryManager");
    registerInternalRow("repositoryManager", {
        get: (ctor, ...rest) =>
            ctor === SqliteModelRepository
                ? (noopModelRepository() as unknown as SqliteModelRepository)
                : realRepos.get(ctor, ...rest),
    } as typeof realRepos);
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
    return { name: "test", prompts: { persist: [], dynamic: [] } };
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
        async replace(path: string, oldString: string, content: string) {
            const c = files.get(path) ?? "";
            files.set(path, c.replace(oldString, content));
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

/** 首个 text 块文本；无 text 块返回 undefined。 */
function firstText(message: { content: { blocks: ReadonlyArray<{ type: string; text?: string }> } }): string | undefined {
    for (const b of message.content.blocks) {
        if (b.type === "text") {
            return b.text;
        }
    }
    return undefined;
}

novelMasterTestFixture();

describe("AgentRunner 失败收尾落 assistant 错误消息", () => {
    it("请求抛错：落 assistant 错误消息（含原始错误信息）、FAILED 事件仍发、落库先于事件、原错误仍抛出", async () => {
        const session = new InMemoryAgentSession();
        await session.append("user", TextBlocks.of("go"));

        const model: Pick<DefaultModelRequestService, "request"> = {
            request: () => modelRequest(() => {
                throw new Error("网络连接失败");
            }),
        };
        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const bus = new SimpleEventBus();
        const runner = registerRunnerDeps({
            session,
            modelRequests: model,
            registry,
            toolCtx: mockToolCtx(),
            eventBus: bus,
        });

        const failedPayloads: AgentRunFailedPayload[] = [];
        // FAILED 事件是同步分发的：handler 里立刻发起 session.list()，拿到的是
        // 事件发出时刻的会话快照——据此断言「错误消息落库先于事件」。
        const listAtFailed: Promise<ReadonlyArray<{ role: string; content: { blocks: ReadonlyArray<{ type: string; text?: string }> } }>>[] = [];
        bus.subscribe<AgentRunFailedPayload>(EVENT_AGENT_RUN_FAILED, (p) => {
            failedPayloads.push(p);
            listAtFailed.push(
                session.list() as Promise<never>,
            );
        });

        await assert.rejects(
            () =>
                runner.run({
                    maxSteps: 3,
                    definition: minimalDefinition(),
                    ...defaultRunScope,
                }),
            (e: unknown) => e instanceof Error && e.message === "网络连接失败",
        );

        // FAILED 事件仍发，error 为原始错误信息
        assert.equal(failedPayloads.length, 1);
        assert.equal(failedPayloads[0]!.error, "网络连接失败");
        assert.equal(failedPayloads[0]!.sessionId, MOCK_SESSION_ID);

        // 事件发出时刻，错误 assistant 已可读（落库先于事件，下游 tail reload 能读到）
        const messagesAtFailed = await listAtFailed[0]!;
        const tailAtFailed = messagesAtFailed[messagesAtFailed.length - 1]!;
        assert.equal(tailAtFailed.role, "assistant");

        // run 结束后会话尾部：user 原文 + assistant 错误消息
        const msgs = await session.list();
        assert.equal(msgs.length, 2);
        assert.equal(msgs[0]!.role, "user");
        const tail = msgs[1]!;
        assert.equal(tail.role, "assistant");
        assert.equal(tail.content.blocks.length, 1);
        assert.equal(tail.content.blocks[0]!.type, "text");
        assert.match(firstText(tail as never) ?? "", /^\[生成失败\] 网络连接失败$/);
    });

    it("abort 路径（catch 命中 AbortError）：不落错误消息，保持 partial 语义", async () => {
        const session = new InMemoryAgentSession();
        await session.append("user", TextBlocks.of("go"));

        const controller = new AbortController();
        const model: Pick<DefaultModelRequestService, "request"> = {
            request: () => {
                controller.abort();
                return modelRequest(() => {
                    const err = new Error("aborted");
                    err.name = "AbortError";
                    throw err;
                });
            },
        };
        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const runner = registerRunnerDeps({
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
        const msgs = await session.list();
        // 仅 turn 起点 user；abort 无 partial 内容可写，也无「生成失败」
        assert.equal(msgs.length, 1);
        assert.equal(msgs[0]!.role, "user");
    });

    it("persistMessages=false（EphemeralOverlay）：失败不落库", async () => {
        const session = new InMemoryAgentSession();
        await session.append("user", TextBlocks.of("go"));

        const model: Pick<DefaultModelRequestService, "request"> = {
            request: () => modelRequest(() => {
                throw new Error("网络连接失败");
            }),
        };
        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const runner = registerRunnerDeps({
            session,
            modelRequests: model,
            registry,
            toolCtx: mockToolCtx(),
        });

        await assert.rejects(
            () =>
                runner.run({
                    maxSteps: 3,
                    definition: minimalDefinition(),
                    ...defaultRunScope,
                    persistMessages: false,
                }),
            (e: unknown) => e instanceof Error && e.message === "网络连接失败",
        );

        // base session 不增消息（overlay 只进内存，失败也不落库）
        const msgs = await session.list();
        assert.equal(msgs.length, 1);
        assert.equal(msgs[0]!.role, "user");
    });

    it("T-T5: 流中断超时（idle）不重试——落 [生成失败] assistant 占位、发 FAILED 事件、原错误上抛", async () => {
        const session = new InMemoryAgentSession();
        await session.append("user", TextBlocks.of("go"));

        let calls = 0;
        const model: Pick<DefaultModelRequestService, "request"> = {
            request: () => {
                calls += 1;
                return modelRequest(() => {
                    // 模拟传输层 watchdog 空闲超时收敛上抛（流中断，已有部分输出）
                    throw new AppError("PROVIDER_STREAM_TIMEOUT", {phase: "idle", timeoutMs: 90_000, detail: "LLM stream idle for 90000ms after the last chunk"});
                });
            },
        };
        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const bus = new SimpleEventBus();
        const runner = registerRunnerDeps({
            session,
            modelRequests: model,
            registry,
            toolCtx: mockToolCtx(),
            eventBus: bus,
        });

        const failedPayloads: AgentRunFailedPayload[] = [];
        bus.subscribe<AgentRunFailedPayload>(EVENT_AGENT_RUN_FAILED, (p) => {
            failedPayloads.push(p);
        });

        // 超时错误非 AbortError：走主 catch else 分支（失败收尾）；五期起 AppError 沿 Result.err 到达，不再 throw
        await rejectsErr(
            runner.run({
                    maxSteps: 3,
                    definition: minimalDefinition(),
                    ...defaultRunScope,
                }),
            (e: unknown) => assert.ok(AppErrorOps.is(e, "PROVIDER_STREAM_TIMEOUT") && e.details?.phase === "idle"),
        );

        // 不重试：model 仅调用一次（重试分级由 model-request.service 承接，runner 侧单次上抛）
        assert.equal(calls, 1);

        // FAILED 事件照发
        assert.equal(failedPayloads.length, 1);
        assert.match(failedPayloads[0]!.error, /idle for 90000ms/);

        // [生成失败] assistant 占位落库（复用 run-fail 机制），尾部解锁 composer
        const msgs = await session.list();
        assert.equal(msgs.length, 2);
        assert.equal(msgs[0]!.role, "user");
        const tail = msgs[1]!;
        assert.equal(tail.role, "assistant");
        assert.match(
            firstText(tail as never) ?? "",
            /^\[生成失败\] LLM stream idle for 90000ms after the last chunk$/,
        );
    });

    it("幂等防御：多步 run 已有 assistant 落库后再失败，不追加错误消息", async () => {
        const session = new InMemoryAgentSession();
        await session.append("user", TextBlocks.of("go"));

        // step1 成功返回 tool_use（assistant 落库 + tool_results 回传），step2 抛错
        const responses: LlmChatResult[] = [
            {
                assistantText: "",
                blocks: [
                    { type: "tool_use", id: "t1", name: "read", input: { path: "/x" } },
                ],
                raw: {},
            },
        ];
        let calls = 0;
        const model: Pick<DefaultModelRequestService, "request"> = {
            request: () => modelRequest(() => {
                const r = responses[calls];
                calls += 1;
                if (r == null) {
                    throw new Error("第二轮网络失败");
                }

                return Result.ok(r);
            }),
        };
        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const runner = registerRunnerDeps({
            session,
            modelRequests: model,
            registry,
            toolCtx: mockToolCtx(),
        });

        await assert.rejects(
            () =>
                runner.run({
                    maxSteps: 3,
                    definition: minimalDefinition(),
                    ...defaultRunScope,
                }),
            (e: unknown) => e instanceof Error && e.message === "第二轮网络失败",
        );

        // 会话里不应出现「生成失败」——前序 step 的 assistant 已落库，
        // 尾部为 tool_results user，isPlainUserText 已为 false、composer 本就解锁。
        const msgs = await session.list();
        assert.equal(msgs.length, 3); // user + assistant(tool_use) + user(tool_results)
        for (const m of msgs) {
            assert.equal(firstText(m as never)?.includes("生成失败") ?? false, false);
        }
    });
});

describe("AgentRunner 成功但空回复落 assistant 占位消息（core/B-2）", () => {
    it("成功但 blocks 为空：占位消息落库（不带 usage/raw）、FINISHED 照发（completed）、尾部解锁", async () => {
        const session = new InMemoryAgentSession();
        await session.append("user", TextBlocks.of("go"));

        const model: Pick<DefaultModelRequestService, "request"> = {
            request: () => modelRequest(() => Result.ok({ assistantText: "", blocks: [], raw: {} })),
        };
        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const bus = new SimpleEventBus();
        const runner = registerRunnerDeps({
            session,
            modelRequests: model,
            registry,
            toolCtx: mockToolCtx(),
            eventBus: bus,
        });

        const finishedPayloads: AgentRunFinishedPayload[] = [];
        bus.subscribe<AgentRunFinishedPayload>(EVENT_AGENT_RUN_FINISHED, (p) => {
            finishedPayloads.push(p);
        });

        const result = unwrap(await runner.run({
            maxSteps: 3,
            definition: minimalDefinition(),
            ...defaultRunScope,
        }));

        // run 本身照常成功收尾
        assert.equal(result.finished, true);
        assert.equal(result.stopReason, "completed");
        assert.equal(finishedPayloads.length, 1);
        assert.equal(finishedPayloads[0]!.stopReason, "completed");

        // 尾部解锁推导：末条为 assistant（lastMessageIsPlainUserText 随之 false）
        const msgs = await session.list();
        assert.equal(msgs.length, 2);
        const tail = msgs[1]!;
        assert.equal(tail.role, "assistant");
        assert.equal(tail.content.blocks.length, 1);
        assert.equal(tail.content.blocks[0]!.type, "text");
        assert.equal(firstText(tail as never), "（本次生成无内容输出）");
        // 占位不带 usage/raw：模型没有产出可统计的内容，避免脏统计行
        assert.equal(tail.raw, null);
        assert.equal(tail.usage, undefined);
    });

    it("成功但 blocks 仅空白文本：同样落占位（hasMeaningfulAssistantBlocks 判空口径）", async () => {
        const session = new InMemoryAgentSession();
        await session.append("user", TextBlocks.of("go"));

        const model: Pick<DefaultModelRequestService, "request"> = {
            request: () => modelRequest(() => Result.ok({
                assistantText: "  \n\t",
                blocks: [{ type: "text", text: "  \n\t" }],
                raw: {},
            })),
        };
        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const runner = registerRunnerDeps({
            session,
            modelRequests: model,
            registry,
            toolCtx: mockToolCtx(),
        });

        const result = unwrap(await runner.run({
            maxSteps: 3,
            definition: minimalDefinition(),
            ...defaultRunScope,
        }));

        assert.equal(result.stopReason, "completed");
        const msgs = await session.list();
        assert.equal(msgs.length, 2);
        assert.equal(msgs[1]!.role, "assistant");
        assert.equal(firstText(msgs[1]! as never), "（本次生成无内容输出）");
    });

    it("幂等防御：多步 run 已有 assistant 落库后再遇空回复，不追加占位", async () => {
        const session = new InMemoryAgentSession();
        await session.append("user", TextBlocks.of("go"));

        // step1 返回 tool_use（assistant 落库 + tool_results 回传），step2 空回复
        const responses: LlmChatResult[] = [
            {
                assistantText: "",
                blocks: [{ type: "tool_use", id: "t1", name: "read", input: { path: "/x" } }],
                raw: {},
            },
            { assistantText: "", blocks: [], raw: {} },
        ];
        let calls = 0;
        const model: Pick<DefaultModelRequestService, "request"> = {
            request: () => modelRequest(() => {
                const r = responses[calls];
                calls += 1;
                return Result.ok(r ?? { assistantText: "", blocks: [], raw: {} });
            }),
        };
        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const runner = registerRunnerDeps({
            session,
            modelRequests: model,
            registry,
            toolCtx: mockToolCtx(),
        });

        const result = unwrap(await runner.run({
            maxSteps: 3,
            definition: minimalDefinition(),
            ...defaultRunScope,
        }));

        // step2 空回复照常 completed 收尾
        assert.equal(result.stopReason, "completed");
        // 会话长度不因占位多一条：尾部是 tool_results user，本就不锁 composer
        const msgs = await session.list();
        assert.equal(msgs.length, 3); // user + assistant(tool_use) + user(tool_results)
        for (const m of msgs) {
            assert.equal(firstText(m as never)?.includes("本次生成无内容输出") ?? false, false);
        }
    });

    it("persistMessages=false（EphemeralOverlay）：成功空回复不落占位", async () => {
        const session = new InMemoryAgentSession();
        await session.append("user", TextBlocks.of("go"));

        const model: Pick<DefaultModelRequestService, "request"> = {
            request: () => modelRequest(() => Result.ok({ assistantText: "", blocks: [], raw: {} })),
        };
        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const runner = registerRunnerDeps({
            session,
            modelRequests: model,
            registry,
            toolCtx: mockToolCtx(),
        });

        const result = unwrap(await runner.run({
            maxSteps: 3,
            definition: minimalDefinition(),
            ...defaultRunScope,
            persistMessages: false,
        }));

        assert.equal(result.stopReason, "completed");
        // base session 不增消息（overlay 只进内存，占位落了也不可见）
        const msgs = await session.list();
        assert.equal(msgs.length, 1);
        assert.equal(msgs[0]!.role, "user");
    });

    it("不回归：正常成功（meaningful text）照常落原样 assistant，不出现占位文案", async () => {
        const session = new InMemoryAgentSession();
        await session.append("user", TextBlocks.of("go"));

        const model: Pick<DefaultModelRequestService, "request"> = {
            request: () => modelRequest(() => Result.ok({
                assistantText: "hello",
                blocks: [{ type: "text", text: "hello" }],
                raw: {},
            })),
        };
        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const runner = registerRunnerDeps({
            session,
            modelRequests: model,
            registry,
            toolCtx: mockToolCtx(),
        });

        const result = unwrap(await runner.run({
            maxSteps: 3,
            definition: minimalDefinition(),
            ...defaultRunScope,
        }));

        assert.equal(result.stopReason, "completed");
        const msgs = await session.list();
        assert.equal(msgs.length, 2);
        const tail = msgs[1]!;
        assert.equal(tail.role, "assistant");
        assert.equal(firstText(tail as never), "hello");
        // 正常路径 usage 照带（含耗时字段），未被占位分支误伤
        assert.notEqual(tail.usage, undefined);
    });

    it("不回归：post-model abort 且空 blocks：cancelled 收尾、不落占位（保留 abort 语义）", async () => {
        const session = new InMemoryAgentSession();
        await session.append("user", TextBlocks.of("go"));

        const controller = new AbortController();
        const model: Pick<DefaultModelRequestService, "request"> = {
            request: () => {
                // 请求正常返回空 blocks，但 signal 已置 abort（provider 未透传中断）
                controller.abort();
                return modelRequest(() => Result.ok({ assistantText: "", blocks: [], raw: {} }));
            },
        };
        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const runner = registerRunnerDeps({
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
        // abort 分支不落占位：保持「用户主动停止、无 partial 不写」的原语义
        const msgs = await session.list();
        assert.equal(msgs.length, 1);
        assert.equal(msgs[0]!.role, "user");
    });
});
