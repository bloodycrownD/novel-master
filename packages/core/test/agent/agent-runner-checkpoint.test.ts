/**
 * AgentRunner message checkpoint 同步 capture 行为。
 */

import {  getNovelMasterTestContext, novelMasterTestFixture  } from "../helpers/novel-master-fixture.js";
import type { BuiltinToolContext } from "../../src/internal/domain/manager/tool/core/builtin-tool-context.manager.js";
import { SimpleEventBus } from "@novel-master/core/common";
import {  freshCore, getInternalRow, registerInternalRow  } from "../helpers/fresh-core.js";
import type { LlmProtocolManager } from "../../src/internal/domain/manager/model/llm-protocol.manager.js";
import type { LlmChatRequest } from "../../src/internal/domain/model/llm/llm-chat-request.js";
import type { InFlightRequest } from "../../src/api/common/cancel/in-flight-request.js";
import type { LlmChatResult } from "../../src/api/model/llm/index.js";
import {  LlmProvider  } from "../../src/api/model/provider/provider.js";
import type { ProviderManager } from "../../src/internal/domain/manager/provider/provider.manager.js";
import type { CoreSet } from "../../src/api/registry/core-set.port.js";
import type { PersistentPreferences } from "../../src/api/service/persistent-preferences/port/persistent-preferences.port.js";
import assert from "node:assert/strict";
import {  describe, it, mock  } from "node:test";
import {  unwrap  } from "../helpers/result-unwrap.js";
import {  Result  } from "../../src/api/common/errors/result.js";
import { type AgentDefinition } from "@novel-master/core/model/agent";
import {  DefaultAgentRunner, type AgentRunnerPreferences, type AgentRunnerSkills  } from "../../src/internal/domain/manager/agent/agent-runner.manager.js";
import type { AgentSession } from "../../src/internal/domain/manager/agent/chat-agent-session.manager.js";
import type { AgentRunOptions } from "../../src/internal/domain/manager/agent/agent-runner.manager.js";
import type { ToolRegistry } from "../../src/internal/domain/manager/tool/core/tool-registry.manager.js";
import type { AgentRunResult } from "../../src/api/model/agent/agent-run-result.js";
import {  AppError  } from "../../src/api/common/errors/app-error.js";
import {  InMemoryAgentSession  } from "../../src/internal/domain/component/agent/agent-in-memory-session.js";
import { TextBlocks, NovelMasterChatMessage } from '@novel-master/core/model/message';
import { BuiltinTools } from "../../src/internal/domain/manager/tool/core/register-builtin-tools.manager.js";
import { mountToolRegistry } from "../helpers/split-tool-registry.js";
/** 模型请求假件：现行 runner 经 llmProtocolManager 行发请求（modelRequestService 行已随
 * model-request 中间层退役，4c8e7b275）；假件收 LlmChatRequest、回在途请求契约。 */
type ModelRequestStub = { request: (req: LlmChatRequest) => InFlightRequest<LlmChatResult> };

import { modelRequest } from "./model-request-stub.js";
import {  createMemorySessionKkv  } from "../helpers/prompt-layout-test-helpers.js";
import type { VfsManager } from "@/internal/domain/manager/vfs/vfs.manager.js";
import type { MessageCheckpointManager } from "../../src/internal/domain/manager/message/message-checkpoint.manager.js";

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
    modelRequests: ModelRequestStub;
    registry: ToolRegistry;
    toolCtx: BuiltinToolContext;
    eventBus?: SimpleEventBus;
    skills?: () => AgentRunnerSkills;
    preferences?: AgentRunnerPreferences;
    messageCheckpoint?: Pick<MessageCheckpointManager, "capture" | "release">;
}): { run: (args: Omit<AgentRunOptions, "session" | "toolNames" | "toolCtx" | "includeCompactionOrchestrator">) => Promise<Result<AgentRunResult, AppError>> } {
    const core = freshCore(getNovelMasterTestContext().conn);
    // 现行 runner 取件行：模型请求走 llmProtocolManager（旧 modelRequestService 行已退役）。
    core.register("llmProtocolManager", {
        chat: (_kind: unknown, req: LlmChatRequest) => options.modelRequests.request(req),
    } as unknown as LlmProtocolManager);
    if (options.eventBus != null) core.register("eventBus", options.eventBus);
    if (options.skills != null) core.register("skillManager", options.skills());
    if (options.preferences != null) core.register("persistentPreferences", options.preferences as unknown as PersistentPreferences);
    if (options.messageCheckpoint != null) core.register("messageCheckpointManager", options.messageCheckpoint as unknown as CoreSet["messageCheckpointManager"]);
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

import {  noopModelRepository  } from "../helpers/noop-model-repo.js";

function mockVfs(): VfsManager {
    const files = new Map<string, string>();
    // 错误通道迁移四期：VfsManager 走 Result 通道。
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
    } as unknown as VfsManager;
}

function mutatingToolRoundModel(): ModelRequestStub {
    return {
        request: mock.fn(() =>
            modelRequest(() => Result.ok({
                blocks: [
                    {
                        type: "tool_use",
                        id: "w1",
                        name: "write",
                        input: { path: "/out.txt", content: "x" },
                    },
                ],
                raw: {},
            })),
        ),
    };
}

describe("AgentRunner message checkpoint", () => {
    it("capture 失败时抛错且不 append tool_results", async () => {
        const session = new InMemoryAgentSession();
        await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build());

        const captureError = new AppError("TOOL_FAILED", { toolName: "write", detail: "capture failed" });
        const messageCheckpoint: Pick<MessageCheckpointManager, "capture" | "release"> = {
            capture: mock.fn(async () => Result.err(captureError)),
            release: mock.fn(async () => Result.ok(undefined)),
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

        const result = await runner.run({
            maxSteps: 2,
            definition: minimalDefinition(),
            sessionId: MOCK_SESSION_ID,
            projectId: MOCK_PROJECT_ID,
            savedModelId: RUN_MODEL_ID,
            workspaceModelId: RUN_MODEL_ID,
        });
        assert.ok(!result.ok && result.error === captureError, "capture 失败沿 Result.err 交还原错");

        const msgs = await session.list();
        assert.equal(msgs.length, 2);
        assert.equal(msgs[1]!.role, "assistant");
        const hasToolResult = msgs.some((m) =>
            m.content.some((b) => b.type === "tool_result"),
        );
        assert.equal(hasToolResult, false);
    });

    it("capture 成功时正常 append tool_results", async () => {
        const session = new InMemoryAgentSession();
        await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build());

        const capture = mock.fn(async () => Result.ok(undefined));
        const messageCheckpoint: Pick<MessageCheckpointManager, "capture" | "release"> = {
            capture,
            release: mock.fn(async () => Result.ok(undefined)),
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
            .flatMap((m) => m.content)
            .find((b) => b.type === "tool_result");
        assert.ok(toolResult);
        assert.equal(capture.mock.callCount(), 1);
    });
});
