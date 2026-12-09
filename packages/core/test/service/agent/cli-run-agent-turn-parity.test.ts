/**
 * CLI ↔ runAgentTurn 行为 parity（T-R2 / T-R2-CLI / T-R2-cont）。
 */
import {  outcomeValue  } from "../../helpers/outcome-value.js";
import {  Result  } from "../../../src/api/common/errors/either.js";
import {  unwrap  } from "../../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  SerializationDecode  } from "../../../src/api/common/serialization/decode.js";
import type { ZodType } from "zod";

/** decode 已改返回 Result（四期签名）：测试内统一解包——Ok 取 value，Err 抛 error。 */
function decode<T>(raw: unknown, schema: ZodType<T>): T {
    return unwrap(SerializationDecode.decode(raw, schema));
}
import { type AgentDefinition } from "@novel-master/core/model/agent"
import { createTurnService } from "@/api/service/agent/impl/run-agent-turn.service.js";
import type { AgentTurnService } from "@/api/service/agent/port/agent-turn.port.js";
import {  AgentServiceFactory  } from "@novel-master/core/factory";
import {  agentDefinitionSchema  } from "../../../src/internal/domain/model/agent/agent-definition.schema.js";
import {  type AgentTurnDeps  } from "../../../src/api/service/agent/port/agent-turn.port.js";
import { TextBlocks } from "@novel-master/core/model/chat"
import { MessageMetadata } from "@/api/common/chat/message-metadata.js";
import {  ChatServiceFactory  } from "@novel-master/core/factory";
import {  userVfsUnifiedToolTurnFlag  } from "@/internal/infra/config/user-vfs-unified-tool-turn.js";
import {  SessionKkvServiceFactory  } from "../../../src/api/factory/session-kkv/create-session-kkv-service.js";
import {  SqliteProjectRepository  } from "../../../src/internal/domain/repo/chat/impl/sqlite-project.repository.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../../helpers/novel-master-fixture.js";

novelMasterTestFixture();

import {  DefaultSessionManager  } from "@/internal/domain/manager/chat/session.manager.js";
import {  SqliteProjectRepository  } from "@/internal/domain/repo/chat/impl/sqlite-project.repository.js";
import {  SqliteSessionRepository  } from "@/internal/domain/repo/chat/impl/sqlite-session.repository.js";
import {  SqliteMessageRepository  } from "@/internal/domain/repo/chat/impl/sqlite-message.repository.js";
import {  SqliteVfsEntryRepository  } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";

/** createSubSession 仅管理器有（门面已删）：直构 manager/chat 会话管理器（与 test/chat 同款）。 */
function sessionManagerFor(ctx: ReturnType<typeof getNovelMasterTestContext>): DefaultSessionManager {
    return new DefaultSessionManager({
        conn: ctx.conn,
        projects: new SqliteProjectRepository(ctx.conn),
        sessions: new SqliteSessionRepository(ctx.conn),
        messages: new SqliteMessageRepository(ctx.conn),
        vfs: new SqliteVfsEntryRepository(ctx.conn),
        state: ctx.state,
        agentRegistry: ctx.agentRegistry,
    });
}


const TEST_SAVED_MODEL_ID = "00000000-0000-4000-8000-000000000088";
const PROJECT_MODEL_ID = "00000000-0000-4000-8000-000000000089";

const customDefinition: AgentDefinition = {
    name: "项目专属 Agent",
    prompts: {
        persist: [
            {
                name: "sys",
                type: "text",
                role: "user",
                content: "CUSTOM_PROJECT_PROMPT",
            },
        ],
        dynamic: [],
    },
    model: PROJECT_MODEL_ID,
};

function writeOp(path: string, content: string, toolId = "tu_write") {
    return {
        actionXml: `<action name="write">\n${JSON.stringify({ path, content }, null, 2)}\n</action>`,
        tools: [
            {
                id: toolId,
                name: "write",
                input: { path, content },
            },
        ],
    };
}

function makeRuntime(
    ctx: ReturnType<typeof getNovelMasterTestContext>,
    registry: ReturnType<typeof AgentServiceFactory.createRegistry>,
): AgentTurnDeps {
    return {
        state: {
            getCurrentAgentId: () => ctx.state.getCurrentAgentId(),
            getCurrentModelId: async () => Result.ok(TEST_SAVED_MODEL_ID),
        },
        agentRegistry: registry,
        messages: ctx.messages as unknown as AgentTurnDeps["messages"],
        savedModelRepo: {
            // 错误通道迁移四期：findById 走 Result 通道（查不到 → Ok(null)，调用方降级）
            findById: async () => Result.ok(null),
        } as unknown as AgentTurnDeps["savedModelRepo"],
        messageCheckpoint: ctx.messageCheckpoint,
        modelRequests: {} as unknown as AgentTurnDeps["modelRequests"],
        eventBus: {} as unknown as AgentTurnDeps["eventBus"],
        compactionConditionEvaluator:
            undefined as unknown as AgentTurnDeps["compactionConditionEvaluator"],
                sessionKkv: SessionKkvServiceFactory.create({ conn: ctx.conn }),
        workplace: (_scope) =>
            ({
                renderDisplay: async () => "",
                buildListRows: async () => [],
                materializePersistBlock: async () => ({ workplaceDisplay: "" }),
                evaluateRuleView: async () => ({
                    rows: [],
                    displayByPath: new Map(),
                }),
            }) as unknown as ReturnType<AgentTurnDeps["workplace"]>,
        vfs: () => ctx.sessionVfs("", ""),
        sessions: sessionManagerFor(ctx),
    };
}

async function runUntilRunner(
    runtime: AgentTurnDeps,
    scope: { projectId: string; sessionId: string },
    content: string,
    options?: Parameters<AgentTurnService["run"]>[2],
): Promise<AgentDefinition | undefined> {
    let capturedDefinition: AgentDefinition | undefined;
    try {
        unwrap(await createTurnService(runtime).run( scope, content, {
            ...options,
            onAfterResolveModel: async (resolveCtx) => {
                capturedDefinition = resolveCtx.definition;
                await options?.onAfterResolveModel?.(resolveCtx);
            },
        }));
    } catch {
        // runner deps stubbed；definition / flush 已在 runner 之前完成
    }
    return capturedDefinition;
}

describe("cli-run-agent-turn parity", () => {
    it("T-R2：项目智能体已下线，agent 解析走 resolveAgentForProject（session 级）", async () => {
        const ctx = getNovelMasterTestContext();
        const registry = AgentServiceFactory.createRegistry({conn: ctx.conn, state: ctx.state});
        await registry.upsert(
            "global-agent",
            decode(
                {
                    schemaVersion: 1,
                    name: "全局 Agent",
                    prompts: {
                        persist: {
                            sys: { type: "text", role: "user", content: "GLOBAL_PROMPT" },
                        },
                        dynamic: {},
                    },
                    model: "00000000-0000-4000-8000-000000000087",
                },
                agentDefinitionSchema,
            ),
        );
        await ctx.state.setCurrentAgentId("global-agent");
        await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_ID);

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        // 旧库残留 custom 配置——resolve 应忽略，走 session.agentId。
        // 项目智能体服务口已删（裁定一）：setup 直写仓储 JSON 种一行残留配置，断言意图不变（resolve 忽略它）。
        await new SqliteProjectRepository(ctx.conn).updateAgentConfig(project.id, JSON.stringify({ mode: "custom", definition: customDefinition }), Date.now());
        const session = unwrap(await ctx.sessions.create(project.id, "S1"));
        unwrap(await ctx.sessions.updateSessionAgentConfig(session.id, {
            agentId: "global-agent",
        }));
        const runtime = makeRuntime(ctx, registry);

        const captured = await runUntilRunner(
            runtime,
            { projectId: project.id, sessionId: session.id },
            "hello",
        );

        assert.ok(captured != null);
        // 走 session 级 global-agent，不是项目专属 customDefinition。
        assert.equal(captured.name, "全局 Agent");
        assert.equal(captured.prompts.persist[0]?.content, "GLOBAL_PROMPT");
    });

    it("T-R2：空续跑 + 已执行 VFS 写后 transcript 顺序不变（无 ops 注入，E-core）", async () => {
        userVfsUnifiedToolTurnFlag.resetForTests();
        userVfsUnifiedToolTurnFlag.refresh(true);

        const ctx = getNovelMasterTestContext();
        const registry = AgentServiceFactory.createRegistry({conn: ctx.conn, state: ctx.state});
        await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_ID);
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const runtime = makeRuntime(ctx, registry);
        // userVfsTurn 已不在 runtime deps 面（VFS 写链路直用），用例内自取服务执行写操作。
        const { userVfsTurn } = ChatServiceFactory.createUserVfsTurnBundle({ conn: ctx.conn });

        unwrap(await ctx.messages.append(session.id, "assistant", TextBlocks.of("模型回复")));
        const originalUser = unwrap(await ctx.messages.append(
            session.id,
            "user",
            TextBlocks.of("用户续跑"),
        ));
        await userVfsTurn.executeOp(
            session.id,
            writeOp("/parity.md", "content"),
        );

        await runUntilRunner(
            runtime,
            { projectId: project.id, sessionId: session.id },
            "",
            { allowResumeWithoutInput: true },
        );

        const listed = outcomeValue(await ctx.messages.listBySession(session.id));
        assert.equal(listed.length, 2);
        assert.equal(listed[0]!.role, "assistant");
        assert.equal(listed[1]!.role, "user");
        assert.equal(
            listed.some(
                (m) => MessageMetadata.read(m.raw)?.kind === "user_vfs_action",
            ),
            false,
        );
        // user ops 拆除：末条 user 原样保留，不再重排、不注入 user_ops 附件
        assert.equal(listed[1]!.id, originalUser.id);
        assert.equal(
            (listed[1]!.attachments ?? []).some((a) => a.source === "user_ops"),
            false,
        );

        userVfsUnifiedToolTurnFlag.resetForTests();
    });

    it("T-R2-cont：visible 末条 user 空续跑不 append 新 user", async () => {
        const ctx = getNovelMasterTestContext();
        const registry = AgentServiceFactory.createRegistry({conn: ctx.conn, state: ctx.state});
        await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_ID);
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));

        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("已有 user")));
        const before = outcomeValue(await ctx.messages.listBySession(session.id));
        assert.equal(before.length, 1);

        const runtime = makeRuntime(ctx, registry);
        await runUntilRunner(
            runtime,
            { projectId: project.id, sessionId: session.id },
            "",
            { allowResumeWithoutInput: true },
        );

        const after = outcomeValue(await ctx.messages.listBySession(session.id));
        assert.equal(after.length, 1);
        const tailText = after[0]!.content.blocks[0];
        assert.equal(tailText?.type === "text" ? tailText.text : "", "已有 user");
    });
});
