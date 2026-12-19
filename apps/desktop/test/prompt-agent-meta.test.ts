import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { coreT } from "../shared/logic/core-i18n.js";
import { Projects } from "../src/main/ipc/handlers/projects.js";
import { Sessions } from "../src/main/ipc/handlers/sessions.js";
import { Prompt } from "../src/main/ipc/handlers/prompt.js";
import { Providers } from "../src/main/ipc/handlers/providers.js";
import { Agent } from "../src/main/ipc/handlers/agent.js";
import { AgentRegistry } from "../src/main/ipc/handlers/agent-registry.js";
import { DesktopRuntimeSingleton } from "../src/main/runtime/desktop-runtime-singleton.js";
import {
    setupDesktopDbTestEnv,
    teardownDesktopDbTestEnv,
} from "./desktop-db-test-env.js";

/**
 * Prompt.agentMeta（展示层结构化三态）：存在（modelDisabled=false）/ 已关闭
 * （modelDisabled=true）/ 不存在（占位 label + modelDisabled=true）/ 未绑
 * （未选择 label、不带 modelDisabled）。
 *
 * R16 把解析链（resolve + AGENT_RUN_RESOLVE_KEYS 归一 + 模型三态标签 +
 * modelSource）单源到核心 resolveSessionAgentMeta，desktop handler 只剩 DTO
 * 映射——原 module-hook stub 形态（按旧 handler 消费面注数据）对核心链路失效，
 * 本文件改真 runtime 端到端：真数据 → 真核心编排 → 原断言逐字保留。
 */
describe("Prompt.agentMeta（展示层结构化三态）", () => {
    let tempDir: string;
    let projectId: string;
    let providerId: string;
    let enabledModelId: string;
    let disabledModelId: string;

    /** 独立会话（继承 workspace 当前 agent/model 指针），各用例互不干扰。 */
    async function createSession(title: string): Promise<string> {
        const session = await Sessions.create({ projectId, title });
        // 已知失败沿 Result 上行直接炸出（红即修复信号）；assert.equal 的断言签名会把
        // !ok 分支 narrow 成 never（TS2339），这里不用它。
        if (!session.ok) throw session.error;
        return session.data.id;
    }

    before(async () => {
        ({ tempDir } = await setupDesktopDbTestEnv("nm-desktop-prompt-agent-meta-"));

        const project = await Projects.create({ name: "agent-meta" });
        assert.equal(project.ok, true);
        if (!project.ok) return;
        projectId = project.data.id;

        // 会话创建从 workspace 当前指针复制 agent/model：先注册空白 agent 设为当前。
        const agent = await AgentRegistry.createBlank();
        assert.equal(agent.ok, true);
        if (!agent.ok) return;
        const setAgent = await Agent.setCurrent({ agentId: agent.data.agentId });
        assert.equal(setAgent.ok, true);
        if (!setAgent.ok) return;

        // models.save 校验 provider 存在：先注册网关再存两个模型（服务商户A）。
        const provider = await Providers.create({
            protocol: "openai",
            baseUrl: "https://api.openai.com/v1",
            displayName: "服务商A",
            apiKey: "sk-test",
        });
        assert.equal(provider.ok, true, provider.ok ? "" : provider.error.message);
        if (!provider.ok) return;
        providerId = provider.data.providerId;

        const rtR = await DesktopRuntimeSingleton.get();
        if (!rtR.ok) throw rtR.error;
        const rt = rtR.value;
        const enabled = await rt.models.insert({ providerId, vendorModelId: "模型-0001" });
        if (!enabled.ok) return;
        enabledModelId = enabled.value.id;
        const disabled = await rt.models.insert({ providerId, vendorModelId: "模型-0002" });
        if (!disabled.ok) return;
        disabledModelId = disabled.value.id;
        // workspace 当前模型指向启用档：新建会话默认绑它（用例 1 的前提）。
        const setCurrent = await rt.state.setCurrentModelId(enabledModelId);
        assert.equal(setCurrent.ok, true);
    });

    after(async () => {
        await teardownDesktopDbTestEnv(tempDir);
    });

    it("启用模型 → label 正常、modelDisabled=false", async () => {
        const sessionId = await createSession("meta-enabled");
        const res = await Prompt.agentMeta({ projectId, sessionId });
        assert.equal(res.ok, true);
        if (!res.ok) return;
        assert.equal(res.data.modelLabel, "服务商A/模型-0001");
        assert.equal(res.data.modelDisabled, false);
    });

    it("已关闭模型 → label 正常、modelDisabled=true", async () => {
        const rtR = await DesktopRuntimeSingleton.get();
        if (!rtR.ok) throw rtR.error;
        const rt = rtR.value;
        const switched = await rt.models.updateByParams({ savedModelId: disabledModelId, enabled: false });
        assert.equal(switched.ok, true);
        if (!switched.ok) return;
        const sessionId = await createSession("meta-disabled");
        const override = await Sessions.setModelOverride({ sessionId, modelId: disabledModelId });
        assert.equal(override.ok, true);
        if (!override.ok) return;

        const res = await Prompt.agentMeta({ projectId, sessionId });
        assert.equal(res.ok, true);
        if (!res.ok) return;
        assert.equal(res.data.modelLabel, "服务商A/模型-0002");
        assert.equal(res.data.modelDisabled, true);
    });

    it("模型不存在（悬空引用）→ 占位 label、modelDisabled=true，不报错", async () => {
        const sessionId = await createSession("meta-missing");
        const MISSING_ID = "a1b2c3d4-0000-4000-8000-000000000003";
        const override = await Sessions.setModelOverride({ sessionId, modelId: MISSING_ID });
        assert.equal(override.ok, true);
        if (!override.ok) return;

        const res = await Prompt.agentMeta({ projectId, sessionId });
        assert.equal(res.ok, true);
        if (!res.ok) return;
        assert.equal(res.data.modelLabel, coreT({ key: "ui.provider.model_missing" }));
        assert.equal(res.data.modelDisabled, true);
    });

    it("未绑模型 → 未选择 label、不带 modelDisabled", async () => {
        const sessionId = await createSession("meta-unbound");
        const override = await Sessions.setModelOverride({ sessionId, modelId: null });
        assert.equal(override.ok, true);
        if (!override.ok) return;

        const res = await Prompt.agentMeta({ projectId, sessionId });
        assert.equal(res.ok, true);
        if (!res.ok) return;
        assert.equal(res.data.modelLabel, coreT({ key: "ui.chat.no_model_selected" }));
        assert.equal(res.data.modelDisabled, undefined);
    });
});
