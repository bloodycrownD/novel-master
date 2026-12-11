/**
 * AgentRunner message checkpoint 同步 capture 行为。
 */

import assert from "node:assert/strict";
import {  describe, it, mock  } from "node:test";
import {  unwrap  } from "../helpers/result-unwrap.js";
import {  Result  } from "../../src/api/common/errors/either.js";
import { type AgentDefinition } from "@novel-master/core/model/agent";
import {  DefaultAgentRunner  } from "@/internal/domain/manager/agent/agent-runner.manager.js";
import {  PromptTokenUsage  } from "@/internal/domain/manager/tokenizer/prompt-usage.manager.js";
import {  LastPromptUsage  } from "@/api/service/tokenizer/impl/last-prompt-usage.service.js";
import {  type CreateAgentRunnerDeps  } from "../../src/internal/domain/manager/agent/agent-runner-deps.manager.js";
import {  InMemoryAgentSession  } from "../../src/internal/domain/component/agent/in-memory-agent-session.js";
import { TextBlocks } from "@novel-master/core/model/chat";
import { BuiltinTools } from "@/internal/domain/manager/tool/register-builtin-tools.manager.js";
import { ToolRegistry } from "@/internal/domain/component/tool/tool-registry.js";
import type { DefaultModelRequestService } from "@/internal/domain/manager/provider/model-request.manager.js";
import {  type LlmChatResult  } from "../../src/internal/domain/model/llm/llm-protocol-types.js";
import {  createMemorySessionKkv  } from "../helpers/prompt-layout-test-helpers.js";
import { type VfsService } from "@novel-master/core/service/vfs";
import type { DefaultMessageCheckpointService } from "@/internal/domain/manager/message-checkpoint/message-checkpoint.manager.js";

function minimalDefinition(): AgentDefinition {
    return {
        name: "test",
        prompts: { persist: [], dynamic: [] },
    };
}

const RUN_MODEL_ID = "anthropic/claude";
const MOCK_PROJECT_ID = "test-project";
const MOCK_SESSION_ID = "test-session";

import {  noopSavedModelRepository  } from "../helpers/noop-saved-model-repo.js";

function runnerDeps(
    deps: Omit<CreateAgentRunnerDeps, "eventBus" | "sessionKkv" | "workplace" | "savedModels"> &
        Partial<Pick<CreateAgentRunnerDeps, "savedModels">>,
): CreateAgentRunnerDeps {
    return {
        savedModels: noopSavedModelRepository(),
        ...deps,
        eventBus: { publish: () => {}, subscribe: () => () => {} } as never,
        sessionKkv: createMemorySessionKkv(),
        workplace: () =>
            ({
                scope: { kind: "session", projectId: MOCK_PROJECT_ID, sessionId: MOCK_SESSION_ID },
                renderDisplay: async () => "WT",
                buildListRows: async () => [],
                materializePersistBlock: async () => ({ workplaceDisplay: "WT" }),
            }) as never,
    };
}

function mockVfs(): VfsService {
    const files = new Map<string, string>();
    // 错误通道迁移四期：VfsService 走 Result 通道。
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
    } as unknown as VfsService;
}

function mutatingToolRoundModel(): Pick<DefaultModelRequestService, "request"> {
    return {
        // 错误通道迁移四期：request 走 Result 通道。
        request: mock.fn(async (): Promise<Awaited<ReturnType<Pick<DefaultModelRequestService, "request">["request"]>>> =>
            Result.ok({
                assistantText: "",
                blocks: [
                    {
                        type: "tool_use",
                        id: "w1",
                        name: "write",
                        input: { path: "/out.txt", content: "x" },
                    },
                ],
                raw: {},
            }),
        ),
    };
}

describe("AgentRunner message checkpoint", () => {
    it("capture 失败时抛错且不 append tool_results", async () => {
        const session = new InMemoryAgentSession();
        await session.append("user", TextBlocks.of("go"));

        const captureError = new Error("capture failed");
        const messageCheckpoint: Pick<DefaultMessageCheckpointService, "capture" | "backfillMissingBaselines" | "release"> = {
            capture: mock.fn(async () => {
                throw captureError;
            }),
        };

        const registry = new ToolRegistry();
        BuiltinTools.register(registry);
        const runner = new DefaultAgentRunner({
            ...runnerDeps({
                session,
                modelRequests: mutatingToolRoundModel(),
                registry,
                toolCtx: {
                    vfs: mockVfs(),
                    projectId: MOCK_PROJECT_ID,
                    sessionId: MOCK_SESSION_ID,
                },
                messageCheckpoint,
            }),
            promptTokenUsage: PromptTokenUsage,
            lastPromptUsage: LastPromptUsage,
        });

        await assert.rejects(
            () =>
                runner.run({
                    maxSteps: 2,
                    definition: minimalDefinition(),
                    sessionId: MOCK_SESSION_ID,
                    projectId: MOCK_PROJECT_ID,
                    savedModelId: RUN_MODEL_ID,
                    workspaceModelId: RUN_MODEL_ID,
                }),
            (err: unknown) => err === captureError,
        );

        const msgs = await session.list();
        assert.equal(msgs.length, 2);
        assert.equal(msgs[1]!.role, "assistant");
        const hasToolResult = msgs.some((m) =>
            m.content.blocks.some((b) => b.type === "tool_result"),
        );
        assert.equal(hasToolResult, false);
    });

    it("capture 成功时正常 append tool_results", async () => {
        const session = new InMemoryAgentSession();
        await session.append("user", TextBlocks.of("go"));

        const messageCheckpoint: Pick<DefaultMessageCheckpointService, "capture" | "backfillMissingBaselines" | "release"> = {
            capture: mock.fn(async () => {}),
        };

        const registry = new ToolRegistry();
        BuiltinTools.register(registry);
        const runner = new DefaultAgentRunner({
            ...runnerDeps({
                session,
                modelRequests: mutatingToolRoundModel(),
                registry,
                toolCtx: {
                    vfs: mockVfs(),
                    projectId: MOCK_PROJECT_ID,
                    sessionId: MOCK_SESSION_ID,
                },
                messageCheckpoint,
            }),
            promptTokenUsage: PromptTokenUsage,
            lastPromptUsage: LastPromptUsage,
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
            .flatMap((m) => m.content.blocks)
            .find((b) => b.type === "tool_result");
        assert.ok(toolResult);
        assert.equal((messageCheckpoint.capture as ReturnType<typeof mock.fn>).mock.callCount(), 1);
    });
});
