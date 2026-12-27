/**
 * Agent run 内 VFS write：不走已退役的 BlockStore.capture；write 可 upsert file_cache。
 */
import {  getNovelMasterTestContext, novelMasterTestFixture  } from "../../helpers/novel-master-fixture.js";
import type { AgentRunResult } from "../../../src/api/model/agent/agent-run-result.js";
import type { AppError } from "../../../src/api/common/errors/app-error.js";
import {  freshCore, registerInternalRow  } from "../../helpers/fresh-core.js";
import {  unwrap  } from "../../helpers/result-unwrap.js";
import { Result } from "../../../src/api/common/errors/result.js";
import assert from "node:assert/strict";
import {  describe, it, mock  } from "node:test";
import { type AgentDefinition } from "@novel-master/core/model/agent";
import {  DefaultAgentRunner,  type AgentRunOptions  } from "../../../src/internal/domain/manager/agent/agent-runner.manager.js";
import type { AgentSession } from "../../../src/internal/domain/manager/agent/chat-agent-session.manager.js";
import type { ToolRegistry } from "../../../src/internal/domain/manager/tool/core/tool-registry.manager.js";
import { modelRequest } from "../../agent/model-request-stub.js";
import type { InFlightRequest } from "../../../src/api/common/cancel/in-flight-request.js";
import { LlmProvider } from "../../../src/api/model/provider/provider.js";
import type { ProviderManager } from "../../../src/internal/domain/manager/provider/provider.manager.js";
import type { LlmProtocolManager } from "../../../src/internal/domain/manager/model/llm-protocol.manager.js";
import type { LlmChatRequest } from "../../../src/internal/domain/model/llm/llm-chat-request.js";
import {  InMemoryAgentSession  } from "../../../src/internal/domain/component/agent/agent-in-memory-session.js";
import { TextBlocks, NovelMasterChatMessage } from '@novel-master/core/model/message';
import { SimpleEventBus } from "@novel-master/core/common";
import { BuiltinTools } from "../../../src/internal/domain/manager/tool/core/register-builtin-tools.manager.js";
import { mountToolRegistry } from "../../helpers/split-tool-registry.js";
import {  type BuiltinToolContext  } from "../../../src/internal/domain/manager/tool/core/builtin-tool-context.manager.js";
import {  type LlmChatResult  } from "../../../src/api/model/llm/index.js";
import type { VfsManager } from "../../../src/internal/domain/manager/vfs/vfs.manager.js";
import {  createMemorySessionKkv, fileCacheRepositoryOverSessionKkv  } from "../../helpers/prompt-layout-test-helpers.js";
import {  noopModelRepository  } from "../../helpers/noop-model-repo.js";

const MOCK_PROJECT_ID = "test-project";
const MOCK_SESSION_ID = "test-session";
const RUN_MODEL_ID = "anthropic/claude";

/** 模型请求假件：现行 runner 经 llmProtocolManager 行发请求；假件收 LlmChatRequest、回在途请求契约。 */
type ModelRequestStub = { request: (req: LlmChatRequest) => InFlightRequest<LlmChatResult> };

/**
 * di 测试改道（对象装配方案「测试」节）：DefaultAgentRunner 的依赖全部改为类内取值属性经
 * CoreContainer 取——假件登记进登记表（register 进条目，读取时条目优先于行缓存），
 * runner 只直构四个每 run 数据（session / registry / toolCtx）。形态与
 * agent-runner-retry.test.ts 的 runnerDeps 同款：
 * - llmProtocolManager 行桩掉请求通道（modelRequestService 中间层已随 4c8e7b275 退役）；
 * - modelRepository 行noop（run 前奏 savedModel fail-fast 检查要可命中）；
 * - providerManager 行桩出 stub-provider + 假密钥（前奏三段解析的最小真值）；
 * - sessionKkv 默认登记内存假件，用例可传同一实例让 file_cache 写与断言同源。
 */
function registerRunnerDeps(options: {
    session: AgentSession;
    modelRequests: ModelRequestStub;
    registry: ToolRegistry;
    toolCtx: BuiltinToolContext;
    eventBus?: SimpleEventBus;
    /** 用例持有的 sessionKkv 桩：登记表桩用同一实例，runner 的 file_cache 写与用例断言同源。 */
    sessionKkv?: ReturnType<typeof createMemorySessionKkv>;
}): { run: (args: Omit<AgentRunOptions, "session" | "toolNames" | "toolCtx" | "includeCompactionOrchestrator">) => Promise<Result<AgentRunResult, AppError>> } {
    const core = freshCore(getNovelMasterTestContext().conn);
    core.register("llmProtocolManager", {
        chat: (_kind: unknown, req: LlmChatRequest) => options.modelRequests.request(req),
    } as unknown as LlmProtocolManager);
    if (options.eventBus != null) core.register("eventBus", options.eventBus);
    const sessionKkv = options.sessionKkv ?? createMemorySessionKkv();
    registerInternalRow("sessionKkv", sessionKkv);
    registerInternalRow("fileCacheRepository", fileCacheRepositoryOverSessionKkv(sessionKkv));
    registerInternalRow("modelRepository", noopModelRepository());
    const stubProvider = new LlmProvider("stub-provider", null, "openai", "https://stub.invalid/v1", "stub", {}, {}, false, 0, 0);
    registerInternalRow("providerManager", {
        queryById: async () => Result.ok(stubProvider),
        queryApiKeyByProvider: async () => Result.ok("stub-api-key"),
    } as unknown as ProviderManager);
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

function mockToolCtx(
    vfs: VfsManager,
    sessionKkv: ReturnType<typeof createMemorySessionKkv>,
): BuiltinToolContext {
    return {
        vfs,
        projectId: MOCK_PROJECT_ID,
        sessionId: MOCK_SESSION_ID,
        fileCache: fileCacheRepositoryOverSessionKkv(sessionKkv),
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

// registerRunnerDeps 经 getNovelMasterTestContext 取 conn——夹具在文件级装一代（同目录先例）。
novelMasterTestFixture();

describe("AgentRunner workplace assemble (retire capture)", () => {
    it("T-WEC9: Agent run 内 VFS write 可 upsert file_cache", async () => {
        const session = new InMemoryAgentSession();
        await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("write file")).build());

        // 规则快照域 rule_snapshot 已随「规则并入条目」退役，run 内不再读它。
        const sessionKkv = createMemorySessionKkv();
        const vfs = mockVfs();

        const model = createMockModel([
            {
                blocks: [
                    {
                        type: "tool_use",
                        id: "w1",
                        name: "write",
                        input: { path: "/out.txt", content: "mutated" },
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
        const runner = registerRunnerDeps({
            session,
            modelRequests: model,
            registry,
            toolCtx: mockToolCtx(vfs, sessionKkv),
            eventBus: new SimpleEventBus(),
            fileCache: fileCacheRepositoryOverSessionKkv(sessionKkv),
        });

        unwrap(await runner.run({
            maxSteps: 3,
            definition: minimalDefinition(),
            sessionId: MOCK_SESSION_ID,
            projectId: MOCK_PROJECT_ID,
            savedModelId: RUN_MODEL_ID,
            workspaceModelId: RUN_MODEL_ID,
        }));

        assert.equal(unwrap(await vfs.read("/out.txt")).content, "mutated");
        const cached = unwrap(
            await sessionKkv.get(MOCK_SESSION_ID, "file_cache", "full:/out.txt"),
        );
        assert.notEqual(cached, null, "write 应 upsert file_cache（full:/out.txt）");
    });
});
