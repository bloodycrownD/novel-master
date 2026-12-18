import {  unwrap, rejectsErr  } from "../../helpers/result-unwrap.js";
import {  Result  } from "../../../src/api/common/errors/result.js";
import assert from "node:assert/strict";

// PersistentState.setCurrentModelId 会校验 UUID，测试里统一用这个常量。
const TEST_SAVED_MODEL_A = "11111111-1111-4111-8111-111111111111";
import {  describe, it  } from "node:test";
import {  SerializationDecode  } from "../../../src/api/common/serialization/serialization-decode.js";
import {  agentDefinitionSchema  } from "../../../src/internal/domain/model/agent/agent-definition.schema.js";
import { AppErrorOps } from "@novel-master/core/common";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../../helpers/novel-master-fixture.js";
import {  freshCore, registerInternalRow  } from "../../helpers/fresh-core.js";
import {  GENERAL_AGENT_ID  } from "../../../src/api/model/agent/general-agent.js";
import type { PersistentStateService } from "../../../src/api/service/persistent-state/port/persistent-state.port.js";
import type { AgentRegistryService } from "../../../src/api/service/agent/port/agent-registry.port.js";

novelMasterTestFixture();

function def(name: string) {
    // 四期签名：decode 失败沿 Result.err 回传——upsert 需要裸定义，这里解包。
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

describe("SessionService agent config（v2，T-S3）", () => {
    it("create 复制 workspace 当前 agentId + modelId 到新会话", async () => {
        const ctx = getNovelMasterTestContext();
        unwrap(await ctx.agentRegistry.upsert("ws-agent", def("ws-agent")));
        unwrap(await ctx.state.setCurrentAgentId("ws-agent"));
        unwrap(await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_A));

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "copy-ws" }));

        const config = unwrap(await ctx.sessions.getSessionAgentConfig(session.id));
        assert.deepEqual(config, { agentId: "ws-agent", modelId: TEST_SAVED_MODEL_A });
    });

    it("create workspace 无 modelId 时只写 agentId", async () => {
        const ctx = getNovelMasterTestContext();
        unwrap(await ctx.agentRegistry.upsert("ws-agent-2", def("ws-agent-2")));
        unwrap(await ctx.state.setCurrentAgentId("ws-agent-2"));
        unwrap(await ctx.state.resetCurrentModelId());

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "no-model" }));

        const config = unwrap(await ctx.sessions.getSessionAgentConfig(session.id));
        assert.deepEqual(config, { agentId: "ws-agent-2" });
    });

    it("create workspace agentId 缺失时回落 registry 首项（general 固定排首位，T-AG2）", async () => {
        const ctx = getNovelMasterTestContext();
        unwrap(await ctx.agentRegistry.upsert("alpha", def("alpha")));
        unwrap(await ctx.agentRegistry.upsert("beta", def("beta")));
        // 生产由启动段补种 general.yaml（general 缺失时首轮即被补回），测试库不走
        // 启动段——这里种上 general 复现补种后的前置（回落目标 = general 的前提）。
        unwrap(await ctx.agentRegistry.upsert(GENERAL_AGENT_ID, def(GENERAL_AGENT_ID)));
        unwrap(await ctx.state.resetCurrentAgentId());
        unwrap(await ctx.state.resetCurrentModelId());

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "fallback-registry" }));

        const config = unwrap(await ctx.sessions.getSessionAgentConfig(session.id));
        // spec §3.4 拍板：general 落文件且 listAgentIds 固定排首位，空值回落目标
        // 自本次起固定为 general（即使存在其他真实 agent）——回落目标变化属有意拍板。
        assert.equal(config.agentId, "general");
        assert.equal(config.modelId, undefined);
    });

    it("create workspace 与 registry 均空时抛 INVALID_ARGUMENT", async () => {
        const ctx = getNovelMasterTestContext();
        unwrap(await ctx.state.resetCurrentAgentId());
        // registry 在 shared DB 中可能已有别的 agent，但 workspace 指针清空后
        // 若 registry 列表为空才会抛。这里改用一个隔离检查：mock 一个空 registry。
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));

        // 直接验证空 registry + 空 state 的 service 行为：
        // di 测试改道（对象装配方案「测试」节）：DefaultSessionService 是逐方法转调
        // sessionManager 行的门面，构造注入面退役——空 state / 空 registry 假件改经
        // 登记行换装（register 只盖同名），取行后调 create。
        const emptyState = {
            getCurrentAgentId: async () => Result.ok(undefined as string | undefined),
            getCurrentModelId: async () => Result.ok(undefined as string | undefined),
        };
        const emptyRegistry = { listAgentIds: async () => [] as readonly string[] };
        // 装一代后在同一代登记假件再取行（freshCore 会清条目，先装代后 register）。
        const core = freshCore(ctx.conn);
        registerInternalRow("persistentStateService", emptyState as unknown as PersistentStateService);
        registerInternalRow("agentRegistryManager", emptyRegistry as unknown as AgentRegistryService);
        try {
            const svc = core.get("sessionRuntimeService");
            await rejectsErr(
                () => svc.create(project.id, { title: "should-fail" }),
                (error: unknown) =>
                    AppErrorOps.is(error, "CHAT_INVALID_ARGUMENT"),
            );
        } finally {
            // 还原夹具形态的一代：清掉本用例换装的 state / agentRegistry 假件条目，
            // 后续不换代的用例（ctx.* 直用）不被本用例的假件泄漏污染。
            freshCore(ctx.conn);
        }
    });

    it("set 整份覆盖：切 agent 时由调用方带上要保留的 modelId", async () => {
        const ctx = getNovelMasterTestContext();
        unwrap(await ctx.agentRegistry.upsert("seed", def("seed")));
        unwrap(await ctx.state.setCurrentAgentId("seed"));
        unwrap(await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_A));

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "only-agent" }));

        // 写口是整份覆盖：切 agent 时由调用方带上要保留的 modelId
        const before = unwrap(await ctx.sessions.getSessionAgentConfig(session.id));
        assert.equal(before.modelId, TEST_SAVED_MODEL_A);

        const after = unwrap(await ctx.sessions.setSessionAgentConfig(session.id, {
            agentId: "switched-agent",
            modelId: TEST_SAVED_MODEL_A,
        }));
        assert.deepEqual(after, {
            agentId: "switched-agent",
            modelId: TEST_SAVED_MODEL_A,
        });

        const loaded = unwrap(await ctx.sessions.getSessionAgentConfig(session.id));
        assert.deepEqual(loaded, {
            agentId: "switched-agent",
            modelId: TEST_SAVED_MODEL_A,
        });
    });

    it("set 整份覆盖：切 model 时由调用方带上当前 agentId", async () => {
        const ctx = getNovelMasterTestContext();
        unwrap(await ctx.agentRegistry.upsert("seed", def("seed")));
        unwrap(await ctx.state.setCurrentAgentId("seed"));

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "only-model" }));

        const after = unwrap(await ctx.sessions.setSessionAgentConfig(session.id, {
            agentId: "seed",
            modelId: TEST_SAVED_MODEL_A,
        }));
        assert.deepEqual(after, {
            agentId: "seed",
            modelId: TEST_SAVED_MODEL_A,
        });

        const loaded = unwrap(await ctx.sessions.getSessionAgentConfig(session.id));
        assert.deepEqual(loaded, {
            agentId: "seed",
            modelId: TEST_SAVED_MODEL_A,
        });
    });

    it("set 整份覆盖：不带 modelId 即清除会话级 model 覆盖", async () => {
        const ctx = getNovelMasterTestContext();
        unwrap(await ctx.agentRegistry.upsert("seed", def("seed")));
        unwrap(await ctx.state.setCurrentAgentId("seed"));
        unwrap(await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_A));

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "clear-model" }));

        const before = unwrap(await ctx.sessions.getSessionAgentConfig(session.id));
        assert.equal(before.modelId, TEST_SAVED_MODEL_A);

        const after = unwrap(await ctx.sessions.setSessionAgentConfig(session.id, {
            agentId: "seed",
        }));
        assert.deepEqual(after, { agentId: "seed" });

        const loaded = unwrap(await ctx.sessions.getSessionAgentConfig(session.id));
        assert.deepEqual(loaded, { agentId: "seed" });
    });

    it("set 整份覆盖：非法 modelId 被 schema 拒绝", async () => {
        const ctx = getNovelMasterTestContext();
        unwrap(await ctx.agentRegistry.upsert("seed", def("seed")));
        unwrap(await ctx.state.setCurrentAgentId("seed"));

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "reject-empty" }));

        // 空串 modelId 不满足 min(1)，会被 schema 拒绝；校验失败沿 Result.err 回传，不再 throw。
        const rejectResult = await ctx.sessions.setSessionAgentConfig(session.id, {
            agentId: "seed",
            modelId: "",
        });
        assert.ok(!rejectResult.ok);
        if (!rejectResult.ok) {
            assert.equal(rejectResult.error.name, "CONFIG_DECODE_INVALID_SCHEMA");
        }
    });

    it("getSessionAgentConfig 列 NULL 返回 CHAT_INVALID_ARGUMENT", async () => {
        const ctx = getNovelMasterTestContext();
        unwrap(await ctx.agentRegistry.upsert("seed", def("seed")));
        unwrap(await ctx.state.setCurrentAgentId("seed"));

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "null-column" }));

        // 直接把列改回 NULL 模拟未迁移的老数据（仓储 setSessionAgentConfig 已并进 update，这里直改列）
        await ctx.conn.execute("UPDATE chat_session SET agent_config_json = NULL WHERE id = ?", [session.id]);

        // 列 NULL 视为已知失败走 Result.err（七期：`CHAT_INVALID_ARGUMENT` 迁返回值通道）。
        await rejectsErr(
            () => ctx.sessions.getSessionAgentConfig(session.id),
            (error: unknown) =>
                AppErrorOps.is(error, "CHAT_INVALID_ARGUMENT"),
        );
    });

    it("copy 继承源 session 的 agent_config_json", async () => {
        const ctx = getNovelMasterTestContext();
        unwrap(await ctx.agentRegistry.upsert("seed", def("seed")));
        unwrap(await ctx.state.setCurrentAgentId("seed"));
        unwrap(await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_A));

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const source = unwrap(await ctx.sessions.create(project.id, { title: "copy-source" }));

        // 改一下源配置，区别于 workspace 初始值
        unwrap(await ctx.sessions.setSessionAgentConfig(source.id, {
            agentId: "copied-agent",
            modelId: "copied-model",
        }));

        const copy = unwrap(await ctx.sessions.copy(source.id));
        const sourceConfig = unwrap(await ctx.sessions.getSessionAgentConfig(source.id));
        const copyConfig = unwrap(await ctx.sessions.getSessionAgentConfig(copy.id));

        // 源不变
        assert.deepEqual(sourceConfig, {
            agentId: "copied-agent",
            modelId: "copied-model",
        });
        // 副本继承源
        assert.deepEqual(copyConfig, {
            agentId: "copied-agent",
            modelId: "copied-model",
        });
    });

    it("setSessionAgentConfig 更新 updated_at_ms", async () => {
        const ctx = getNovelMasterTestContext();
        unwrap(await ctx.agentRegistry.upsert("seed", def("seed")));
        unwrap(await ctx.state.setCurrentAgentId("seed"));

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "ts-bump" }));

        const before = unwrap(await ctx.sessions.get(session.id));
        await new Promise((r) => setTimeout(r, 5));
        unwrap(await ctx.sessions.setSessionAgentConfig(session.id, {
            agentId: "a",
        }));
        const after = unwrap(await ctx.sessions.get(session.id));
        assert.ok(after.updatedAtMs > before.updatedAtMs);
    });

    it("不存在的会话 getSessionAgentConfig 抛 NOT_FOUND", async () => {
        const ctx = getNovelMasterTestContext();
        await rejectsErr(
            () => ctx.sessions.getSessionAgentConfig("nope-not-exist"),
            (error: unknown) =>
                AppErrorOps.is(error, "CHAT_NOT_FOUND"),
        );
    });
});
