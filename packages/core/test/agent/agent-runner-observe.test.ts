/**
 * T-RN2/T-RN3/T-RN5 的 runner 侧观测接线：每个成功的 API 返回恰好一次
 * TokenEstimatorStateManager.observe（入参是已保存模型 + 实际发出的逻辑
 * 请求视图 + 归一输入 token）；usage 缺失不观测；overlay run（
 * persistMessages=false）同样贡献样本。旧的锚点步用量记录 / 终值写入 /
 * LastPromptUsage 回锚已随两阶段读数机制删除。
 *
 * @module test/agent/agent-runner-observe
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { AgentDefinition, AgentRunResult } from "@novel-master/core/model/agent";
import { TextBlocks, NovelMasterChatMessage } from "@novel-master/core/model/message";
import type { Model } from "@novel-master/core/model/provider";
import type { AppError } from "../../src/api/common/errors/app-error.js";
import { Completed } from "../../src/api/common/errors/outcome.js";
import type { CoreSet } from "../../src/api/registry/core-set.port.js";
import type { LlmChatResult } from "../../src/api/model/llm/index.js";
import { LlmProvider } from "../../src/api/model/provider/provider.js";
import { InMemoryAgentSession } from "../../src/internal/domain/component/agent/agent-in-memory-session.js";
import { DefaultAgentRunner } from "../../src/internal/domain/manager/agent/agent-runner.manager.js";
import type { AgentRunOptions } from "../../src/internal/domain/manager/agent/agent-runner.manager.js";
import type { ProviderManager } from "../../src/internal/domain/manager/provider/provider.manager.js";
import type { LlmProtocolManager } from "../../src/internal/domain/manager/model/llm-protocol.manager.js";
import type { BuiltinToolContext } from "@/internal/domain/model/tool/tool-context.js";
import type { ToolRegistry } from "../../src/internal/domain/manager/tool/core/tool-registry.manager.js";
import type { LlmChatRequest } from "../../src/internal/domain/model/llm/llm-chat-request.js";
import { TOKEN_ESTIMATE_START_RATES } from "../../src/api/common/token-estimate/token-feature-buckets.js";
import { SqliteModelRepository } from "../../src/internal/domain/repository/model/impl/sqlite-model.repository.js";
import { TdbcTemplate } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import { BUILTIN_PROVIDER_UUID_OPENAI } from "../../src/internal/domain/model/provider/builtin-providers.js";
import { mountToolRegistry } from "../helpers/split-tool-registry.js";
import { freshCore, registerInternalRow } from "../helpers/fresh-core.js";
import { getNovelMasterTestContext, novelMasterTestFixture } from "../helpers/novel-master-fixture.js";
import { unwrap } from "../helpers/result-unwrap.js";
import { createMemorySessionKkv } from "../helpers/prompt-layout-test-helpers.js";
import { modelRequest, type ModelRequestStub } from "./model-request-stub.js";
import type { VfsManager } from "../../src/internal/domain/manager/vfs/vfs.manager.js";
import { z } from "zod";

const RUN_MODEL_ID = "anthropic/claude";
const PROJECT_ID = "p-observe";
const SESSION_ID = "s-observe";

novelMasterTestFixture();

/** 观测假件收到的样本。 */
interface ObservedCall { readonly savedModel: Model; readonly view: { system?: string; messages: readonly unknown[]; tools?: readonly unknown[] }; readonly inputTokens: number }

function minimalDefinition(): AgentDefinition {
    return { name: "test", prompts: { persist: [], dynamic: [] } };
}

function createMockModel(responses: LlmChatResult[]): ModelRequestStub {
    let calls = 0;
    return {
        request: () => {
            const r = responses[calls];
            calls += 1;
            if (r == null) { throw new Error("Unexpected extra model request"); }
            return modelRequest(() => Result.ok(r));
        },
    };
}

/**
 * 与 agent-runner-usage.test 同款装配：真仓储种启用模型行、协议与服务商假件、
 * tokenEstimatorStateManager 换装成把样本推进 observations 的假件。
 */
async function runnerDeps(deps: { readonly session: InMemoryAgentSession; readonly modelRequests: ModelRequestStub; readonly observations: ObservedCall[]; readonly registerTool?: (registry: ToolRegistry) => void }): Promise<{ run: (args: Omit<AgentRunOptions, "session" | "toolNames" | "toolCtx" | "includeCompactionOrchestrator">) => Promise<Result<AgentRunResult, AppError>> }> {
    const ctx = getNovelMasterTestContext();
    freshCore(ctx.conn);
    const template = new TdbcTemplate(ctx.conn);
    const savedModel: Model = {
        id: RUN_MODEL_ID,
        providerId: BUILTIN_PROVIDER_UUID_OPENAI,
        vendorModelId: "gpt-observe",
        modelName: "GPT Observe",
        settings: {
            schemaVersion: 2,
            internal: { contextWindowTokens: 100000 },
            generation: { sampling: { enabled: false }, thinkingLevel: "off" },
        },
        enabled: true,
        createdAtMs: 0,
        updatedAtMs: 0,
    };
    const savedModels = new SqliteModelRepository(template);
    unwrap(await savedModels.deleteByParams({ id: RUN_MODEL_ID }));
    unwrap(await savedModels.insert(savedModel));
    const core = freshCore(ctx.conn);
    core.register("llmProtocolManager", {
        chat: (_kind: unknown, req: LlmChatRequest) => deps.modelRequests.request(req),
    } as unknown as LlmProtocolManager);
    const stubProvider = new LlmProvider("stub-provider", null, "openai", "https://stub.invalid/v1", "stub", {}, {}, false, 0, 0);
    registerInternalRow("providerManager", {
        queryById: async () => Result.ok(stubProvider),
        queryApiKeyByProvider: async () => Result.ok("stub-api-key"),
    } as unknown as ProviderManager);
    registerInternalRow("sessionKkv", createMemorySessionKkv());
    registerInternalRow("tokenEstimatorStateManager", {
        rates: async () => ({ ...TOKEN_ESTIMATE_START_RATES }),
        observe: async (savedModel: Model, view: ObservedCall["view"], inputTokens: number) => { deps.observations.push({ savedModel, view, inputTokens }); },
    } as unknown as CoreSet["tokenEstimatorStateManager"]);
    const registry: ToolRegistry = mountToolRegistry();
    deps.registerTool?.(registry);
    registerInternalRow("toolRegistry", registry);
    const runner = new DefaultAgentRunner();
    const vfs = {
        async read(path: string) { return { path, content: "", version: 1, mtimeMs: 0 }; },
        async write() { return { version: 1 }; },
        async replace() { return { version: 1, replacements: 0 }; },
        async list() { return []; },
        async glob() { return []; },
        async grep() { return []; },
        async delete() { return { deleted: true }; },
    } as unknown as VfsManager;
    const runContext = { session: deps.session, toolNames: new Set(registry.list()), toolCtx: { vfs, projectId: PROJECT_ID, sessionId: SESSION_ID } as unknown as BuiltinToolContext, includeCompactionOrchestrator: true };
    return {
        run: async (args) => {
            const outcome = await runner.run({ ...runContext, ...args }).result;
            assert.ok(outcome instanceof Completed, `运行应成功完成，实际落成 ${outcome.kind}`);
            return outcome.value;
        },
    };
}

describe("AgentRunner 拟合观测接线", () => {
    it("成功返回后产生恰好一次观测：模型实体 + 实际请求视图 + 归一输入 token", async () => {
        const session = new InMemoryAgentSession();
        unwrap(await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build()));
        const observations: ObservedCall[] = [];
        const model = createMockModel([{ blocks: [{ type: "text", text: "hi" }], raw: {}, usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 } }]);
        const runner = await runnerDeps({ session, modelRequests: model, observations });

        const result = unwrap(await runner.run({ maxSteps: 1, definition: minimalDefinition(), sessionId: SESSION_ID, projectId: PROJECT_ID, savedModelId: RUN_MODEL_ID, workspaceModelId: RUN_MODEL_ID }));
        assert.equal(result.stopReason, "completed");
        assert.equal(observations.length, 1, "一个成功请求恰好一次观测");
        assert.equal(observations[0]!.inputTokens, 10, "openai 协议取 promptTokens 原值");
        assert.equal(observations[0]!.savedModel.id, RUN_MODEL_ID);
        const view = observations[0]!.view;
        assert.equal(view.messages.length, 1, "视图取实际发出的 history");
        assert.equal(view.system, undefined);
        assert.equal(view.tools, undefined, "无工具时视图不带 tools");
    });

    it("用量缺失（三方网关不给）→ 不观测", async () => {
        const session = new InMemoryAgentSession();
        unwrap(await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build()));
        const observations: ObservedCall[] = [];
        const model = createMockModel([{ blocks: [{ type: "text", text: "hi" }], raw: {} }]);
        const runner = await runnerDeps({ session, modelRequests: model, observations });

        const result = unwrap(await runner.run({ maxSteps: 1, definition: minimalDefinition(), sessionId: SESSION_ID, projectId: PROJECT_ID, savedModelId: RUN_MODEL_ID, workspaceModelId: RUN_MODEL_ID }));
        assert.equal(result.stopReason, "completed");
        assert.equal(observations.length, 0);
    });

    it("persistMessages=false 的 overlay run 同样贡献样本（T-RN5）", async () => {
        const session = new InMemoryAgentSession();
        unwrap(await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build()));
        const observations: ObservedCall[] = [];
        const model = createMockModel([{ blocks: [{ type: "text", text: "hi" }], raw: {}, usage: { promptTokens: 4_000 } }]);
        const runner = await runnerDeps({ session, modelRequests: model, observations });
        const result = unwrap(await runner.run({ maxSteps: 1, definition: minimalDefinition(), sessionId: SESSION_ID, projectId: PROJECT_ID, savedModelId: RUN_MODEL_ID, workspaceModelId: RUN_MODEL_ID, persistMessages: false }));
        assert.equal(result.stopReason, "completed");
        assert.equal(observations.length, 1);
        assert.equal(observations[0]!.inputTokens, 4_000);
    });

    it("有工具时视图带工具定义的窄投影（T-RN5：特征含 tools 段）", async () => {
        const session = new InMemoryAgentSession();
        unwrap(await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build()));
        const observations: ObservedCall[] = [];
        const model = createMockModel([{ blocks: [{ type: "text", text: "hi" }], raw: {}, usage: { promptTokens: 20 } }]);
        const runner = await runnerDeps({
            session,
            modelRequests: model,
            observations,
            registerTool: (registry) => registry.register({ name: "demo", description: () => "demo tool", inputSchema: z.object({ path: z.string() }), run: async () => ({}) as never }),
        });
        const result = unwrap(await runner.run({ maxSteps: 1, definition: minimalDefinition(), sessionId: SESSION_ID, projectId: PROJECT_ID, savedModelId: RUN_MODEL_ID, workspaceModelId: RUN_MODEL_ID }));
        assert.equal(result.stopReason, "completed");
        assert.equal(observations.length, 1);
        const tools = observations[0]!.view.tools;
        assert.ok(tools != null && tools.length === 1, "视图应携带本 run 实际发出的工具定义");
        assert.deepEqual({ name: tools![0]!.name, description: tools![0]!.description }, { name: "demo", description: "demo tool" });
        assert.ok(typeof tools![0]!.inputSchema === "object" && tools![0]!.inputSchema != null, "inputSchema 随定义一并进视图");
    });
});
