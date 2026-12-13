/**
 * AgentRunner message checkpoint 同步 capture 行为。
 */

import {  getNovelMasterTestContext, novelMasterTestFixture  } from "../helpers/novel-master-fixture.js";
import type { SkillService } from "../../src/api/service/skills/port/skill.port.js";
import type { BuiltinToolContext } from "../../src/internal/domain/manager/tool/builtin-tool-context.manager.js";
import { SimpleEventBus } from "@novel-master/core/common";
import {  freshCore, getInternalRow, registerInternalRow  } from "../helpers/fresh-core.js";
import {  SqliteSavedModelRepository  } from "../../src/internal/domain/repo/provider/impl/sqlite-saved-model.repository.js";
import type { CoreSet } from "../../src/api/registry/core-set.port.js";
import type { PersistentPreferences } from "../../src/api/service/persistent-preferences/port/persistent-preferences.port.js";
import assert from "node:assert/strict";
import {  describe, it, mock  } from "node:test";
import {  unwrap  } from "../helpers/result-unwrap.js";
import {  Result  } from "../../src/api/common/errors/either.js";
import { type AgentDefinition } from "@novel-master/core/model/agent";
import {  DefaultAgentRunner, type AgentRunnerPreferences, type AgentRunnerSkills, type AgentSession  } from "../../src/internal/domain/manager/agent/agent-runner.manager.js";
import type { AgentRunOptions } from "../../src/internal/domain/manager/agent/agent-runner.manager.js";
import type { ToolRegistry } from "../../src/internal/domain/manager/tool/tool-registry.manager.js";
import type { AgentRunResult } from "../../src/api/model/agent/agent-run-result.js";
import type { AppError } from "../../src/api/common/errors/app-error.js";
import {  InMemoryAgentSession  } from "../../src/internal/domain/component/agent/in-memory-agent-session.js";
import { TextBlocks } from "@novel-master/core/model/chat";
import { BuiltinTools } from "../../src/internal/domain/manager/tool/register-builtin-tools.manager.js";
import { mountToolRegistry } from "../helpers/split-tool-registry.js";
import type { DefaultModelRequestService } from "../../src/internal/domain/manager/provider/model-request.manager.js";
import {  type LlmChatResult  } from "../../src/api/model/llm/index.js";
import {  createMemorySessionKkv  } from "../helpers/prompt-layout-test-helpers.js";
import { type VfsService } from "@novel-master/core/service/vfs";
import type { DefaultMessageCheckpointService } from "../../src/internal/domain/manager/message-checkpoint/message-checkpoint.manager.js";

/**
 * di 测试改道（对象装配方案「测试」节）：DefaultAgentRunner 的依赖全部改为类内取值属性经
 * CoreInternal 取——假件登记进登记表（register 进条目，读取时条目优先于行缓存），
 * runner 只直构四个每 run 数据（session / registry / toolCtx）。与原 runnerDeps 逐键对应：
 * modelRequests / eventBus / skills / preferences 是测试可替换的假件，sessionKkv 默认登记内存
 * 假件（原 runnerDeps 同款），savedModels 经 repos 行按类取——登记只拦 SavedModelRepository 的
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
    messageCheckpoint?: Pick<DefaultMessageCheckpointService, "capture" | "backfillMissingBaselines" | "release">;
}): { run: (args: Omit<AgentRunOptions, "session" | "toolNames" | "toolCtx" | "includeCompactionOrchestrator">) => Promise<Result<AgentRunResult, AppError>> } {
    const core = freshCore(getNovelMasterTestContext().conn);
    core.register("modelRequests", options.modelRequests as DefaultModelRequestService);
    if (options.eventBus != null) core.register("eventBus", options.eventBus);
    if (options.skills != null) core.register("skills", options.skills() as unknown as SkillService);
    if (options.preferences != null) core.register("preferences", options.preferences as unknown as PersistentPreferences);
    if (options.messageCheckpoint != null) core.register("messageCheckpoint", options.messageCheckpoint as unknown as CoreSet["messageCheckpoint"]);
    registerInternalRow("sessionKkv", createMemorySessionKkv());
    const realRepos = getInternalRow("repos");
    registerInternalRow("repos", {
        get: (ctor, ...rest) =>
            ctor === SqliteSavedModelRepository
                ? (noopSavedModelRepository() as unknown as SqliteSavedModelRepository)
                : realRepos.get(ctor, ...rest),
        execute: (fn) => realRepos.execute(fn),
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

const RUN_MODEL_ID = "anthropic/claude";
const MOCK_PROJECT_ID = "test-project";
const MOCK_SESSION_ID = "test-session";

// registerRunnerDeps 经 getNovelMasterTestContext 取共享内存库（freshCore 的 conn 条目、
// repos 真行都要 conn），先注册文件级 before/after 夹具再跑用例。
novelMasterTestFixture();

import {  noopSavedModelRepository  } from "../helpers/noop-saved-model-repo.js";

function mockVfs(): VfsService {
    const files = new Map<string, string>();
    // 错误通道迁移四期：VfsService 走 Result 通道。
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
            return Result.ok({ deleted: true });
        },
    } as unknown as VfsService;
}

function mutatingToolRoundModel(): Pick<DefaultModelRequestService, "request"> {
    return {
        // 错误通道迁移四期：request 走 Result 通道。
        request: mock.fn(async (): Promise<Awaited<ReturnType<Pick<DefaultModelRequestService, "request">["request"]>>> =>
            Result.ok({
                assistantText: "",
                blocks: [
                    {
                        type: "tool_use",
                        id: "w1",
                        name: "write",
                        input: { path: "/out.txt", content: "x" },
                    },
                ],
                raw: {},
            }),
        ),
    };
}

describe("AgentRunner message checkpoint", () => {
    it("capture 失败时抛错且不 append tool_results", async () => {
        const session = new InMemoryAgentSession();
        await session.append("user", TextBlocks.of("go"));

        const captureError = new Error("capture failed");
        const messageCheckpoint: Pick<DefaultMessageCheckpointService, "capture" | "backfillMissingBaselines" | "release"> = {
            capture: mock.fn(async () => {
                throw captureError;
            }),
        };

        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const runner = registerRunnerDeps({
            session,
            modelRequests: mutatingToolRoundModel(),
            registry,
            toolCtx: {
                vfs: mockVfs(),
                projectId: MOCK_PROJECT_ID,
                sessionId: MOCK_SESSION_ID,
            },
            messageCheckpoint,
        });

        await assert.rejects(
            () =>
                runner.run({
                    maxSteps: 2,
                    definition: minimalDefinition(),
                    sessionId: MOCK_SESSION_ID,
                    projectId: MOCK_PROJECT_ID,
                    savedModelId: RUN_MODEL_ID,
                    workspaceModelId: RUN_MODEL_ID,
                }),
            (err: unknown) => err === captureError,
        );

        const msgs = await session.list();
        assert.equal(msgs.length, 2);
        assert.equal(msgs[1]!.role, "assistant");
        const hasToolResult = msgs.some((m) =>
            m.content.blocks.some((b) => b.type === "tool_result"),
        );
        assert.equal(hasToolResult, false);
    });

    it("capture 成功时正常 append tool_results", async () => {
        const session = new InMemoryAgentSession();
        await session.append("user", TextBlocks.of("go"));

        const messageCheckpoint: Pick<DefaultMessageCheckpointService, "capture" | "backfillMissingBaselines" | "release"> = {
            capture: mock.fn(async () => {}),
        };

        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const runner = registerRunnerDeps({
            session,
            modelRequests: mutatingToolRoundModel(),
            registry,
            toolCtx: {
                vfs: mockVfs(),
                projectId: MOCK_PROJECT_ID,
                sessionId: MOCK_SESSION_ID,
            },
            messageCheckpoint,
        });

        unwrap(await runner.run({
            maxSteps: 1,
            definition: minimalDefinition(),
            sessionId: MOCK_SESSION_ID,
            projectId: MOCK_PROJECT_ID,
            savedModelId: RUN_MODEL_ID,
            workspaceModelId: RUN_MODEL_ID,
        }));

        const toolResult = (await session.list())
            .flatMap((m) => m.content.blocks)
            .find((b) => b.type === "tool_result");
        assert.ok(toolResult);
        assert.equal((messageCheckpoint.capture as ReturnType<typeof mock.fn>).mock.callCount(), 1);
    });
});
