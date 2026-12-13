/**
 * Agent run 内 VFS write：不走已退役的 BlockStore.capture；write 可 upsert file_cache。
 */
import {  getNovelMasterTestContext, novelMasterTestFixture  } from "../../helpers/novel-master-fixture.js";
import type { AgentRunResult } from "../../../src/api/model/agent/agent-run-result.js";
import type { AppError } from "../../../src/api/common/errors/app-error.js";
import type { SkillService } from "../../../src/api/service/skills/port/skill.port.js";
import {  freshCore, getInternalRow, registerInternalRow  } from "../../helpers/fresh-core.js";
import {  SqliteSavedModelRepository  } from "../../../src/internal/domain/repo/provider/impl/sqlite-saved-model.repository.js";
import type { PersistentPreferences } from "../../../src/api/service/persistent-preferences/port/persistent-preferences.port.js";
import {  unwrap  } from "../../helpers/result-unwrap.js";
import {  Result  } from "../../../src/api/common/errors/either.js";
import assert from "node:assert/strict";
import {  describe, it, mock  } from "node:test";
import { type AgentDefinition } from "@novel-master/core/model/agent";
import {  DefaultAgentRunner,  type AgentRunOptions, type AgentRunnerPreferences, type AgentRunnerSkills, type AgentSession  } from "../../../src/internal/domain/manager/agent/agent-runner.manager.js";
import type { ToolRegistry } from "../../../src/internal/domain/manager/tool/tool-registry.manager.js";
import {  DefaultModelRequestService  } from "../../../src/internal/domain/manager/provider/model-request.manager.js";

// 探针：抓真服务 request 的调用栈
const origRequest = DefaultModelRequestService.prototype.request;
DefaultModelRequestService.prototype.request = function (...args: unknown[]) {
    console.error("[probe-real-request-stack]", new Error().stack?.split("\n").slice(1, 5).join("\n---"));
    return origRequest.apply(this, args as []);
};
import {  InMemoryAgentSession  } from "../../../src/internal/domain/component/agent/in-memory-agent-session.js";
import { TextBlocks } from "@novel-master/core/model/chat";
import { SimpleEventBus } from "@novel-master/core/common";
import { BuiltinTools } from "../../../src/internal/domain/manager/tool/register-builtin-tools.manager.js";
import { mountToolRegistry } from "../../helpers/split-tool-registry.js";
import {  type BuiltinToolContext  } from "../../../src/internal/domain/manager/tool/builtin-tool-context.manager.js";
import type { DefaultModelRequestService } from "../../../src/internal/domain/manager/provider/model-request.manager.js";
import {  type LlmChatResult  } from "../../../src/api/model/llm/index.js";
import {  SESSION_KKV_DOMAIN_FILE_CACHE, SESSION_KKV_DOMAIN_RULE_SNAPSHOT  } from "../../../src/api/model/session-kkv/session-kkv-domains.js";
import { type VfsService } from "@novel-master/core/service/vfs";
import {  createMemorySessionKkv  } from "../../helpers/prompt-layout-test-helpers.js";
import {  noopSavedModelRepository  } from "../../helpers/noop-saved-model-repo.js";

const MOCK_PROJECT_ID = "test-project";
const MOCK_SESSION_ID = "test-session";
const RUN_MODEL_ID = "anthropic/claude";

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
    /** 用例持有的 sessionKkv 桩：登记表桩用同一实例，runner 的 file_cache 写与用例断言同源（原 runnerDeps 逐键对应）。 */
    sessionKkv?: ReturnType<typeof createMemorySessionKkv>;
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

function minimalDefinition(): AgentDefinition {
    return {
        name: "test",
        prompts: { persist: [], dynamic: [] },
    };
}

function mockVfs(): VfsService {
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
    } as unknown as VfsService;
}

function mockToolCtx(
    vfs: VfsService,
    sessionKkv: ReturnType<typeof createMemorySessionKkv>,
): BuiltinToolContext {
    return {
        vfs,
        projectId: MOCK_PROJECT_ID,
        sessionId: MOCK_SESSION_ID,
        sessionKkv,
    };
}

function createMockModel(
    responses: LlmChatResult[],
): Pick<DefaultModelRequestService, "request"> & { callCount: () => number } {
    let calls = 0;
    return {
        callCount: () => calls,
        request: mock.fn(async () => {
            const r = responses[calls];
            calls += 1;
            if (r == null) {
                throw new Error("Unexpected extra model request");
            }
            return Result.ok(r);
        }),
    };
}

// registerRunnerDeps 经 getNovelMasterTestContext 取 conn——夹具在文件级装一代（同目录先例）。
novelMasterTestFixture();

describe("AgentRunner workplace assemble (retire capture)", () => {
    it("T-WEC9: Agent run 内 VFS write 不调 materialize；可 upsert file_cache", async () => {
        const session = new InMemoryAgentSession();
        await session.append("user", TextBlocks.of("write file"));

        const sessionKkv = createMemorySessionKkv();
        await sessionKkv.set(
            MOCK_SESSION_ID,
            SESSION_KKV_DOMAIN_RULE_SNAPSHOT,
            "canon",
            "[]",
        );

        const vfs = mockVfs();
        const materializePersistBlock = mock.fn(async () => ({
            workplaceDisplay: "would-change-if-recaptured",
        }));

        const model = createMockModel([
            {
                assistantText: "",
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
                assistantText: "done",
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
            sessionKkv,
        });

        unwrap(await runner.run({
            maxSteps: 3,
            definition: minimalDefinition(),
            sessionId: MOCK_SESSION_ID,
            projectId: MOCK_PROJECT_ID,
            savedModelId: RUN_MODEL_ID,
            workspaceModelId: RUN_MODEL_ID,
        }));

        assert.equal(materializePersistBlock.mock.callCount(), 0);
        assert.equal(unwrap(await vfs.read("/out.txt")).content, "mutated");
        const cacheKeys = await sessionKkv.listKeys(
            MOCK_SESSION_ID,
            SESSION_KKV_DOMAIN_FILE_CACHE,
        );
        assert.ok(
            cacheKeys.some((k) => k.includes("/out.txt")),
            `write 应 upsert file_cache，实际 keys=${JSON.stringify(cacheKeys)}`,
        );
    });
});
