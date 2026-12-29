import assert from "node:assert/strict";
import type { AgentRunResult } from "../../src/api/model/agent/agent-run-result.js";
import type { AppError } from "../../src/api/common/errors/app-error.js";
import {  unwrap  } from "../helpers/result-unwrap.js";
import {  describe, it, mock  } from "node:test";
import {  Result  } from "../../src/api/common/errors/result.js";
import type { PersistentPreferences } from "../../src/internal/domain/repository/persistent-preferences/port/persistent-preferences.port.js";
import { type AgentDefinition } from "@novel-master/core/model/agent";
import type {  AgentRunnerPreferences, AgentRunnerSkills  } from "../../src/internal/domain/manager/agent/agent-runner.manager.js";
import type { AgentRunnerPreferences, AgentRunnerSkills } from "../helpers/agent-runner-narrow-types.js";
import type { AgentSession } from "../../src/internal/domain/manager/agent/chat-agent-session.manager.js";
import type { AgentRunOptions } from "../../src/internal/domain/manager/agent/agent-runner.manager.js";
import type { WorkplaceManager } from "../../src/internal/domain/manager/workplace/workplace.manager.js";
import type { ToolRegistry } from "../../src/internal/domain/manager/tool/core/tool-registry.manager.js";
import {  type BuiltinToolContext  } from "@/internal/domain/model/tool/tool-context.js";
import type { LlmProtocolManager } from "../../src/internal/domain/manager/model/llm-protocol.manager.js";
import type { LlmChatRequest } from "../../src/internal/domain/model/llm/llm-chat-request.js";
import type { InFlightRequest } from "../../src/api/common/cancel/in-flight-request.js";
import {  LlmProvider  } from "../../src/api/model/provider/provider.js";
import type { ProviderManager } from "../../src/internal/domain/manager/provider/provider.manager.js";
/** 模型请求假件：现行 runner 经 llmProtocolManager 行发请求（modelRequestService 行已随
 * model-request 中间层退役，4c8e7b275）；假件收 LlmChatRequest、回在途请求契约。 */
type ModelRequestStub = { request: (req: LlmChatRequest) => InFlightRequest<LlmChatResult> };

import { modelRequest } from "./model-request-stub.js";
import {  type LlmChatResult  } from "../../src/api/model/llm/index.js";
import type { VfsManager } from "../../src/internal/domain/manager/vfs/vfs.manager.js";

// runner 已不再现造 WorkplaceManager：装配改造后经内部行 workplaceManager 取件
//（零参行，agent-runner.manager.ts 的 wt 取件处），观测缝随之从 mock.module 换类
// 改为登记行换装——registerRunnerDeps 里把用例假件登记进 workplaceManager 行，
// renderFileTree 的调用计数原样可断言。

// fixture（→ novel-master → @novel-master/core）与 fresh-core（→ core-rows → 各服务行）
// 的静态 import 会在 mock 注册前把真模块装进缓存——一律挪到 mock.module 之后动态加载。
const { getNovelMasterTestContext, novelMasterTestFixture } = await import("../helpers/novel-master-fixture.js");
const { freshCore, getInternalRow, registerInternalRow } = await import("../helpers/fresh-core.js");
const { noopModelRepository } = await import("../helpers/noop-model-repo.js");
const { DefaultAgentRunner } = await import("../../src/internal/domain/manager/agent/agent-runner.manager.js");
const { InMemoryAgentSession } = await import("../../src/internal/domain/component/agent/agent-in-memory-session.js");
const { TextBlocks } = await import("@novel-master/core/model/message");
const { MessageBodyText } = await import("../../src/internal/domain/component/message/message-body-text-formatter.js");
const { SimpleEventBus } = await import("@novel-master/core/common");
const { BuiltinTools } = await import("../../src/internal/domain/manager/tool/core/register-builtin-tools.manager.js");
import { mountToolRegistry } from "../helpers/split-tool-registry.js";
import { NovelMasterChatMessage } from '@novel-master/core/model/message';
const { createMemorySessionKkv } = await import("../helpers/prompt-layout-test-helpers.js");

const RUN_MODEL_ID = "anthropic/claude";
const PROJECT_ID = "p1";
const SESSION_ID = "s1";

// 本文件经 getNovelMasterTestContext 取共享内存库（repos 真行 / savedModels 假件都要 conn），
// 先注册文件级 before/after 夹具再跑用例。
novelMasterTestFixture();

/**
 * di 测试改道（对象装配方案「测试」节）：DefaultAgentRunner 的依赖全部改为类内取值属性经
 * CoreContainer 取——假件登记进登记表（register 进条目，读取时条目优先于行缓存），
 * runner 只直构四个每 run 数据（session / registry / toolCtx）。与原 runnerDeps 逐键对应：
 * modelRequests / eventBus / skills / preferences 是测试可替换的假件，sessionKkv 默认登记内存
 * 假件（原 runnerDeps 同款），savedModels 经 repos 行按类取——登记只拦 ModelPort 的
 * noop 假件、其余转投真 repos；messageCheckpoint
 * 走登记表真件（与原缺省填充一致）。workplace 经内部行 workplaceManager 换装
 *（装配改造后 runner 经 CoreContainer.get("workplaceManager") 取件、不再按 run 现造），
 * 传 workplace 即把用例假件登记进该行。
 */
function registerRunnerDeps(options: {
    session: AgentSession;
    modelRequests: ModelRequestStub;
    registry: ToolRegistry;
    toolCtx: BuiltinToolContext;
    eventBus?: InstanceType<typeof SimpleEventBus>;
    skills?: () => AgentRunnerSkills;
    preferences?: AgentRunnerPreferences;
    workplace?: WorkplaceManager;
}): { run: (args: Omit<AgentRunOptions, "session" | "toolNames" | "toolCtx" | "includeCompactionOrchestrator">) => Promise<Result<AgentRunResult, AppError>> } {
    const core = freshCore(getNovelMasterTestContext().conn);
    // 现行 runner 取件行：模型请求走 llmProtocolManager（旧 modelRequestService 行已退役）。
    core.register("llmProtocolManager", {
        chat: (_kind: unknown, req: LlmChatRequest) => options.modelRequests.request(req),
    } as unknown as LlmProtocolManager);
    if (options.eventBus != null) core.register("eventBus", options.eventBus);
    if (options.skills != null) core.register("skillManager", options.skills());
    if (options.preferences != null) core.register("persistentPreferences", options.preferences as unknown as PersistentPreferences);
    if (options.workplace != null) registerInternalRow("workplaceManager", options.workplace as unknown as WorkplaceManager);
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
    } as unknown as VfsManager;
}

function mockToolCtx(vfs: VfsManager): BuiltinToolContext {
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
        await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build());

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
        const workplace: WorkplaceManager = {
            scope: { kind: "session", projectId: PROJECT_ID, sessionId: SESSION_ID },
            renderFileTree,
            renderDisplay: async () => "",
            buildListRows: async () => [],
            materializePersistBlock: async () => ({ workplaceDisplay: "" }),
            evaluateRuleView: async () => ({
                rows: [],
                displayByPath: new Map(),
            }),
        } as unknown as WorkplaceManager;

        const histories: LlmChatRequest[] = [];
        const model: ModelRequestStub = {
            request: mock.fn((params: LlmChatRequest) => {
                histories.push(params);
                return modelRequest(() => {
                    if (histories.length < 2) {
                        return Result.ok({
                            blocks: [
                                {
                                    type: "tool_use",
                                    id: "tu1",
                                    name: "write",
                                    input: { path: "/out.txt", content: "x" },
                                },
                            ],
                            raw: {},
                        } satisfies LlmChatResult);
                    }
                    return Result.ok({
                        blocks: [{ type: "text", text: "ok" }],
                        raw: {},
                    } satisfies LlmChatResult);
                });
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
                dynamicBodies.push(MessageBodyText.fromBlocks(hit!.content));
            } else {
                assert.equal(hit, undefined, "step≥1 不应重复注入 dynamic 块");
            }
        }
        // $time 与 $filetree 均来自回合快照（单次渲染）。
        assert.match(dynamicBodies[0]!, /\/tree-call-1/);
    });

    it("T-SNAP3: 文本不含 $filetree 时不预取（renderFileTree 零调用）", async () => {
        const session = new InMemoryAgentSession(SESSION_ID);
        await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build());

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
        const workplace: WorkplaceManager = {
            scope: { kind: "session", projectId: PROJECT_ID, sessionId: SESSION_ID },
            renderFileTree,
            renderDisplay: async () => "",
            buildListRows: async () => [],
            materializePersistBlock: async () => ({ workplaceDisplay: "" }),
            evaluateRuleView: async () => ({
                rows: [],
                displayByPath: new Map(),
            }),
        } as unknown as WorkplaceManager;

        const captured: { options?: LlmChatRequest } = {};
        const model: ModelRequestStub = {
            request: mock.fn((params: LlmChatRequest) => {
                captured.options = params;
                return modelRequest(() => Result.ok({
                    blocks: [{ type: "text", text: "ok" }],
                    raw: {},
                } satisfies LlmChatResult));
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
        assert.match(MessageBodyText.fromBlocks(userInput!.content), /<extra-info>/);
    });
});
