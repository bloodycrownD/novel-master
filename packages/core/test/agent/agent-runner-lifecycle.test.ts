import {  getNovelMasterTestContext, novelMasterTestFixture  } from "../helpers/novel-master-fixture.js";
import type { AgentRunResult } from "../../src/api/model/agent/agent-run-result.js";
import type { AppError } from "../../src/api/common/errors/app-error.js";
import type { SkillService } from "../../src/api/service/skills/port/skill.port.js";
import {  freshCore, getInternalRow, registerInternalRow  } from "../helpers/fresh-core.js";
import {  SqliteModelRepository  } from "../../src/internal/domain/repository/model/impl/sqlite-model.repository.js";
import type { PersistentPreferences } from "../../src/api/service/persistent-preferences/port/persistent-preferences.port.js";
import assert from "node:assert/strict";
import {  unwrap  } from "../helpers/result-unwrap.js";
import {  describe, it  } from "node:test";
import {  Result  } from "../../src/api/common/errors/result.js";
import { type AgentDefinition } from "@novel-master/core/model/agent";
import {  DefaultAgentRunner, type AgentRunnerPreferences, type AgentRunnerSkills  } from "../../src/internal/domain/manager/agent/agent-runner.manager.js";
import type { AgentSession } from "../../src/internal/domain/manager/agent/chat-agent-session.manager.js";
import type { AgentRunOptions } from "../../src/internal/domain/manager/agent/agent-runner.manager.js";
import type { ToolRegistry } from "../../src/internal/domain/manager/tool/core/tool-registry.manager.js";
import {  type BuiltinToolContext  } from "../../src/internal/domain/manager/tool/core/builtin-tool-context.manager.js";
import {  InMemoryAgentSession  } from "../../src/internal/domain/component/agent/agent-in-memory-session.js";
import { TextBlocks } from "@novel-master/core/model/message";
import type { DefaultModelRequestService, ModelRequestParams } from "../../src/internal/domain/manager/model/model-request.manager.js";
import { modelRequest } from "./model-request-stub.js";
import {  type LlmChatResult  } from "../../src/api/model/llm/index.js";
import { SimpleEventBus } from "@novel-master/core/common";
import { BuiltinTools } from "../../src/internal/domain/manager/tool/core/register-builtin-tools.manager.js";
import { mountToolRegistry } from "../helpers/split-tool-registry.js";
import {  createMemorySessionKkv  } from "../helpers/prompt-layout-test-helpers.js";
import { type VfsManager } from "@/internal/domain/manager/vfs/vfs.manager.js";

const RUN_MODEL_ID = "anthropic/claude";
const PROJECT_ID = "p1";
const SESSION_ID = "s1";

// registerRunnerDeps 经 getNovelMasterTestContext 取共享内存库（freshCore 的 conn 条目、
// repos 真行都要 conn），先注册文件级 before/after 夹具再跑用例。
novelMasterTestFixture();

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

function mockToolCtx(vfs: VfsManager): BuiltinToolContext {
    return {
        vfs,
        projectId: PROJECT_ID,
        sessionId: SESSION_ID,
    };
}

import {  noopModelRepository  } from "../helpers/noop-model-repo.js";

describe("AgentRunner dynamic 区 once 语义", () => {
    it("R1: dynamic block only on step 0 history", async () => {
        const session = new InMemoryAgentSession();
        await session.append("user", TextBlocks.of("go"));

        const definition: AgentDefinition = {
            name: "kick-agent",
            prompts: {
                persist: [],
                dynamicEnabled: true,
                dynamic: [
                    { name: "kick", type: "text", role: "user", content: "继续" },
                ],
            },
        };

        const captured: ModelRequestParams[] = [];
        const model: Pick<DefaultModelRequestService, "request"> = {
            request(params: ModelRequestParams) {
                captured.push(params);
                const step = captured.length - 1;
                return modelRequest(() => {
                    if (step === 0) {
                        return Result.ok({
                            assistantText: "",
                            blocks: [
                                {
                                    type: "tool_use",
                                    id: "t1",
                                    name: "read",
                                    input: { path: "/x" },
                                },
                            ],
                            raw: {},
                        } satisfies LlmChatResult);
                    }
                    return Result.ok({
                        assistantText: "done",
                        blocks: [{ type: "text", text: "done" }],
                        raw: {},
                    } satisfies LlmChatResult);
                });
            },
        };

        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const runner = registerRunnerDeps({
            session,
            modelRequests: model,
            registry,
            toolCtx: mockToolCtx(mockVfs()),
        });

        unwrap(await runner.run({
            definition,
            sessionId: SESSION_ID,
            projectId: PROJECT_ID,
            savedModelId: RUN_MODEL_ID,
            workspaceModelId: RUN_MODEL_ID,
            maxSteps: 3,
        }));

        assert.equal(captured.length, 2);
        const step0Kick = captured[0]!.messages.find((m) => m.id === "prompt:kick");
        assert.ok(step0Kick);
        const step1Kick = captured[1]!.messages.find((m) => m.id === "prompt:kick");
        assert.equal(step1Kick, undefined);
    });

    it("R2: 跨轮新 run 的 step 0 重新注入 dynamic 块", async () => {
        const definition: AgentDefinition = {
            name: "again-agent",
            prompts: {
                persist: [],
                dynamicEnabled: true,
                dynamic: [
                    { name: "ctx", type: "text", role: "user", content: "prefix" },
                ],
            },
        };

        const captured: ModelRequestParams[] = [];
        const model: Pick<DefaultModelRequestService, "request"> = {
            request(params: ModelRequestParams) {
                captured.push(params);
                const step = captured.length;
                return modelRequest(() => {
                    if (step % 2 === 1) {
                        return Result.ok({
                            assistantText: "",
                            blocks: [
                                {
                                    type: "tool_use",
                                    id: "t1",
                                    name: "read",
                                    input: { path: "/x" },
                                },
                            ],
                            raw: {},
                        } satisfies LlmChatResult);
                    }
                    return Result.ok({
                        assistantText: "ok",
                        blocks: [{ type: "text", text: "ok" }],
                        raw: {},
                    } satisfies LlmChatResult);
                });
            },
        };

        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const makeRunner = (session: InMemoryAgentSession) =>
            registerRunnerDeps({
                session,
                modelRequests: model,
                registry,
                toolCtx: mockToolCtx(mockVfs()),
            });

        // 第一轮 run：step0 注入、step1 跳过
        const session1 = new InMemoryAgentSession();
        await session1.append("user", TextBlocks.of("go"));
        await makeRunner(session1).run({
            definition,
            sessionId: SESSION_ID,
            projectId: PROJECT_ID,
            savedModelId: RUN_MODEL_ID,
            workspaceModelId: RUN_MODEL_ID,
            maxSteps: 3,
        });
        assert.ok(captured[0]!.messages.some((m) => m.id === "prompt:ctx"));
        assert.ok(
            !captured[1]!.messages.some((m) => m.id === "prompt:ctx"),
            "step1 不应重复注入 dynamic 块"
        );

        // 第二轮新 run（同一 session 续接）：step0 重新注入
        await session1.append("user", TextBlocks.of("go again"));
        await makeRunner(session1).run({
            definition,
            sessionId: SESSION_ID,
            projectId: PROJECT_ID,
            savedModelId: RUN_MODEL_ID,
            workspaceModelId: RUN_MODEL_ID,
            maxSteps: 3,
        });
        assert.ok(
            captured[2]!.messages.some((m) => m.id === "prompt:ctx"),
            "新 run 的 step0 应重新注入 dynamic 块"
        );
        assert.ok(
            !captured[3]!.messages.some((m) => m.id === "prompt:ctx"),
            "新 run 的 step1 仍不应注入"
        );
    });

    it("R3: system 来自 layout.system 字段", async () => {
        const session = new InMemoryAgentSession();
        await session.append("user", TextBlocks.of("go"));

        const definition: AgentDefinition = {
            name: "sys-agent",
            prompts: {
                system: "你是助手",
                persist: [],
                dynamic: [],
            },
        };

        let systemArg: string | undefined;
        const model: Pick<DefaultModelRequestService, "request"> = {
            request(params: ModelRequestParams) {
                systemArg = params.system;
                return modelRequest(() => Result.ok({
                    assistantText: "ok",
                    blocks: [{ type: "text", text: "ok" }],
                    raw: {},
                } satisfies LlmChatResult));
            },
        };

        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const runner = registerRunnerDeps({
            session,
            modelRequests: model,
            registry,
            toolCtx: mockToolCtx(mockVfs()),
        });

        unwrap(await runner.run({
            definition,
            sessionId: SESSION_ID,
            projectId: PROJECT_ID,
            savedModelId: RUN_MODEL_ID,
            workspaceModelId: RUN_MODEL_ID,
        }));

        assert.equal(systemArg, "你是助手");
    });
});
