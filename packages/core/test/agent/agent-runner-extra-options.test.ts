/**
 * R2-E：运行器落库选项透传 extra——正常分支已在 assistantAppendOptions 带 extra，
 * 这里钉住空回复占位（append / 流式 complete）与用户中止 partial assistant 三处。
 *
 * 不依赖 novelMasterTestFixture（共享夹具在当前分支起不来），按 protocol-tagging 测试
 * 同款方式自行登记内部行假件。
 *
 * @module test/agent/agent-runner-extra-options
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Result } from "../../src/api/common/errors/result.js";
import { Completed } from "../../src/api/common/errors/outcome.js";
import type { AgentDefinition } from "../../src/api/model/agent/agent-definition.js";
import { TextBlocks } from "../../src/api/model/message/text-blocks.js";
import type { LlmChatResult } from "../../src/api/model/llm/index.js";
import { Model } from "../../src/api/model/provider/model.js";
import { LlmProvider } from "../../src/api/model/provider/provider.js";
import type { CoreSet } from "../../src/api/registry/core-set.port.js";
import { InMemoryAgentSession } from "../../src/internal/domain/component/agent/agent-in-memory-session.js";
import { AbortScopeFactory } from "../../src/internal/domain/component/abort/abort-scope-factory.js";
import { DefaultAgentRunner } from "../../src/internal/domain/manager/agent/agent-runner.manager.js";
import type { BuiltinToolContext } from "../../src/internal/domain/manager/tool/core/builtin-tool-context.manager.js";
import type { LlmChatRequest } from "../../src/internal/domain/model/llm/llm-chat-request.js";
import { freshCore, registerInternalRow } from "../helpers/fresh-core.js";
import { createMemorySessionKkv } from "../helpers/prompt-layout-test-helpers.js";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";
import { NovelMasterChatMessage } from '@novel-master/core/model/message';

/** 记录传给 append / updateByParams 的选项；其余行为委托真实 InMemoryAgentSession。
 * 旧 complete 落库口已并入 updateByParams（流式行由 coalescer 插行、节流改正文，
 * 空回复占位同样经 updateByParams 收尾）。 */
class RecordingSession extends InMemoryAgentSession {
    readonly appendCalls: Array<{ readonly message: NovelMasterChatMessage }> = [];
    readonly updateChanges: Array<Record<string, unknown>> = [];

    override async append(message: NovelMasterChatMessage) {
        this.appendCalls.push({ message });
        return super.append(message);
    }

    override async updateByParams(messageId: string, changes: Record<string, unknown>) {
        this.updateChanges.push(changes);
        return super.updateByParams(messageId, changes as never);
    }
}

const definition: AgentDefinition = { name: "test", prompts: { persist: [], dynamic: [] } };
const extra = { stopReason: "blocked" as const, safety: [{ category: "HARM_CATEGORY", probability: "HIGH" }] };

function createRunner(session: RecordingSession, llmResult: LlmChatResult, onRequest?: (request: LlmChatRequest) => void): DefaultAgentRunner {
    freshCore({} as TdbcConnection);
    const modelSettings = {
        schemaVersion: 2 as const,
        internal: { contextWindowTokens: 8192 },
        generation: { sampling: { enabled: false }, thinkingLevel: "off" as const },
    };
    const model = new Model("model-1", "provider-1", "vendor-model", "测试模型", modelSettings, true, 0, 0);
    const provider = new LlmProvider("anthropic", "https://api.anthropic.com", "测试服务商", {}, {});
    registerInternalRow("modelRepository", { queryById: async () => Result.ok(model) } as unknown as CoreSet["modelRepository"]);
    registerInternalRow("providerManager", {
        queryById: async () => Result.ok(provider),
        queryApiKeyByProvider: async () => Result.ok("key"),
    } as unknown as CoreSet["providerManager"]);
    registerInternalRow("llmProtocolManager", {
        chat: (_protocol: string, request: LlmChatRequest) => {
            onRequest?.(request);
            return { result: Promise.resolve(new Completed(llmResult)), abort: () => {} };
        },
    } as unknown as CoreSet["llmProtocolManager"]);
    registerInternalRow("promptAssembler", { prepare: async (visible: readonly NovelMasterChatMessage[]) => Result.ok(visible) } as unknown as CoreSet["promptAssembler"]);
    registerInternalRow("sessionKkv", createMemorySessionKkv() as unknown as CoreSet["sessionKkv"]);
    registerInternalRow("persistentPreferences", { getThinkingContextEnabled: async () => Result.ok(false) } as unknown as CoreSet["persistentPreferences"]);
    // token 估算累加器写口 no-op 假件：观测是 best-effort，本文件不关心观测副作用。
    registerInternalRow("tokenEstimatorStateManager", { rates: async () => ({}), observe: async () => {} } as unknown as CoreSet["tokenEstimatorStateManager"]);
    registerInternalRow("skillManager", {} as unknown as CoreSet["skillManager"]);
    registerInternalRow("workplaceManager", {} as unknown as CoreSet["workplaceManager"]);
    return new DefaultAgentRunner();
}

function runArgs(session: RecordingSession, overrides?: Partial<Parameters<DefaultAgentRunner["run"]>[0]>) {
    return {
        definition,
        sessionId: "s1",
        projectId: "p1",
        savedModelId: "model-1",
        workspaceModelId: "model-1",
        session,
        toolNames: new Set<string>(),
        toolCtx: { projectId: "p1", sessionId: "s1" } as unknown as BuiltinToolContext,
        includeCompactionOrchestrator: false,
        maxSteps: 1,
        publishRunLifecycle: false,
        ...overrides,
    };
}

describe("AgentRunner 落库选项透传 extra（R2-E）", () => {
    it("空回复占位 append：options 带 result.extra", async () => {
        const session = new RecordingSession("s1");
        await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build());
        const runner = createRunner(session, { blocks: [], extra });

        const result = await runner.run(runArgs(session));

        assert.equal(result.ok, true);
        const assistant = session.appendCalls.find((call) => call.message.role === "assistant");
        assert.deepEqual(assistant?.message.extra, extra);
    });

    it("流式空回复占位 updateByParams：changes 带 result.extra", async () => {
        const session = new RecordingSession("s1");
        await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build());
        const runner = createRunner(session, { blocks: [{ type: "text", text: "   " }], extra }, (request) => {
            request.onStream?.({ type: "CHAT:TEXT_DELTA", text: "   " });
        });

        const result = await runner.run(runArgs(session, { stream: true, onStream: () => {} }));

        assert.equal(result.ok, true);
        const placeholder = session.updateChanges.find((changes) => JSON.stringify(changes.content).includes("本次生成无内容输出"));
        assert.deepEqual(placeholder?.extra, extra);
    });

    it("abort 时 partial assistant 落库：options 带 result.extra", async () => {
        const session = new RecordingSession("s1");
        await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build());
        const controller = new AbortController();
        const runner = createRunner(session, { blocks: [{ type: "text", text: "partial" }], extra }, () => {
            controller.abort();
        });

        const result = await runner.run(runArgs(session, { scope: AbortScopeFactory.create({ controller }) }));

        assert.equal(result.ok, true);
        assert.equal(result.ok ? result.value.stopReason : "", "cancelled");
        const assistant = session.appendCalls.find((call) => call.message.role === "assistant");
        assert.deepEqual(assistant?.message.extra, extra);
    });
});
