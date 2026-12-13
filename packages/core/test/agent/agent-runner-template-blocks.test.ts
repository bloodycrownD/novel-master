import {  getNovelMasterTestContext, novelMasterTestFixture  } from "../helpers/novel-master-fixture.js";
import type { AgentRunResult } from "../../src/api/model/agent/agent-run-result.js";
import type { AppError } from "../../src/api/common/errors/app-error.js";
import type { SkillService } from "../../src/api/service/skills/port/skill.port.js";
import {  freshCore, getInternalRow, registerInternalRow  } from "../helpers/fresh-core.js";
import {  SqliteSavedModelRepository  } from "../../src/internal/domain/repo/provider/impl/sqlite-saved-model.repository.js";
import type { PersistentPreferences } from "../../src/api/service/persistent-preferences/port/persistent-preferences.port.js";
import assert from "node:assert/strict";
import {  Result  } from "../../src/api/common/errors/either.js";
import {  unwrap  } from "../helpers/result-unwrap.js";
import {  describe, it, mock  } from "node:test";
import { type AgentDefinition } from "@novel-master/core/model/agent";
import {  DefaultAgentRunner, type AgentRunnerPreferences, type AgentRunnerSkills, type AgentSession  } from "../../src/internal/domain/manager/agent/agent-runner.manager.js";
import type { AgentRunOptions } from "../../src/internal/domain/manager/agent/agent-runner.manager.js";
import type { ToolRegistry } from "../../src/internal/domain/manager/tool/tool-registry.manager.js";
import {  type BuiltinToolContext  } from "../../src/internal/domain/manager/tool/builtin-tool-context.manager.js";
import {  InMemoryAgentSession  } from "../../src/internal/domain/component/agent/in-memory-agent-session.js";
import { TextBlocks } from "@novel-master/core/model/chat";
import { MessageBodyText } from "../../src/internal/domain/component/chat/message-body-text.js";
import type { DefaultModelRequestService } from "../../src/internal/domain/manager/provider/model-request.manager.js";
import type { ModelRequestOptions } from "../../src/internal/domain/manager/provider/model-request.manager.js";
import {  type LlmChatResult  } from "../../src/api/model/llm/index.js";
import { SimpleEventBus } from "@novel-master/core/common";
import { BuiltinTools } from "../../src/internal/domain/manager/tool/register-builtin-tools.manager.js";
import { mountToolRegistry } from "../helpers/split-tool-registry.js";
import {  createMemorySessionKkv  } from "../helpers/prompt-layout-test-helpers.js";
import { type VfsService } from "@novel-master/core/service/vfs";
import {  RULE_SNAPSHOT_CANON_KEY, SESSION_KKV_DOMAIN_FILE_CACHE, SESSION_KKV_DOMAIN_RULE_SNAPSHOT  } from "../../src/api/model/session-kkv/session-kkv-domains.js";
import {  RuleSnapshotCodec  } from "../../src/internal/domain/component/rule-snapshot-codec/rule-snapshot-codec.js";
import type { SessionKkvService } from "../../src/internal/domain/repo/session-kkv/port/session-kkv.port.js";

const RUN_MODEL_ID = "anthropic/claude";
const PROJECT_ID = "p1";
const SESSION_ID = "s1";
const SNAPSHOT_BODY = "WORKTREE_SNAPSHOT";

// registerRunnerDeps 经 getNovelMasterTestContext 取共享内存库（freshCore 一代 + repos 真行
// 都要 conn），先注册文件级 before/after 夹具再跑用例。
novelMasterTestFixture();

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
    sessionKkv?: SessionKkvService;
}): { run: (args: Omit<AgentRunOptions, "session" | "toolNames" | "toolCtx" | "includeCompactionOrchestrator">) => Promise<Result<AgentRunResult, AppError>> } {
    const core = freshCore(getNovelMasterTestContext().conn);
    core.register("modelRequests", options.modelRequests as DefaultModelRequestService);
    if (options.eventBus != null) core.register("eventBus", options.eventBus);
    if (options.skills != null) core.register("skills", options.skills() as unknown as SkillService);
    if (options.preferences != null) core.register("preferences", options.preferences as unknown as PersistentPreferences);
    registerInternalRow("sessionKkv", options.sessionKkv ?? createMemorySessionKkv());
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
    } as unknown as VfsService;
}

function mockToolCtx(vfs: VfsService): BuiltinToolContext {
    return {
        vfs,
        projectId: PROJECT_ID,
        sessionId: SESSION_ID,
    };
}

import {  noopSavedModelRepository  } from "../helpers/noop-saved-model-repo.js";

async function seedWorkplaceKkv(
    sessionKkv: SessionKkvService,
    body: string,
): Promise<void> {
    await sessionKkv.set(
        SESSION_ID,
        SESSION_KKV_DOMAIN_RULE_SNAPSHOT,
        RULE_SNAPSHOT_CANON_KEY,
        RuleSnapshotCodec.serialize([{ path: "/snap.md", status: "full" }]),
    );
    await sessionKkv.set(
        SESSION_ID,
        SESSION_KKV_DOMAIN_FILE_CACHE,
        RuleSnapshotCodec.fileCacheKey("full", "/snap.md"),
        RuleSnapshotCodec.serializeFileCachePayload({ body, mtimeMs: 1 }),
    );
}

describe("AgentRunner template blocks", () => {
    it("T-WT16: history 含 worktree 双消息 + 会话 user", async () => {
        const session = new InMemoryAgentSession(SESSION_ID);
        await session.append("user", TextBlocks.of("go"));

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
        assert.match(MessageBodyText.fromBlocks(history[0]!.content.blocks), new RegExp(SNAPSHOT_BODY));
        assert.equal(history[1]!.id, "prompt:workplace:done");
        assert.equal(MessageBodyText.fromBlocks(history[1]!.content.blocks), "【done】");
        assert.equal(history[2]!.role, "user");
    });

    it("T-WT16 R3: 多步 history 均含 worktree 双消息", async () => {
        const session = new InMemoryAgentSession(SESSION_ID);
        await session.append("user", TextBlocks.of("go"));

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
                ctxMsg != null ? MessageBodyText.fromBlocks(ctxMsg.content.blocks) : "",
                new RegExp(SNAPSHOT_BODY),
            );
            assert.equal(
                doneMsg != null ? MessageBodyText.fromBlocks(doneMsg.content.blocks) : "",
                "【done】",
            );
        }
    });
});
