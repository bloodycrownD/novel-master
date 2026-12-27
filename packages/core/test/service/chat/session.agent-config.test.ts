import {  unwrap, rejectsErr  } from "../../helpers/result-unwrap.js";
import {  Result  } from "../../../src/api/common/errors/result.js";
import assert from "node:assert/strict";

// PersistentState.setCurrentModelId 会校验 UUID，测试里统一用这个常量。
const TEST_SAVED_MODEL_A = "11111111-1111-4111-8111-111111111111";
import {  describe, it  } from "node:test";
import {  SerializationDecode  } from "../../../src/api/common/serialization/serialization-decode.js";
import {  agentDefinitionSchema  } from "../../../src/api/model/agent/agent-definition.schema.js";
import { AppErrorOps } from "@novel-master/core/common";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../../helpers/novel-master-fixture.js";
import {  freshCore, registerInternalRow  } from "../../helpers/fresh-core.js";
import {  GENERAL_AGENT_ID  } from "../../../src/api/model/agent/general-agent.js";
import { Agent } from "../../../src/api/model/agent/agent.js";
import type { CoreSet } from "../../../src/api/registry/core-set.port.js";

novelMasterTestFixture();

function def(name: string) {
    // 四期签名：decode 失败沿 Result.err 回传——这里解包。
    return unwrap(
        SerializationDecode.decode(
            {
                schemaVersion: 1,
                name,
                prompts: { persist: {}, dynamic: {} },
            },
            agentDefinitionSchema,
        ),
    );
}

/** 原 ctx.agentRegistry.upsert 已退役：现行写入口是 agentService.insert（收 Agent 实体）。
 * 重名门按位置拦截，共享库跨用例复用，故先查后插、已存在即跳过（保持原 upsert 的幂等语义）。 */
async function seedGlobalAgent(id: string, name: string): Promise<void> {
    const ctx = getNovelMasterTestContext();
    const existing = unwrap(await ctx.agentService.queryAgentFromGlobal(id));
    if (existing != null) return;
    unwrap(await ctx.agentService.insert(new Agent(id, "global", null, 0, "", Result.ok(def(name)))));
}

/** 读会话行上的智能体绑定（旧 agentConfig 嵌套形状已摊平成会话行 agentId / modelId 两列；
 * 旧 getSessionAgentConfig 服务方法随之退役，读经 queryById 直取两字段）。 */
async function readBinding(sessionId: string): Promise<{ agentId: string | null; modelId: string | null }> {
    const session = unwrap(await getNovelMasterTestContext().sessions.queryById(sessionId));
    return { agentId: session?.agentId ?? null, modelId: session?.modelId ?? null };
}

/** 写会话绑定：updateByParams 的 agentId / modelId 字段「给了才改、传 null 清空」。 */
async function bindSession(sessionId: string, changes: { agentId?: string | null; modelId?: string | null }): Promise<void> {
    unwrap(await getNovelMasterTestContext().sessions.updateByParams({ id: sessionId, ...changes }));
}

describe("SessionService 会话智能体绑定（agentId / modelId 列，T-S3）", () => {
    it("create 复制 workspace 当前 agentId + modelId 到新会话", async () => {
        const ctx = getNovelMasterTestContext();
        await seedGlobalAgent("ws-agent", "ws-agent");
        unwrap(await ctx.state.setCurrentAgentId("ws-agent"));
        unwrap(await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_A));

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "copy-ws" }));

        const binding = await readBinding(session.id);
        assert.deepEqual(binding, { agentId: "ws-agent", modelId: TEST_SAVED_MODEL_A });
    });

    it("create workspace 无 modelId 时只写 agentId", async () => {
        const ctx = getNovelMasterTestContext();
        await seedGlobalAgent("ws-agent-2", "ws-agent-2");
        unwrap(await ctx.state.setCurrentAgentId("ws-agent-2"));
        unwrap(await ctx.state.resetCurrentModelId());

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "no-model" }));

        const binding = await readBinding(session.id);
        assert.deepEqual(binding, { agentId: "ws-agent-2", modelId: null });
    });

    it("create workspace agentId 缺失时回落 general（现行显式查 general，T-AG2）", async () => {
        const ctx = getNovelMasterTestContext();
        await seedGlobalAgent("alpha", "alpha");
        await seedGlobalAgent("beta", "beta");
        // 生产由启动段补种 general.yaml（general 缺失时首轮即被补回），测试库不走
        // 启动段——这里种上 general 复现补种后的前置（回落目标 = general 的前提）。
        await seedGlobalAgent(GENERAL_AGENT_ID, GENERAL_AGENT_ID);
        // 原 resetCurrentAgentId 已退役：现行清指针走 setCurrentAgentId("")，manager 以
        // agentId === "" 判定「未配置」从而触发回落（读口 getCurrentAgentId 返回空串）。
        unwrap(await ctx.state.setCurrentAgentId(""));
        unwrap(await ctx.state.resetCurrentModelId());

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "fallback-general" }));

        const binding = await readBinding(session.id);
        // 现行契约：指针空时显式查 general（项目层 → 全局层），回落目标固定为 general
        //（即使存在其他真实 agent）——回落目标变化属有意拍板。
        assert.equal(binding.agentId, "general");
        assert.equal(binding.modelId, null);
    });

    it("create workspace 与 agent 库均空时抛 INVALID_ARGUMENT", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));

        // 直接验证空指针 + 空 agent 库的 service 行为：
        // di 测试改道（对象装配方案「测试」节）：DefaultSessionRuntimeService 是逐方法转调
        // sessionManager 行的门面——空 state / 空 agent 库假件改经登记行换装（register 只盖
        // 同名），取行后调 create。现行 session.manager 读 persistentStateRepository +
        // agentManager 行（旧 persistentStateService / agentRegistryManager 行已退役）。
        const emptyState = {
            getCurrentAgentId: async () => Result.ok(undefined as string | undefined),
            getCurrentModelId: async () => Result.ok(undefined as string | undefined),
        };
        const emptyAgentManager = {
            queryAgentFromProject: async () => Result.ok(null),
            queryAgentFromGlobal: async () => Result.ok(null),
        };
        // 装一代后在同一代登记假件再取行（freshCore 会清条目，先装代后 register）。
        const core = freshCore(ctx.conn);
        registerInternalRow("persistentStateRepository", emptyState as unknown as CoreSet["persistentStateRepository"]);
        registerInternalRow("agentManager", emptyAgentManager as unknown as CoreSet["agentManager"]);
        try {
            const svc = core.get("sessionRuntimeService");
            await rejectsErr(
                () => svc.create(project.id, { title: "should-fail" }),
                (error: unknown) =>
                    AppErrorOps.is(error, "CHAT_INVALID_ARGUMENT"),
            );
        } finally {
            // 还原夹具形态的一代：清掉本用例换装的 state / agentManager 假件条目，
            // 后续不换代的用例（ctx.* 直用）不被本用例的假件泄漏污染。
            freshCore(ctx.conn);
        }
    });

    // 旧「set 整份覆盖」契约已退役：agentId / modelId 两列各自独立（updateByParams
    // 「给了才改、传 null 清空」），切 agent 不再要求调用方整份带上 modelId。

    it("切 agent 只动 agentId，modelId 原样保留", async () => {
        const ctx = getNovelMasterTestContext();
        await seedGlobalAgent("seed", "seed");
        await seedGlobalAgent("switched-agent", "switched-agent");
        unwrap(await ctx.state.setCurrentAgentId("seed"));
        unwrap(await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_A));

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "only-agent" }));

        await bindSession(session.id, { agentId: "switched-agent" });

        assert.deepEqual(await readBinding(session.id), {
            agentId: "switched-agent",
            modelId: TEST_SAVED_MODEL_A,
        });
    });

    it("改 model 只动 modelId，agentId 原样保留", async () => {
        const ctx = getNovelMasterTestContext();
        await seedGlobalAgent("seed", "seed");
        unwrap(await ctx.state.setCurrentAgentId("seed"));

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "only-model" }));

        await bindSession(session.id, { agentId: "seed", modelId: TEST_SAVED_MODEL_A });
        await bindSession(session.id, { modelId: "22222222-2222-4222-8222-222222222222" });

        assert.deepEqual(await readBinding(session.id), {
            agentId: "seed",
            modelId: "22222222-2222-4222-8222-222222222222",
        });
    });

    it("modelId 传 null 清除会话级 model 覆盖", async () => {
        const ctx = getNovelMasterTestContext();
        await seedGlobalAgent("seed", "seed");
        unwrap(await ctx.state.setCurrentAgentId("seed"));
        unwrap(await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_A));

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "clear-model" }));

        assert.equal((await readBinding(session.id)).modelId, TEST_SAVED_MODEL_A);

        await bindSession(session.id, { modelId: null });

        assert.deepEqual(await readBinding(session.id), { agentId: "seed", modelId: null });
    });

    it("updateByParams 写绑定更新 updated_at_ms", async () => {
        const ctx = getNovelMasterTestContext();
        await seedGlobalAgent("seed", "seed");
        unwrap(await ctx.state.setCurrentAgentId("seed"));

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "ts-bump" }));

        const before = unwrap(await ctx.sessions.queryById(session.id));
        await new Promise((r) => setTimeout(r, 5));
        await bindSession(session.id, { agentId: "a" });
        const after = unwrap(await ctx.sessions.queryById(session.id));
        assert.ok(before != null && after != null && after.updatedAtMs > before.updatedAtMs);
    });

    // 「agent_config_json 列 NULL 映射」已删：agent_config_json 列已随形状摊平删除
    //（chat-session-split-agent-model-v1 迁移），绑定即 agentId / modelId 两列本身。
    // 「copy 占位继承源 session 的 agent_config_json」已删：复制会话已整体移除
    //（3d53b8252，分叉是唯一派生入口），分叉继承绑定由 SessionManager.fork 用例守着
    //（fork 出的会话 new Session(projectId, title, null, source.agentId, source.modelId)）。
});
