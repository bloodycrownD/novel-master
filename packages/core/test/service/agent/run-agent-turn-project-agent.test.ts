import {  unwrap  } from "../../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { Result } from "../../../src/api/common/errors/result.js";
import { AppErrorOps } from "../../../src/api/common/errors/app-error.js";
import {  SerializationDecode  } from "../../../src/api/common/serialization/serialization-decode.js";
import type { ZodType } from "zod";
import { type AgentDefinition } from "@novel-master/core/model/agent"
import { Agent } from "../../../src/api/model/agent/agent.js";
import {  freshCore, registerInternalRow  } from "../../helpers/fresh-core.js";
import type { CoreSet } from "../../../src/api/registry/core-set.port.js";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";
import type { PersistentStateService } from "../../../src/api/service/persistent-state/port/persistent-state.port.js";
import { TdbcTemplate } from "../../../src/internal/infra/tdbc/logic/tdbc-template.js";
import {  agentDefinitionSchema  } from "../../../src/api/model/agent/agent-definition.schema.js";
import {  SqliteProjectRepository  } from "../../../src/internal/domain/repository/project/impl/sqlite-project.repository.js";
import {  type AgentTurnDeps  } from "../../../src/api/service/agent/port/agent-turn.port.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../../helpers/novel-master-fixture.js";

/** decode 已改返回 Result（四期签名）：测试内统一解包——Ok 取 value，Err 抛 error。 */
function decode<T>(raw: unknown, schema: ZodType<T>): T {
    return unwrap(SerializationDecode.decode(raw, schema));
}

/** 幂等覆盖写（旧 upsert 语义）：位置已占转整篇替换——"global-agent" 在跨用例间重种。 */
async function seedGlobalAgent(ctx: ReturnType<typeof getNovelMasterTestContext>, id: string, def: AgentDefinition): Promise<void> {
    const manager = freshCore(ctx.conn).get("agentManager");
    const agent = new Agent(id, "global", null, 0, "", Result.ok(def));
    const seeded = await manager.insert(agent);
    if (!seeded.ok && AppErrorOps.is(seeded.error, "AGENT_DUPLICATE_NAME")) {
        unwrap(await manager.updateByParams({ layer: "global", id }, agent));
    } else {
        unwrap(seeded);
    }
}

novelMasterTestFixture();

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

/** 测试运行时：假件 + 真库上下文；turnService 把它们逐行登记成服务经 CoreContainer 取的行。 */
type ProjectAgentRuntime = {
    readonly conn: TdbcConnection;
    readonly state: PersistentStateService;
    readonly messages: AgentTurnDeps["messages"];
    readonly messageCheckpoint: AgentTurnDeps["messageCheckpointManager"];
    readonly modelRequests: AgentTurnDeps["modelRequests"];
    readonly eventBus: AgentTurnDeps["eventBus"];
    readonly sessions: AgentTurnDeps["sessions"];
};

async function makeRuntime(
    ctx: ReturnType<typeof getNovelMasterTestContext>,
): Promise<ProjectAgentRuntime> {
    return {
        conn: ctx.conn,
        state: ctx.state,
        messages: {
            listBySession: async () => [],
            append: async () => ({ id: "m1", role: "user", content: { blocks: [] } }),
            delete: async () => undefined,
        } as unknown as AgentTurnDeps["messages"],
        messageCheckpoint: {
            capture: async () => Result.ok(undefined),
            release: async () => Result.ok(undefined),
        } as unknown as AgentTurnDeps["messageCheckpointManager"],
        modelRequests: {} as unknown as AgentTurnDeps["modelRequests"],
        eventBus: {} as unknown as AgentTurnDeps["eventBus"],
        sessions: ctx.sessions as unknown as AgentTurnDeps["sessions"],
    };
}

/** di 测试改道：假件逐行登记进一代新登记表（freshCore 每调一次新建一代，register 只盖同名、不清别的行缓存），
 * 再取 agentTurnService 行；服务实现经取值属性从 CoreContainer 取件，假件随行生效。 */
function turnService(runtime: ProjectAgentRuntime) {
    const core = freshCore(runtime.conn);
    registerInternalRow("persistentStateService", runtime.state);
    registerInternalRow("sessionRuntimeService", runtime.sessions as unknown as CoreSet["sessionRuntimeService"]);
    registerInternalRow("messageRuntimeService", runtime.messages as unknown as CoreSet["messageRuntimeService"]);
    registerInternalRow("messageCheckpointManager", runtime.messageCheckpoint as unknown as CoreSet["messageCheckpointManager"]);
    registerInternalRow("modelRequestService", runtime.modelRequests as unknown as CoreSet["modelRequestService"]);
    registerInternalRow("eventBus", runtime.eventBus);
    return core.get("agentTurnService");
}

describe("runAgentTurn project agent config", () => {
    it("项目智能体已下线：custom 配置被忽略，走 session 级 agent", async () => {
        const ctx = getNovelMasterTestContext();
        const core = freshCore(ctx.conn);
        registerInternalRow("persistentStateService", ctx.state);
        await seedGlobalAgent(ctx, "global-agent", decode(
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
        ));
        unwrap(await ctx.state.setCurrentAgentId("global-agent"));
        unwrap(await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_ID));

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        // 旧库残留 custom 配置——runner 应忽略它，走 session 级。
        // 项目智能体服务口已删（裁定一）：setup 直写仓储 JSON 种一行残留配置，断言意图不变（runner 忽略它，走 session 级）。
        await unwrap(await new SqliteProjectRepository(new TdbcTemplate(ctx.conn)).updateById(project.id, { agentConfigJson: JSON.stringify({ mode: "custom", definition: customDefinition }), updatedAtMs: Date.now() }));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "S1" }));
        unwrap(await ctx.sessions.updateByParams({
            id: session.id,
            agentConfig: { agentId: "global-agent" },
        }));

        const runtime = await makeRuntime(ctx);
        let capturedDefinition: AgentDefinition | undefined;

        try {
            unwrap(await turnService(runtime).run(
                { projectId: project.id, sessionId: session.id },
                "hello",
                {
                    onAfterResolveModel: async (resolveCtx) => {
                        capturedDefinition = resolveCtx.definition;
                    },
                },
            ));
        } catch {
            // runner deps stubbed; onAfterResolveModel runs before runner
        }

        assert.ok(capturedDefinition != null);
        // 走 session 级 global-agent，不是项目专属 customDefinition。
        assert.equal(capturedDefinition.name, "全局 Agent");
        assert.equal(
            capturedDefinition.prompts.persist[0]?.content,
            "GLOBAL_PROMPT",
        );
    });

    it("T-R4：scope.sessionId 透传到 resolver；session-bind 覆盖 workspace 全局", async () => {
        const ctx = getNovelMasterTestContext();
        const core = freshCore(ctx.conn);
        registerInternalRow("persistentStateService", ctx.state);
        // workspace 全局 agent
        await seedGlobalAgent(ctx, "global-agent", decode(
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
        ));
        unwrap(await ctx.state.setCurrentAgentId("global-agent"));
        unwrap(await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_ID));

        // 会话绑定的另一个 agent（v2：不再回退 workspace，给个 model pin）
        await seedGlobalAgent(ctx, "session-bind-agent", decode(
            {
                schemaVersion: 1,
                name: "会话绑定 Agent",
                prompts: {
                    persist: {
                        sys: { type: "text", role: "user", content: "SESSION_BIND_PROMPT" },
                    },
                    dynamic: {},
                },
                model: TEST_SAVED_MODEL_ID,
            },
            agentDefinitionSchema,
        ));

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "S1" }));
        unwrap(await ctx.sessions.updateByParams({
            id: session.id,
            agentConfig: { agentId: "session-bind-agent" },
        }));

        const runtime = await makeRuntime(ctx);
        let capturedDefinition: AgentDefinition | undefined;
        let capturedModel: string | undefined;
        try {
            unwrap(await turnService(runtime).run(
                { projectId: project.id, sessionId: session.id },
                "hello",
                {
                    onAfterResolveModel: async (resolveCtx) => {
                        capturedDefinition = resolveCtx.definition;
                        capturedModel = resolveCtx.savedModelId;
                    },
                },
            ));
        } catch {
            // runner deps stubbed; onAfterResolveModel runs before runner
        }

        // 透传 sessionId 后 resolver 走 session 分支，拿到 bind agent 的 definition。
        assert.ok(capturedDefinition != null);
        assert.equal(capturedDefinition.name, "会话绑定 Agent");
        assert.equal(
            capturedDefinition.prompts.persist[0]?.content,
            "SESSION_BIND_PROMPT",
        );
        // v2：session-bind agent 自带 model pin，不再回退 workspace。
        assert.equal(capturedModel, TEST_SAVED_MODEL_ID);
    });
});
