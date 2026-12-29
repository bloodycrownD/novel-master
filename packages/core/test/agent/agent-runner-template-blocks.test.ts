import {  getNovelMasterTestContext, novelMasterTestFixture  } from "../helpers/novel-master-fixture.js";
import type { AgentRunResult } from "../../src/api/model/agent/agent-run-result.js";
import type { AppError } from "../../src/api/common/errors/app-error.js";
import {  freshCore, getInternalRow, registerInternalRow  } from "../helpers/fresh-core.js";
import type { LlmProtocolManager } from "../../src/internal/domain/manager/model/llm-protocol.manager.js";
import type { LlmChatRequest } from "../../src/internal/domain/model/llm/llm-chat-request.js";
import type { InFlightRequest } from "../../src/api/common/cancel/in-flight-request.js";
import {  LlmProvider  } from "../../src/api/model/provider/provider.js";
import type { ProviderManager } from "../../src/internal/domain/manager/provider/provider.manager.js";
import type { PersistentPreferences } from "../../src/internal/domain/repository/persistent-preferences/port/persistent-preferences.port.js";
import assert from "node:assert/strict";
import {  Result  } from "../../src/api/common/errors/result.js";
import {  unwrap  } from "../helpers/result-unwrap.js";
import {  describe, it, mock  } from "node:test";
import { type AgentDefinition } from "@novel-master/core/model/agent";
import {  DefaultAgentRunner  } from "../../src/internal/domain/manager/agent/agent-runner.manager.js";
import type { AgentRunnerPreferences, AgentRunnerSkills } from "../helpers/agent-runner-narrow-types.js";
import type { AgentSession } from "../../src/internal/domain/manager/agent/chat-agent-session.manager.js";
import type { AgentRunOptions } from "../../src/internal/domain/manager/agent/agent-runner.manager.js";
import type { ToolRegistry } from "../../src/internal/domain/manager/tool/core/tool-registry.manager.js";
import {  type BuiltinToolContext  } from "@/internal/domain/model/tool/tool-context.js";
import {  InMemoryAgentSession  } from "../../src/internal/domain/component/agent/agent-in-memory-session.js";
import { TextBlocks, NovelMasterChatMessage } from '@novel-master/core/model/message';
import { MessageBodyText } from "../../src/internal/domain/component/message/message-body-text-formatter.js";
/** 模型请求假件：现行 runner 经 llmProtocolManager 行发请求（modelRequestService 行已随
 * model-request 中间层退役，4c8e7b275）；假件收 LlmChatRequest、回在途请求契约。 */
type ModelRequestStub = { request: (req: LlmChatRequest) => InFlightRequest<LlmChatResult> };

import { modelRequest } from "./model-request-stub.js";
import {  type LlmChatResult  } from "../../src/api/model/llm/index.js";
import { SimpleEventBus } from "@novel-master/core/common";
import { BuiltinTools } from "../../src/internal/domain/manager/tool/core/register-builtin-tools.manager.js";
import { mountToolRegistry } from "../helpers/split-tool-registry.js";
import {  createMemorySessionKkv, fileCacheRepositoryOverSessionKkv  } from "../helpers/prompt-layout-test-helpers.js";
import { type VfsManager } from "@/internal/domain/manager/vfs/vfs.manager.js";
import { VfsRoots } from "../../src/api/model/vfs/vfs-roots.js";
import {  FileCacheCodec  } from "../../src/internal/domain/component/session-kkv/file-cache-codec.js";
import type { SessionKkvPort } from "../../src/api/model/session-kkv/session-kkv.js";

const RUN_MODEL_ID = "anthropic/claude";
const PROJECT_ID = "p1";
const SESSION_ID = "s1";
const SNAPSHOT_BODY = "WORKTREE_SNAPSHOT";

// registerRunnerDeps 经 getNovelMasterTestContext 取共享内存库（freshCore 一代 + repos 真行
// 都要 conn），先注册文件级 before/after 夹具再跑用例。
novelMasterTestFixture();

/**
 * di 测试改道（对象装配方案「测试」节）：DefaultAgentRunner 的依赖全部改为类内取值属性经
 * CoreContainer 取——假件登记进登记表（register 进条目，读取时条目优先于行缓存），
 * runner 只直构四个每 run 数据（session / registry / toolCtx）。与原 runnerDeps 逐键对应：
 * modelRequests / eventBus / skills / preferences 是测试可替换的假件，sessionKkv 默认登记内存
 * 假件（原 runnerDeps 同款），savedModels 经 repos 行按类取——登记只拦 ModelPort 的
 * noop 假件、其余转投真 repos；workplace / messageCheckpoint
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
    sessionKkv?: SessionKkvPort;
}): { run: (args: Omit<AgentRunOptions, "session" | "toolNames" | "toolCtx" | "includeCompactionOrchestrator">) => Promise<Result<AgentRunResult, AppError>> } {
    const core = freshCore(getNovelMasterTestContext().conn);
    // 现行 runner 取件行：模型请求走 llmProtocolManager（旧 modelRequestService 行已退役）。
    core.register("llmProtocolManager", {
        chat: (_kind: unknown, req: LlmChatRequest) => options.modelRequests.request(req),
    } as unknown as LlmProtocolManager);
    if (options.eventBus != null) core.register("eventBus", options.eventBus);
    if (options.skills != null) core.register("skillManager", options.skills());
    if (options.preferences != null) core.register("persistentPreferences", options.preferences as unknown as PersistentPreferences);
    const sessionKkv = options.sessionKkv ?? createMemorySessionKkv();
    registerInternalRow("sessionKkv", sessionKkv);
    // workplace 展示的 file_cache 读改走 FileCacheRepository 行：同后端假件一起登记，
    // 用例种进内存 kkv 的缓存条目才能被装配器读到。
    registerInternalRow("fileCacheRepository", fileCacheRepositoryOverSessionKkv(sessionKkv));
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
        async replace(path: string, oldString: string, newString: string) {
            const content = files.get(path) ?? "";
            files.set(path, content.replace(oldString, newString));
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

const SNAP_PATH = `${VfsRoots.sessionWorkplace(PROJECT_ID, SESSION_ID)}/snap.md`;

async function seedWorkplaceKkv(
    sessionKkv: SessionKkvPort,
    body: string,
): Promise<void> {
    // 规则只存在条目上：评估读真文件树，条目要先落库；file_cache 键按绝对路径建。
    unwrap(await getNovelMasterTestContext().globalVfs().write(SNAP_PATH, body));
    unwrap(await sessionKkv.set(
        SESSION_ID,
        "file_cache",
        FileCacheCodec.fileCacheKey("full", SNAP_PATH),
        FileCacheCodec.serializeFileCachePayload({ body, mtimeMs: 1 }),
    ));
}

describe("AgentRunner template blocks", () => {
    it("T-WT16: history 含 worktree 双消息 + 会话 user", async () => {
        const session = new InMemoryAgentSession(SESSION_ID);
        await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build());

        const definition: AgentDefinition = {
            name: "ctx-agent",
            prompts: {
                persistEnabled: true,
                workplace: "【done】",
                persist: [],
                dynamic: [],
            },
        };

        const sessionKkv = createMemorySessionKkv();
        await seedWorkplaceKkv(sessionKkv, SNAPSHOT_BODY);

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
            session,
            modelRequests: model,
            registry: mountToolRegistry(),
            toolCtx: mockToolCtx(mockVfs()),
            sessionKkv,
        });

        unwrap(await runner.run({
            maxSteps: 1,
            definition,
            sessionId: SESSION_ID,
            projectId: PROJECT_ID,
            savedModelId: RUN_MODEL_ID,
            workspaceModelId: RUN_MODEL_ID,
        }));

        const history = captured.options?.history ?? [];
        assert.equal(history.length, 3);
        assert.equal(history[0]!.id, "prompt:workplace");
        assert.match(MessageBodyText.fromBlocks(history[0]!.content), new RegExp(SNAPSHOT_BODY));
        assert.equal(history[1]!.id, "prompt:workplace:done");
        assert.equal(MessageBodyText.fromBlocks(history[1]!.content), "【done】");
        assert.equal(history[2]!.role, "user");
    });

    it("T-WT16 R3: 多步 history 均含 worktree 双消息", async () => {
        const session = new InMemoryAgentSession(SESSION_ID);
        await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build());

        const definition: AgentDefinition = {
            name: "ctx-agent",
            prompts: {
                persistEnabled: true,
                workplace: "【done】",
                persist: [],
                dynamic: [],
            },
        };

        const sessionKkv = createMemorySessionKkv();
        await seedWorkplaceKkv(sessionKkv, SNAPSHOT_BODY);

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
        const vfs = mockVfs();
        const runner = registerRunnerDeps({
            session,
            modelRequests: model,
            registry,
            toolCtx: mockToolCtx(vfs),
            sessionKkv,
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
        for (const opts of histories) {
            const history = opts.history ?? [];
            assert.equal(
                history.some((m) => m.id === "prompt:workplace"),
                true,
            );
            assert.equal(
                history.some((m) => m.id === "prompt:workplace:done"),
                true,
            );
            const ctxMsg = history.find((m) => m.id === "prompt:workplace");
            const doneMsg = history.find(
                (m) => m.id === "prompt:workplace:done",
            );
            assert.match(
                ctxMsg != null ? MessageBodyText.fromBlocks(ctxMsg.content) : "",
                new RegExp(SNAPSHOT_BODY),
            );
            assert.equal(
                doneMsg != null ? MessageBodyText.fromBlocks(doneMsg.content) : "",
                "【done】",
            );
        }
    });
});
