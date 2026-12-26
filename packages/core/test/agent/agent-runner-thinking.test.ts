/**
 * AgentRunner thinking 下发语义。
 *
 * 原 test/provider/model-request-thinking.test.ts 测的是 DefaultModelRequestService.request
 * 把 savedModel.settings.generation.thinkingLevel 解析成 LlmChatRequest.thinking 下发；
 * 该中间层已随 4c8e7b275 退役，解析接线搬进 DefaultAgentRunner.run（agent-runner.manager.ts：
 * thinkingLevel !== "off" 时经 ThinkingLevelPresets.toModelThinkingParams(level, provider.protocol,
 * savedModel.vendorModelId, sampling) 解析）。原 6 条用例逐条改写到新入口上：档位解析本体
 * 另由 test/provider/thinking-level-presets.test.ts、resolve-thinking-wire.test.ts 覆盖，
 * 本文件钉住 runner 接线段——thinking 只来自已保存设置、off 不下发、GLM 与 gpt-* 同解。
 * harness 沿用 agent-runner 系列测试的既有约定（runnerDeps 假件登记 + model-request-stub）。
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { freshCore, registerInternalRow } from "../helpers/fresh-core.js";
import { novelMasterTestFixture, getNovelMasterTestContext } from "../helpers/novel-master-fixture.js";
import { unwrap } from "../helpers/result-unwrap.js";
import { Result } from "../../src/api/common/errors/result.js";
import type { AppError } from "../../src/api/common/errors/app-error.js";
import { Completed } from "../../src/api/common/errors/outcome.js";
import type { InFlightRequest } from "../../src/api/common/cancel/in-flight-request.js";
import type { LlmChatResult } from "../../src/api/model/llm/index.js";
import { Model } from "../../src/api/model/provider/model.js";
import { ModelDefaultSettingsFactory } from "../../src/internal/domain/component/model/model-default-settings.factory.js";
import type { ModelSettings, ThinkingLevel } from "../../src/api/model/provider/model-settings.js";
import { LlmProvider } from "../../src/api/model/provider/provider.js";
import type { ProviderManager } from "../../src/internal/domain/manager/provider/provider.manager.js";
import type { LlmProtocolManager } from "../../src/internal/domain/manager/model/llm-protocol.manager.js";
import type { LlmChatRequest } from "../../src/internal/domain/model/llm/llm-chat-request.js";
import { DefaultAgentRunner, type AgentRunOptions } from "../../src/internal/domain/manager/agent/agent-runner.manager.js";
import { InMemoryAgentSession } from "../../src/internal/domain/component/agent/agent-in-memory-session.js";
import { TextBlocks, NovelMasterChatMessage } from '@novel-master/core/model/message';
import { type AgentDefinition } from "@novel-master/core/model/agent";
import { BuiltinTools } from "../../src/internal/domain/manager/tool/core/register-builtin-tools.manager.js";
import { mountToolRegistry } from "../helpers/split-tool-registry.js";
import { createMemorySessionKkv } from "../helpers/prompt-layout-test-helpers.js";
import { noopModelRepository } from "../helpers/noop-model-repo.js";
import { type BuiltinToolContext } from "../../src/internal/domain/manager/tool/core/builtin-tool-context.manager.js";
import { type ToolRegistry } from "../../src/internal/domain/manager/tool/core/tool-registry.manager.js";
import { type VfsManager } from "@/internal/domain/manager/vfs/vfs.manager.js";
import type { AgentRunResult } from "../../src/api/model/agent/agent-run-result.js";

const RUN_MODEL_ID = "saved-model";
const PROJECT_ID = "p1";
const SESSION_ID = "s1";

/** 模型请求假件：现行 runner 经 llmProtocolManager 行发请求；假件收 LlmChatRequest、回在途请求契约。 */
type ModelRequestStub = { request: (req: LlmChatRequest) => InFlightRequest<LlmChatResult> };

novelMasterTestFixture();

function minimalDefinition(): AgentDefinition {
    return { name: "test", prompts: { persist: [], dynamic: [] } };
}

function runnerDeps(deps: {
    readonly session: InMemoryAgentSession;
    readonly model: Model;
    readonly modelRequests: ModelRequestStub;
    readonly registry: ToolRegistry;
    readonly toolCtx: BuiltinToolContext;
}): { run: (args: Partial<Omit<AgentRunOptions, "session" | "toolNames" | "toolCtx" | "includeCompactionOrchestrator">>) => Promise<Result<AgentRunResult, AppError>> } {
    const core = freshCore(getNovelMasterTestContext().conn);
    core.register("llmProtocolManager", {
        chat: (_kind: unknown, req: LlmChatRequest) => deps.modelRequests.request(req),
    } as unknown as LlmProtocolManager);
    registerInternalRow("sessionKkv", createMemorySessionKkv());
    // 已保存模型行：本文件的核心输入——settings.generation.thinkingLevel 与 vendorModelId 都从这行读。
    registerInternalRow("modelRepository", {
        ...noopModelRepository(),
        queryById: async () => Result.ok(deps.model),
    });
    const stubProvider = new LlmProvider("stub-provider", null, "openai", "https://stub.invalid/v1", "stub", {}, {}, false, 0, 0);
    registerInternalRow("providerManager", {
        queryById: async () => Result.ok(stubProvider),
        queryApiKeyByProvider: async () => Result.ok("stub-api-key"),
    } as unknown as ProviderManager);
    registerInternalRow("toolRegistry", deps.registry);
    const runner = new DefaultAgentRunner();
    const runContext = { session: deps.session, toolNames: new Set(deps.registry.list()), toolCtx: deps.toolCtx, includeCompactionOrchestrator: false };
    return { run: (args) => runner.run({ ...runContext, ...args } as AgentRunOptions) };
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

function mockToolCtx(): BuiltinToolContext {
    return { vfs: mockVfs(), projectId: PROJECT_ID, sessionId: SESSION_ID };
}

const completedReq: InFlightRequest<LlmChatResult> = {
    result: Promise.resolve(new Completed({ blocks: [{ type: "text", text: "ok" }], raw: {} })),
    abort: () => {},
};

function buildSettings(vendorModelId: string, thinkingLevel: ThinkingLevel): ModelSettings {
    const base = ModelDefaultSettingsFactory.of(vendorModelId);
    return {
        ...base,
        generation: {
            sampling: { enabled: false },
            thinkingLevel,
        },
    };
}

/** 通用装配：预置 user 消息 + 指定 settings/vendorModelId 的已保存模型行，捕获下发的请求。 */
async function setupRun(settings: ModelSettings, vendorModelId: string) {
    const session = new InMemoryAgentSession();
    unwrap(await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build()));
    let captured: LlmChatRequest | undefined;
    const model = new Model(RUN_MODEL_ID, "stub-provider", vendorModelId, vendorModelId, settings, true, 0, 0);
    const registry = mountToolRegistry();
    BuiltinTools.ensure();
    const runner = runnerDeps({
        session,
        model,
        modelRequests: {
            request: (req) => {
                captured = req;
                return completedReq;
            },
        },
        registry,
        toolCtx: mockToolCtx(),
    });
    return {
        run: () => runner.run({
            maxSteps: 1,
            definition: minimalDefinition(),
            sessionId: SESSION_ID,
            projectId: PROJECT_ID,
            savedModelId: RUN_MODEL_ID,
            workspaceModelId: RUN_MODEL_ID,
        }),
        get captured() {
            return captured;
        },
    };
}

describe("AgentRunner thinking 下发", () => {
    it("thinkingLevel 为 off 时不向 adapter 传 thinking", async () => {
        const harness = await setupRun(buildSettings("gpt-4o", "off"), "gpt-4o");
        unwrap(await harness.run());
        assert.equal(harness.captured?.thinking, undefined);
    });

    it("新建默认 thinkingLevel 为 high 时解析并传给 adapter", async () => {
        const settings = ModelDefaultSettingsFactory.of("gpt-4o");
        const harness = await setupRun(settings, "gpt-4o");
        unwrap(await harness.run());
        assert.deepEqual(harness.captured?.thinking, {
            protocol: "openai",
            openai: { reasoning_effort: "high" },
        });
    });

    it("thinkingLevel medium 时解析并传给 adapter", async () => {
        const harness = await setupRun(buildSettings("gpt-4o", "medium"), "gpt-4o");
        unwrap(await harness.run());
        assert.deepEqual(harness.captured?.thinking, {
            protocol: "openai",
            openai: { reasoning_effort: "medium" },
        });
    });

    it("GLM vendorModelId 与 gpt-* 解析结果一致", async () => {
        const harness = await setupRun(buildSettings("glm-4.7", "medium"), "glm-4.7");
        unwrap(await harness.run());
        assert.equal(harness.captured?.vendorModelId, "glm-4.7");
        assert.deepEqual(harness.captured?.thinking, {
            protocol: "openai",
            openai: { reasoning_effort: "medium" },
        });
    });

    it("GLM vendorModelId 档位为 off 时不向 adapter 传 thinking", async () => {
        const harness = await setupRun(buildSettings("glm-4.7", "off"), "glm-4.7");
        unwrap(await harness.run());
        assert.equal(harness.captured?.thinking, undefined);
    });

    it("thinking 只来自已保存设置：thinkingLevel 为 low 时按低档下发", async () => {
        const harness = await setupRun(buildSettings("gpt-4o", "low"), "gpt-4o");
        unwrap(await harness.run());
        assert.deepEqual(harness.captured?.thinking, {
            protocol: "openai",
            openai: { reasoning_effort: "low" },
        });
    });
});