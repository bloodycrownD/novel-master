import assert from "node:assert/strict";
import {  Result  } from "../../src/api/common/errors/either.js";
import {  unwrap  } from "../helpers/result-unwrap.js";
import {  describe, it, mock  } from "node:test";
import { type AgentDefinition } from "@novel-master/core/model/agent";
import {  DefaultAgentRunner  } from "@/internal/domain/manager/agent/agent-runner.manager.js";
import {  PromptTokenUsage  } from "@/internal/domain/manager/tokenizer/prompt-usage.manager.js";
import {  LastPromptUsage  } from "@/api/service/tokenizer/impl/last-prompt-usage.service.js";
import {  type CreateAgentRunnerDeps  } from "../../src/internal/domain/manager/agent/agent-runner-deps.manager.js";
import {  type BuiltinToolContext  } from "../../src/internal/domain/manager/tool/builtin-tool-context.manager.js";
import {  InMemoryAgentSession  } from "../../src/internal/domain/component/agent/in-memory-agent-session.js";
import { TextBlocks } from "@novel-master/core/model/chat";
import { MessageBodyText } from "@/internal/domain/component/chat/message-body-text.js";
import type { DefaultModelRequestService } from "@/internal/domain/manager/provider/model-request.manager.js";
import type { ModelRequestOptions } from "@/internal/domain/manager/provider/model-request.manager.js";
import {  type LlmChatResult  } from "../../src/internal/domain/model/llm/llm-protocol-types.js";
import { SimpleEventBus } from "@novel-master/core/common";
import { BuiltinTools } from "@/internal/domain/manager/tool/register-builtin-tools.manager.js";
import { ToolRegistry } from "@/internal/domain/component/tool/tool-registry.js";
import {  createMemorySessionKkv  } from "../helpers/prompt-layout-test-helpers.js";
import { type VfsService } from "@novel-master/core/service/vfs";
import {  RULE_SNAPSHOT_CANON_KEY, SESSION_KKV_DOMAIN_FILE_CACHE, SESSION_KKV_DOMAIN_RULE_SNAPSHOT  } from "@/api/model/session-kkv/session-kkv-domains.js";
import {  RuleSnapshotCodec  } from "../../src/internal/domain/component/rule-snapshot-codec/rule-snapshot-codec.js";
import type { SessionKkvService } from "../../src/internal/domain/repo/session-kkv/port/session-kkv.port.js";

const RUN_MODEL_ID = "anthropic/claude";
const PROJECT_ID = "p1";
const SESSION_ID = "s1";
const SNAPSHOT_BODY = "WORKTREE_SNAPSHOT";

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

function runnerDeps(
    deps: Omit<
        CreateAgentRunnerDeps,
        "eventBus" | "sessionKkv" | "workplace" | "savedModels"
    > &
        Partial<Pick<CreateAgentRunnerDeps, "savedModels" | "sessionKkv">>,
): CreateAgentRunnerDeps {
    return {
        savedModels: noopSavedModelRepository(),
        sessionKkv: createMemorySessionKkv(),
        ...deps,
        eventBus: new SimpleEventBus(),
        workplace: () =>
            ({
                scope: {
                    kind: "session",
                    projectId: PROJECT_ID,
                    sessionId: SESSION_ID,
                },
                renderDisplay: async () => "",
                buildListRows: async () => [],
                materializePersistBlock: async () => ({ workplaceDisplay: "" }),
                evaluateRuleView: async () => ({
                    rows: [],
                    displayByPath: new Map(),
                }),
            } as never),
    };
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

        const runner = new DefaultAgentRunner({
            ...runnerDeps({
                session,
                modelRequests: model,
                registry: new ToolRegistry(),
                toolCtx: mockToolCtx(mockVfs()),
                sessionKkv,
            }),
            promptTokenUsage: PromptTokenUsage,
            lastPromptUsage: LastPromptUsage,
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

        const registry = new ToolRegistry();
        BuiltinTools.register(registry);
        const vfs = mockVfs();
        const runner = new DefaultAgentRunner({
            ...runnerDeps({
                session,
                modelRequests: model,
                registry,
                toolCtx: mockToolCtx(vfs),
                sessionKkv,
            }),
            promptTokenUsage: PromptTokenUsage,
            lastPromptUsage: LastPromptUsage,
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
