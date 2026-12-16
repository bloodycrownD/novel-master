import {  unwrap  } from "../../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  SerializationDecode  } from "../../../src/api/common/serialization/decode.js";
import type { ZodType } from "zod";
import { type AgentDefinition } from "@novel-master/core/model/agent"
import {  freshCore  } from "../../helpers/fresh-core.js";
import type { CoreSet } from "../../../src/api/registry/core-set.port.js";
import {  agentDefinitionSchema  } from "../../../src/internal/domain/model/agent/agent-definition.schema.js";
import {  SqliteProjectRepository  } from "../../../src/internal/domain/repository/project/impl/sqlite-project.repository.js";
import {  type AgentTurnDeps  } from "../../../src/api/service/agent/port/agent-turn.port.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../../helpers/novel-master-fixture.js";

/** decode 已改返回 Result（四期签名）：测试内统一解包——Ok 取 value，Err 抛 error。 */
function decode<T>(raw: unknown, schema: ZodType<T>): T {
    return unwrap(SerializationDecode.decode(raw, schema));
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

async function makeRuntime(
    ctx: ReturnType<typeof getNovelMasterTestContext>,
): Promise<AgentTurnDeps> {
    return {
        // §4.2 AgentTurnDeps 重塑：conn/state 进装配参数；agentRegistry / sessionKkv /
        // workplace / savedModelRepo 由服务构造期自建——定义种子经测试里的真 registry
        // upsert（与服务内部管理器同一套文件仓储），runner 期失败照旧被 catch 吞掉。
        conn: ctx.conn,
        state: ctx.state,
        messages: {
            listBySession: async () => [],
            append: async () => ({ id: "m1", role: "user", content: { blocks: [] } }),
            delete: async () => undefined,
        } as unknown as AgentTurnDeps["messages"],
        messageCheckpoint: {
            capture: async () => undefined,
            release: async () => undefined,
            backfillMissingBaselines: async () => undefined,
        } as unknown as AgentTurnDeps["messageCheckpoint"],
        vfs: () => ctx.sessionVfs("", ""),
        modelRequests: {} as unknown as AgentTurnDeps["modelRequests"],
        eventBus: {} as unknown as AgentTurnDeps["eventBus"],
        compactionConditionEvaluator:
            undefined as unknown as AgentTurnDeps["compactionConditionEvaluator"],
        sessions: ctx.sessions as unknown as AgentTurnDeps["sessions"],
    };
}

/** di 测试改道（对象装配方案「测试」节·拍板⑪）：原 turnService(runtime) 的假件逐行登记进
 * 一代新登记表（freshCore 每调一次新建一代，register 只盖同名、不清别的行缓存），再取 agentTurn 行；
 * 服务实现经取值属性从 CoreContainer 取件，假件随行生效。可选件（preferences / mcp /
 * streamRegistry / skills）只在测试给了假件时登记——与「未注入」旧口径同形。 */
function turnService(runtime: AgentTurnDeps) {
    const core = freshCore(runtime.conn);
    core.register("state", runtime.state as unknown as CoreSet["persistentStateService"]);
    core.register("sessions", runtime.sessionRuntimeService as unknown as CoreSet["sessionRuntimeService"]);
    core.register("messages", runtime.messageRuntimeService as unknown as CoreSet["messageRuntimeService"]);
    core.register("messageCheckpoint", runtime.messageCheckpoint as unknown as CoreSet["messageCheckpoint"]);
    core.register("modelRequests", runtime.modelRequestService as unknown as CoreSet["modelRequestService"]);
    core.register("eventBus", runtime.eventBus as unknown as CoreSet["eventBus"]);
    if (runtime.persistentPreferences != null) core.register("preferences", runtime.persistentPreferences as unknown as CoreSet["persistentPreferences"]);
    if (runtime.compactionConditionEvaluator != null) core.register("compactionConditions", runtime.compactionConditionEvaluator as unknown as CoreSet["compactionConditionsService"]);
    if (runtime.mcpRuntime != null) core.register("mcp", runtime.mcpRuntime as unknown as CoreSet["mcpRuntime"]);
    if (runtime.streamRegistry != null) core.register("agentTurnExtras", { streamRegistry: runtime.streamRegistry } as unknown as CoreSet["agentTurnExtras"]);
    if (runtime.skillsService != null) core.register("skills", runtime.skills() as unknown as CoreSet["skillsService"]);
    core.register("vfs", runtime.vfs as unknown as CoreSet["vfs"]);
    return core.get("agentTurnService");
}

describe("runAgentTurn project agent config", () => {
    it("项目智能体已下线：custom 配置被忽略，走 session 级 agent", async () => {
        const ctx = getNovelMasterTestContext();
        const core = freshCore(ctx.conn);
        core.register("state", ctx.state);
        const registry = core.get("agentRegistryManager");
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
        // 旧库残留 custom 配置——runner 应忽略它，走 session 级。
        // 项目智能体服务口已删（裁定一）：setup 直写仓储 JSON 种一行残留配置，断言意图不变（runner 忽略它，走 session 级）。
        await new SqliteProjectRepository(ctx.conn).updateAgentConfig(project.id, JSON.stringify({ mode: "custom", definition: customDefinition }), Date.now());
        const session = unwrap(await ctx.sessions.create(project.id, "S1"));
        unwrap(await ctx.sessions.updateSessionAgentConfig(session.id, {
            agentId: "global-agent",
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
        core.register("state", ctx.state);
        const registry = core.get("agentRegistryManager");
        // workspace 全局 agent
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

        // 会话绑定的另一个 agent（v2：不再回退 workspace，给个 model pin）
        await registry.upsert(
            "session-bind-agent",
            decode(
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
            ),
        );

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, "S1"));
        unwrap(await ctx.sessions.updateSessionAgentConfig(session.id, {
            agentId: "session-bind-agent",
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
