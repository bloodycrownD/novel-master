/**
 * T-CB5：assistant 行的每个块带当次 protocol；流式 begin 的行同样带。
 *
 * @module test/agent/agent-runner-protocol-tagging
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Result } from "../../src/api/common/errors/result.js";
import { Completed } from "../../src/api/common/errors/outcome.js";
import type { AgentDefinition } from "../../src/api/model/agent/agent-definition.js";
import type { MessageContent } from "../../src/api/model/message/message.js";
import { TextBlock, ThinkingBlock } from "../../src/api/model/message/content-block.js";
import { TextBlocks } from "../../src/api/model/message/text-blocks.js";
import type { LlmChatResult } from "../../src/api/model/llm/index.js";
import { Model } from "../../src/api/model/provider/model.js";
import { LlmProvider } from "../../src/api/model/provider/provider.js";
import type { CoreSet } from "../../src/api/registry/core-set.port.js";
import { AgentStreamRowCoalescer } from "../../src/internal/domain/component/agent/agent-stream-row.coalescer.js";
import { InMemoryAgentSession } from "../../src/internal/domain/component/agent/agent-in-memory-session.js";
import { DefaultAgentRunner } from "../../src/internal/domain/manager/agent/agent-runner.manager.js";
import type { BuiltinToolContext } from "../../src/internal/domain/manager/tool/core/builtin-tool-context.manager.js";
import { freshCore, registerInternalRow } from "../helpers/fresh-core.js";
import { createMemorySessionKkv } from "../helpers/prompt-layout-test-helpers.js";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";
import { NovelMasterChatMessage } from '@novel-master/core/model/message';

describe("T-CB5 块打 protocol", () => {
    it("流式 begin 的行里所有块都带当次 protocol", async () => {
        const begins: MessageContent[] = [];
        const updates: MessageContent[] = [];
        const sessionStub = {
            // coalescer 的落库口是 append（插行）+ updateByParams（改正文）；旧 begin 已并进 append。
            append: async (message: NovelMasterChatMessage) => {
                begins.push(message.content);
                return Result.ok({ id: "m1" } as NovelMasterChatMessage);
            },
            updateByParams: async (_id: string, changes: { content: MessageContent }) => {
                updates.push(changes.content);
                return Result.ok(true);
            },
        };
        const coalescer = new AgentStreamRowCoalescer(sessionStub, { sessionId: "s1", projectId: "p1" }, () => {}, "gemini");
        coalescer.push("text", "先答");
        coalescer.push("thinking", "再想");
        await coalescer.settle(true);
        assert.deepEqual(begins[0], [new TextBlock("先答", { protocol: "gemini" })]);
        assert.deepEqual(updates.at(-1), [
                new ThinkingBlock("再想", { protocol: "gemini" }),
                new TextBlock("先答", { protocol: "gemini" }),
            ]);
    });

    it("assistant 行落库前每个块都打上当次 protocol，工具结果行不打", async () => {
        freshCore({} as TdbcConnection);
        const modelSettings = {
            schemaVersion: 2 as const,
            internal: { contextWindowTokens: 8192 },
            generation: { sampling: { enabled: false }, thinkingLevel: "off" as const },
        };
        const model = new Model("model-1", "provider-1", "vendor-model", "测试模型", modelSettings, true, 0, 0);
        const provider = new LlmProvider("anthropic", "https://api.anthropic.com", "测试服务商", {}, {});
        const llmResult: LlmChatResult = {
            blocks: [
                { type: "thinking", text: "想" },
                { type: "redacted_thinking", data: "opaque" },
                { type: "text", text: "答" },
                { type: "tool_use", id: "tu_1", name: "read", input: { path: "a.md" } },
            ],
        };
        let seenProtocol: string | undefined;
        registerInternalRow("modelRepository", { queryById: async () => Result.ok(model) } as unknown as CoreSet["modelRepository"]);
        registerInternalRow("providerManager", {
            queryById: async () => Result.ok(provider),
            queryApiKeyByProvider: async () => Result.ok("key"),
        } as unknown as CoreSet["providerManager"]);
        registerInternalRow("llmProtocolManager", {
            chat: (protocol: string) => {
                seenProtocol = protocol;
                return { result: Promise.resolve(new Completed(llmResult)), abort: () => {} };
            },
        } as unknown as CoreSet["llmProtocolManager"]);
        registerInternalRow("promptAssembler", { prepare: async (visible: readonly NovelMasterChatMessage[]) => Result.ok(visible) } as unknown as CoreSet["promptAssembler"]);
        registerInternalRow("sessionKkv", createMemorySessionKkv() as unknown as CoreSet["sessionKkv"]);
        registerInternalRow("persistentPreferences", {
            getThinkingContextEnabled: async () => Result.ok(false),
        } as unknown as CoreSet["persistentPreferences"]);
        // token 估算累加器写口 no-op 假件：观测是 best-effort，本文件不关心观测副作用。
        registerInternalRow("tokenEstimatorStateManager", { rates: async () => ({}), observe: async () => {} } as unknown as CoreSet["tokenEstimatorStateManager"]);
        registerInternalRow("skillManager", {} as unknown as CoreSet["skillManager"]);
        registerInternalRow("usageRecordManager", { record: async () => Result.ok(undefined) } as unknown as CoreSet["usageRecordManager"]);
        registerInternalRow("workplaceManager", {} as unknown as CoreSet["workplaceManager"]);

        const session = new InMemoryAgentSession("s1");
        await session.append(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("读一下")).build());
        const definition: AgentDefinition = { name: "test", prompts: { persist: [], dynamic: [] } };
        const result = await new DefaultAgentRunner().run({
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
        });
        assert.equal(result.ok, true);
        assert.equal(seenProtocol, "anthropic");
        const messages = session.allMessages();
        const assistant = messages.find((m) => m.role === "assistant")!;
        assert.deepEqual(assistant.content.map((block) => ({ type: block.type, protocol: "protocol" in block ? block.protocol : undefined })), [
            { type: "thinking", protocol: "anthropic" },
            { type: "redacted_thinking", protocol: "anthropic" },
            { type: "text", protocol: "anthropic" },
            { type: "tool_use", protocol: "anthropic" },
        ]);
        const toolResults = messages.find((m) => m.role === "user" && m.id !== messages[0]!.id)!;
        const [toolResult] = toolResults.content;
        assert.equal(toolResult?.type, "tool_result");
        assert.equal(toolResult != null && "protocol" in toolResult, false);
    });
});
