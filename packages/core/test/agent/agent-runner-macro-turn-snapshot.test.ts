import assert from "node:assert/strict";
import type { AgentRunResult } from "../../src/api/model/agent/agent-run-result.js";
import type { AppError } from "../../src/api/common/errors/app-error.js";
import {  unwrap  } from "../helpers/result-unwrap.js";
import {  describe, it, mock  } from "node:test";
import {  Result  } from "../../src/api/common/errors/either.js";
import type { SkillService } from "../../src/api/service/skills/port/skill.port.js";
import type { PersistentPreferences } from "../../src/api/service/persistent-preferences/port/persistent-preferences.port.js";
import { type AgentDefinition } from "@novel-master/core/model/agent";
import type {  AgentRunnerPreferences, AgentRunnerSkills, AgentSession  } from "../../src/internal/domain/manager/agent/agent-runner.manager.js";
import type { AgentRunOptions } from "../../src/internal/domain/manager/agent/agent-runner.manager.js";
import type { ToolRegistry } from "../../src/internal/domain/manager/tool/tool-registry.manager.js";
import {  type BuiltinToolContext  } from "../../src/internal/domain/manager/tool/builtin-tool-context.manager.js";
import type { DefaultModelRequestService } from "../../src/internal/domain/manager/provider/model-request.manager.js";
import type { ModelRequestOptions } from "../../src/internal/domain/manager/provider/model-request.manager.js";
import {  type LlmChatResult  } from "../../src/api/model/llm/index.js";
import { type VfsService } from "@novel-master/core/service/vfs";
import type { WorkplaceService } from "@novel-master/core/service/workplace";

// mock 必须先注册：下面 fixture / fresh-core / agent-runner 的动态 import 都会连带加载
// workplace.manager 真模块，ESM 缓存里的真类抢在 mock 前落地就拦不住了（node 的模块
// mock 不回溯已加载模块，实证见本文件 git 历史）。
// runner 在 run 内按根路径现造 WorkplaceManager（协作类现造，不经登记表），观测缝只能
// 落在这一个类上：mock.module 换类，构造即返回当前用例备好的假件——构造器返回对象会
// 替换 this，端口方法全部转发到假件上，renderFileTree 的调用计数原样可断言。
let currentWorkplace: WorkplaceService | undefined;
mock.module("../../src/internal/domain/manager/workplace/workplace.manager.js", {
    namedExports: {
        WorkplaceManager: class {
            constructor(_rootPath: string) {
                if (currentWorkplace == null) {
                    throw new Error("currentWorkplace not set for this test");
                }
                return currentWorkplace as unknown as object;
            }
        },
    },
});

// fixture（→ novel-master → @novel-master/core）与 fresh-core（→ core-rows → 各服务行）
// 的静态 import 会在 mock 注册前把真模块装进缓存——一律挪到 mock.module 之后动态加载。
const { getNovelMasterTestContext, novelMasterTestFixture } = await import("../helpers/novel-master-fixture.js");
const { freshCore, getInternalRow, registerInternalRow } = await import("../helpers/fresh-core.js");
const { SqliteSavedModelRepository } = await import("../../src/internal/domain/repo/provider/impl/sqlite-saved-model.repository.js");
const { noopSavedModelRepository } = await import("../helpers/noop-saved-model-repo.js");
const { DefaultAgentRunner } = await import("../../src/internal/domain/manager/agent/agent-runner.manager.js");
const { InMemoryAgentSession } = await import("../../src/internal/domain/component/agent/in-memory-agent-session.js");
const { TextBlocks } = await import("@novel-master/core/model/chat");
const { MessageBodyText } = await import("../../src/internal/domain/component/chat/message-body-text.js");
const { SimpleEventBus } = await import("@novel-master/core/common");
const { BuiltinTools } = await import("../../src/internal/domain/manager/tool/register-builtin-tools.manager.js");
import { mountToolRegistry } from "../helpers/split-tool-registry.js";
const { createMemorySessionKkv } = await import("../helpers/prompt-layout-test-helpers.js");

const RUN_MODEL_ID = "anthropic/claude";
const PROJECT_ID = "p1";
const SESSION_ID = "s1";

// 本文件经 getNovelMasterTestContext 取共享内存库（repos 真行 / savedModels 假件都要 conn），
// 先注册文件级 before/after 夹具再跑用例。
novelMasterTestFixture();

/**
 * di 测试改道（对象装配方案「测试」节）：DefaultAgentRunner 的依赖全部改为类内取值属性经
 * CoreInternal 取——假件登记进登记表（register 进条目，读取时条目优先于行缓存），
 * runner 只直构四个每 run 数据（session / registry / toolCtx）。与原 runnerDeps 逐键对应：
 * modelRequests / eventBus / skills / preferences 是测试可替换的假件，sessionKkv 默认登记内存
 * 假件（原 runnerDeps 同款），savedModels 经 repos 行按类取——登记只拦 SavedModelRepository 的
 * noop 假件、其余转投真 repos；promptTokenUsage / lastPromptUsage / messageCheckpoint
 * 走登记表真件（与原缺省填充一致）。workplace 不在登记表（runner 按 run 现造
 * WorkplaceManager，本文件顶的 mock.module 已把该类换成「构造即返回 currentWorkplace」），
 * 传 workplace 即把用例的假件接到那条缝上。
 */
function registerRunnerDeps(options: {
    session: AgentSession;
    modelRequests: Pick<DefaultModelRequestService, "request">;
    registry: ToolRegistry;
    toolCtx: BuiltinToolContext;
    eventBus?: SimpleEventBus;
    skills?: () => AgentRunnerSkills;
    preferences?: AgentRunnerPreferences;
    workplace?: WorkplaceService;
}): { run: (args: Omit<AgentRunOptions, "session" | "toolNames" | "toolCtx" | "includeCompactionOrchestrator">) => Promise<Result<AgentRunResult, AppError>> } {
    const core = freshCore(getNovelMasterTestContext().conn);
    core.register("modelRequests", options.modelRequests as DefaultModelRequestService);
    if (options.eventBus != null) core.register("eventBus", options.eventBus);
    if (options.skills != null) core.register("skills", options.skills() as unknown as SkillService);
    if (options.preferences != null) core.register("preferences", options.preferences as unknown as PersistentPreferences);
    if (options.workplace != null) currentWorkplace = options.workplace;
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

function mockVfs(): VfsService {
    const files = new Map<string, string>();
    return {
        async read(path: string) {
            return { path, content: files.get(path) ?? "", version: 1, mtimeMs: 0 };
        },
        async write(path: string, content: string) {
            files.set(path, content);
            return { version: 1 };
        },
        async replace() {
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
    } as unknown as VfsService;
}

function mockToolCtx(vfs: VfsService): BuiltinToolContext {
    return {
        vfs,
        projectId: PROJECT_ID,
        sessionId: SESSION_ID,
    };
}

/**
 * 回合快照（macro turn snapshot）：
 * dynamic 宏与 customAttach 的展开值（$time / $filetree）在 run 开始时取一次，
 * 回合内所有 step 复用同一份文本，保证每步请求是前一步的纯追加（提升前缀缓存命中）。
 */
describe("AgentRunner macro turn snapshot", () => {
    it("T-SNAP2: renderFileTree 只调一次且 dynamic 块仅 step0 注入（展开值取自回合快照）", async () => {
        const session = new InMemoryAgentSession(SESSION_ID);
        await session.append("user", TextBlocks.of("go"));

        const definition: AgentDefinition = {
            name: "snap-agent",
            prompts: {
                dynamicEnabled: true,
                persist: [],
                dynamic: [
                    {
                        name: "ctx",
                        type: "text",
                        role: "user",
                        content: "时间 {{$time}}\n树 {{$filetree}}",
                    },
                ],
            },
        };

        // 每次调用返回不同内容：若某 step 走了实时渲染，跨 step 文本必然不一致。
        let renderCount = 0;
        const renderFileTree = mock.fn(async () => Result.ok(`/tree-call-${++renderCount}`));
        const workplace: WorkplaceService = {
            scope: { kind: "session", projectId: PROJECT_ID, sessionId: SESSION_ID },
            renderFileTree,
            renderDisplay: async () => "",
            buildListRows: async () => [],
            materializePersistBlock: async () => ({ workplaceDisplay: "" }),
            evaluateRuleView: async () => ({
                rows: [],
                displayByPath: new Map(),
            }),
        } as unknown as WorkplaceService;

        const histories: ModelRequestOptions[] = [];
        const model: Pick<DefaultModelRequestService, "request"> = {
            request: mock.fn(async (_modelId, _content, options) => {
                histories.push(options);
                if (histories.length < 2) {
                    return Result.ok({
                        assistantText: "",
                        blocks: [
                            {
                                type: "tool_use",
                                id: "tu1",
                                name: "write",
                                input: { path: "/out.txt", content: "x" },
                            },
                        ],
                        raw: {},
                    }) satisfies LlmChatResult;
                }
                return Result.ok({
                    assistantText: "ok",
                    blocks: [{ type: "text", text: "ok" }],
                    raw: {},
                }) satisfies LlmChatResult;
            }),
        };

        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const runner = registerRunnerDeps({
            eventBus: new SimpleEventBus(),
            session,
            modelRequests: model,
            registry,
            toolCtx: mockToolCtx(mockVfs()),
            workplace,
        });

        unwrap(await runner.run({
            maxSteps: 3,
            definition,
            sessionId: SESSION_ID,
            projectId: PROJECT_ID,
            savedModelId: RUN_MODEL_ID,
            workspaceModelId: RUN_MODEL_ID,
        }));

        assert.equal(histories.length, 2);
        // 快照只取一次：customAttach/dynamic/token 计数各链路共享，不重复渲染。
        assert.equal(renderFileTree.mock.callCount(), 1);

        const dynamicBodies: string[] = [];
        // dynamic 一律 once 语义：仅 step 0 出现，step≥1 跳过。
        for (const [index, opts] of histories.entries()) {
            const hit = (opts.history ?? []).find((m) => m.id === "prompt:ctx");
            if (index === 0) {
                assert.notEqual(hit, undefined, "step0 应注入 dynamic 合成消息");
                dynamicBodies.push(MessageBodyText.fromBlocks(hit!.content.blocks));
            } else {
                assert.equal(hit, undefined, "step≥1 不应重复注入 dynamic 块");
            }
        }
        // $time 与 $filetree 均来自回合快照（单次渲染）。
        assert.match(dynamicBodies[0]!, /\/tree-call-1/);
    });

    it("T-SNAP3: 文本不含 $filetree 时不预取（renderFileTree 零调用）", async () => {
        const session = new InMemoryAgentSession(SESSION_ID);
        await session.append("user", TextBlocks.of("go"));

        const definition: AgentDefinition = {
            name: "snap-agent",
            prompts: {
                customAttach: "常驻提示 {{$time}}",
                dynamicEnabled: true,
                persist: [],
                dynamic: [
                    {
                        name: "ctx",
                        type: "text",
                        role: "user",
                        content: "今天 {{$week_cn}}",
                    },
                ],
            },
        };

        const renderFileTree = mock.fn(async () => Result.ok("/tree"));
        const workplace: WorkplaceService = {
            scope: { kind: "session", projectId: PROJECT_ID, sessionId: SESSION_ID },
            renderFileTree,
            renderDisplay: async () => "",
            buildListRows: async () => [],
            materializePersistBlock: async () => ({ workplaceDisplay: "" }),
            evaluateRuleView: async () => ({
                rows: [],
                displayByPath: new Map(),
            }),
        } as unknown as WorkplaceService;

        const captured: { options?: ModelRequestOptions } = {};
        const model: Pick<DefaultModelRequestService, "request"> = {
            request: mock.fn(async (_modelId, _content, options) => {
                captured.options = options;
                return Result.ok({
                    assistantText: "ok",
                    blocks: [{ type: "text", text: "ok" }],
                    raw: {},
                }) satisfies LlmChatResult;
            }),
        };

        const runner = registerRunnerDeps({
            eventBus: new SimpleEventBus(),
            session,
            modelRequests: model,
            registry: mountToolRegistry(),
            toolCtx: mockToolCtx(mockVfs()),
            workplace,
        });

        unwrap(await runner.run({
            maxSteps: 1,
            definition,
            sessionId: SESSION_ID,
            projectId: PROJECT_ID,
            savedModelId: RUN_MODEL_ID,
            workspaceModelId: RUN_MODEL_ID,
        }));

        // 不使用 $filetree 的 agent 不应白付一次全量 metadata 渲染。
        assert.equal(renderFileTree.mock.callCount(), 0);
        // customAttach 宏仍正常展开（extra-info 注入在最新 user 消息上）。
        const userInput = (captured.options?.history ?? []).find(
            (m) => m.role === "user" && m.id !== "prompt:ctx",
        );
        assert.notEqual(userInput, undefined);
        assert.match(MessageBodyText.fromBlocks(userInput!.content.blocks), /<extra-info>/);
    });
});
