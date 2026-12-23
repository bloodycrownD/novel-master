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
import type { SkillService } from "../../src/api/service/skills/port/skill.port.js";
import {  freshCore, getInternalRow, registerInternalRow  } from "../helpers/fresh-core.js";
import {  SqliteModelRepository  } from "../../src/internal/domain/repository/model/impl/sqlite-model.repository.js";
import type { PersistentPreferences } from "../../src/api/service/persistent-preferences/port/persistent-preferences.port.js";
import assert from "node:assert/strict";
import {  describe, it, mock  } from "node:test";
import {  Result  } from "../../src/api/common/errors/result.js";
import {  unwrap  } from "../helpers/result-unwrap.js";
import { type AgentDefinition } from "@novel-master/core/model/agent";
import {  DefaultAgentRunner,  type AgentRunOptions, type AgentRunnerPreferences, type AgentRunnerSkills  } from "../../src/internal/domain/manager/agent/agent-runner.manager.js";
import type { AgentSession } from "../../src/internal/domain/manager/agent/chat-agent-session.manager.js";
import type { ToolRegistry } from "../../src/internal/domain/manager/tool/core/tool-registry.manager.js";
import {  InMemoryAgentSession  } from "../../src/internal/domain/component/agent/agent-in-memory-session.js";
import { TextBlocks } from "@novel-master/core/model/message";
import {  AbortScopeFactory  } from "../../src/internal/domain/component/abort/abort-scope-factory.js";
import { BuiltinTools } from "../../src/internal/domain/manager/tool/core/register-builtin-tools.manager.js";
import { mountToolRegistry } from "../helpers/split-tool-registry.js";
import {  type BuiltinToolContext  } from "../../src/internal/domain/manager/tool/core/builtin-tool-context.manager.js";
import type { LlmChatResult } from "../../src/api/model/llm/index.js";
import type { DefaultModelRequestService } from "../../src/internal/domain/manager/model/model-request.manager.js";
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
    model: Pick<DefaultModelRequestService, "request">,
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
            await session.append("user", TextBlocks.of("go"));

            const model: Pick<DefaultModelRequestService, "request"> = {
                request: (params) => {
                    // 此刻 runner 已记录 requestStartedAtMs；推进时钟模拟各事件时点。
                    const started = Date.now();
                    return modelRequest(() => {
                        clock.now = started + 300;
                        params.onStream?.({ type: "CHAT:THINKING_DELTA", text: "hmm" });
                        clock.now = started + 500;
                        params.onStream?.({ type: "CHAT:TEXT_DELTA", text: "he" });
                        clock.now = started + 2300;
                        const result: LlmChatResult = {
                            assistantText: "hi",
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
            await session.append("user", TextBlocks.of("go"));

            const model: Pick<DefaultModelRequestService, "request"> = {
                request: () => {
                    const started = Date.now();
                    clock.now = started + 1800;
                    return modelRequest(() => Result.ok({
                        assistantText: "hi",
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

    it("post-model abort 的 partial append 仍携带耗时；result.usage 缺失时 usage 仅含耗时字段（T-AR3）", async () => {
        const { clock, restore } = installFakeClock();
        try {
            const session = new InMemoryAgentSession();
            await session.append("user", TextBlocks.of("go"));

            const controller = new AbortController();
            const model: Pick<DefaultModelRequestService, "request"> = {
                request: () => {
                    const started = Date.now();
                    // 请求进行中 abort，但 request 正常返回（post-model abort 路径）
                    controller.abort();
                    clock.now = started + 900;
                    return modelRequest(() => Result.ok({
                        assistantText: "partial",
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
            // token 字段缺失 → 不影响统计口径（USAGE_NOT_NULL_SQL 不计入该行）
            assert.equal(assistant!.usage?.promptTokens, undefined);
            assert.deepEqual(assistant!.usage, { firstTokenMs: 900, durationMs: 900 });
        } finally {
            restore();
        }
    });
});
