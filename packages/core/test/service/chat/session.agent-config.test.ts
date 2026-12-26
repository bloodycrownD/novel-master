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

/** 原 getSessionAgentConfig 服务方法已退役：读经 queryById → Session.agentConfig（列 NULL 映射为 null）。 */
async function readAgentConfig(sessionId: string) {
    const session = unwrap(await getNovelMasterTestContext().sessions.queryById(sessionId));
    return session?.agentConfig ?? null;
}

/** 原 setSessionAgentConfig 服务方法已退役：写经 updateByParams({ id, agentConfig })（整体覆盖、bump updated_at）。 */
async function writeAgentConfig(sessionId: string, config: { agentId: string; modelId?: string }): Promise<void> {
    unwrap(await getNovelMasterTestContext().sessions.updateByParams({ id: sessionId, agentConfig: config }));
}

describe("SessionService agent config（v2，T-S3）", () => {
    it("create 复制 workspace 当前 agentId + modelId 到新会话", async () => {
        const ctx = getNovelMasterTestContext();
        await seedGlobalAgent("ws-agent", "ws-agent");
        unwrap(await ctx.state.setCurrentAgentId("ws-agent"));
        unwrap(await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_A));

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "copy-ws" }));

        const config = await readAgentConfig(session.id);
        assert.deepEqual(config, { agentId: "ws-agent", modelId: TEST_SAVED_MODEL_A });
    });

    it("create workspace 无 modelId 时只写 agentId", async () => {
        const ctx = getNovelMasterTestContext();
        await seedGlobalAgent("ws-agent-2", "ws-agent-2");
        unwrap(await ctx.state.setCurrentAgentId("ws-agent-2"));
        unwrap(await ctx.state.resetCurrentModelId());

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "no-model" }));

        const config = await readAgentConfig(session.id);
        assert.deepEqual(config, { agentId: "ws-agent-2" });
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

        const config = await readAgentConfig(session.id);
        // 现行契约：指针空时显式查 general（项目层 → 全局层），回落目标固定为 general
        //（即使存在其他真实 agent）——回落目标变化属有意拍板。
        assert.equal(config?.agentId, "general");
        assert.equal(config?.modelId, undefined);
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

    it("set 整份覆盖：切 agent 时由调用方带上要保留的 modelId", async () => {
        const ctx = getNovelMasterTestContext();
        await seedGlobalAgent("seed", "seed");
        unwrap(await ctx.state.setCurrentAgentId("seed"));
        unwrap(await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_A));

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "only-agent" }));

        // 写口是整份覆盖：切 agent 时由调用方带上要保留的 modelId
        const before = await readAgentConfig(session.id);
        assert.equal(before?.modelId, TEST_SAVED_MODEL_A);

        await writeAgentConfig(session.id, {
            agentId: "switched-agent",
            modelId: TEST_SAVED_MODEL_A,
        });

        const after = await readAgentConfig(session.id);
        assert.deepEqual(after, {
            agentId: "switched-agent",
            modelId: TEST_SAVED_MODEL_A,
        });
    });

    it("set 整份覆盖：切 model 时由调用方带上当前 agentId", async () => {
        const ctx = getNovelMasterTestContext();
        await seedGlobalAgent("seed", "seed");
        unwrap(await ctx.state.setCurrentAgentId("seed"));

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "only-model" }));

        await writeAgentConfig(session.id, {
            agentId: "seed",
            modelId: TEST_SAVED_MODEL_A,
        });

        const after = await readAgentConfig(session.id);
        assert.deepEqual(after, {
            agentId: "seed",
            modelId: TEST_SAVED_MODEL_A,
        });

        const loaded = await readAgentConfig(session.id);
        assert.deepEqual(loaded, {
            agentId: "seed",
            modelId: TEST_SAVED_MODEL_A,
        });
    });

    it("set 整份覆盖：不带 modelId 即清除会话级 model 覆盖", async () => {
        const ctx = getNovelMasterTestContext();
        await seedGlobalAgent("seed", "seed");
        unwrap(await ctx.state.setCurrentAgentId("seed"));
        unwrap(await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_A));

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "clear-model" }));

        const before = await readAgentConfig(session.id);
        assert.equal(before?.modelId, TEST_SAVED_MODEL_A);

        await writeAgentConfig(session.id, { agentId: "seed" });

        const after = await readAgentConfig(session.id);
        assert.deepEqual(after, { agentId: "seed" });

        const loaded = await readAgentConfig(session.id);
        assert.deepEqual(loaded, { agentId: "seed" });
    });

    it("agent_config_json 列 NULL 映射为 agentConfig null（兼容未迁移老数据）", async () => {
        const ctx = getNovelMasterTestContext();
        await seedGlobalAgent("seed", "seed");
        unwrap(await ctx.state.setCurrentAgentId("seed"));

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "null-column" }));

        // 直接把列改回 NULL 模拟未迁移的老数据（现行仓储行映射把 NULL 归一为空配置，
        // 不再报错；原 getSessionAgentConfig 的 CHAT_INVALID_ARGUMENT 通道随方法退役）。
        await ctx.conn.execute("UPDATE chat_session SET agent_config_json = NULL WHERE id = ?", [session.id]);

        const config = await readAgentConfig(session.id);
        assert.equal(config, null);
    });

    it("copy 占位继承源 session 的 agent_config_json", async () => {
        const ctx = getNovelMasterTestContext();
        await seedGlobalAgent("seed", "seed");
        unwrap(await ctx.state.setCurrentAgentId("seed"));
        unwrap(await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_A));

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const source = unwrap(await ctx.sessions.create(project.id, { title: "copy-source" }));

        // 改一下源配置，区别于 workspace 初始值
        await writeAgentConfig(source.id, {
            agentId: "copied-agent",
            modelId: "copied-model",
        });

        // 现行 copy 是异步占位 + 后台搬运：占位会话落库时即继承源的 agent_config_json
        //（见 session.manager.copy），故读占位的绑定即得继承结果。
        const copy = unwrap(await ctx.sessions.copy(source.id));
        const sourceConfig = await readAgentConfig(source.id);
        const copyConfig = await readAgentConfig(copy.id);

        // 源不变
        assert.deepEqual(sourceConfig, {
            agentId: "copied-agent",
            modelId: "copied-model",
        });
        // 占位继承源
        assert.deepEqual(copyConfig, {
            agentId: "copied-agent",
            modelId: "copied-model",
        });
    });

    it("updateByParams 写 agentConfig 更新 updated_at_ms", async () => {
        const ctx = getNovelMasterTestContext();
        await seedGlobalAgent("seed", "seed");
        unwrap(await ctx.state.setCurrentAgentId("seed"));

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "ts-bump" }));

        const before = unwrap(await ctx.sessions.queryById(session.id));
        await new Promise((r) => setTimeout(r, 5));
        await writeAgentConfig(session.id, { agentId: "a" });
        const after = unwrap(await ctx.sessions.queryById(session.id));
        assert.ok(before != null && after != null && after.updatedAtMs > before.updatedAtMs);
    });
});