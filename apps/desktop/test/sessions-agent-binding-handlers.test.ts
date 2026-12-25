import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { coreT } from "../shared/logic/core-i18n.js";
import {
    createDefaultAgentEditorPrompts,
    layoutFromFormInput,
} from "../shared/config-forms/agent.js";
import { Projects } from "../src/main/ipc/handlers/projects.js";
import { Providers } from "../src/main/ipc/handlers/providers.js";
import { Sessions } from "../src/main/ipc/handlers/sessions.js";
import { Prompt } from "../src/main/ipc/handlers/prompt.js";
import {
    setupDesktopDbTestEnv,
    teardownDesktopDbTestEnv,
} from "./desktop-db-test-env.js";
import { upsertAgentDefinition } from "./agent-blank-fixture.js";

/**
 * T-D1：SESSIONS_SET_AGENT_BINDING handler 透传 rt.sessions.* 正确。
 * T-D2：handlePromptAgentMeta 消费 req.sessionId（agentId / agentName 由
 *      会话持有的 agentConfig 解析）。
 * T-M1 desktop：模型来源两档折进 modelLabel——agent pin 压制会话覆盖
 *      （definition.model ?? config.modelId），无模型时落「未选择模型」占位。
 *
 * source / modelSource / hasDedicatedModel / modelDisabled 旗标已随响应瘦身
 * 退役（PromptAgentMetaResponse 只带 {agentId, agentName, modelLabel}）。
 *
 * 注意：core 已移除 workspace 回退层——会话始终独立持有 agentId（必填），
 * 不再有 follow/bind mode 区分。SessionAgentConfig 形态为 { agentId, modelId? }。
 */
describe("sessions agent-binding IPC handlers + prompt meta", () => {
    let tempDir: string;

    before(async () => {
        ({ tempDir } = await setupDesktopDbTestEnv("nm-sessions-agent-binding-"));
    });

    after(async () => {
        await teardownDesktopDbTestEnv(tempDir);
    });

    it("T-D1：setAgentBinding round-trip 写入 / 同步回 workspace 当前 agent", async () => {
        // 先触发 singleton 初始化（handler 内部调 getDesktopRuntime），再注册 agent + 设 workspace 指针。
        const project = await Projects.create({ name: "绑定测试" });
        assert.equal(project.ok, true);
        if (!project.ok) {
            return;
        }
        const { DesktopRuntimeSingleton } = await import(
            "../src/main/runtime/desktop-runtime-singleton.js"
        );
        const rtR = await DesktopRuntimeSingleton.get();
        if (!rtR.ok) throw rtR.error;
        const rt = rtR.value;
        const basePrompts = layoutFromFormInput(createDefaultAgentEditorPrompts());
        await upsertAgentDefinition(rt, "agent-x", {
            name: "Agent X",
            runtime: { maxSteps: 20 },
            prompts: basePrompts,
        });
        // workspace 当前 agent 指向 agent-x，新建会话时会复制该指针落库。
        await rt.state.setCurrentAgentId("agent-x");

        const session = await Sessions.create({
            projectId: project.data.id,
            title: "s1",
        });
        assert.equal(session.ok, true);
        if (!session.ok) {
            return;
        }
        const sessionId = session.data.id;

        // 写入新 agent
        await upsertAgentDefinition(rt, "agent-y", {
            name: "Agent Y",
            runtime: { maxSteps: 20 },
            prompts: basePrompts,
        });
        const bound = await Sessions.setAgentBinding({
            sessionId,
            agentId: "agent-y",
        });
        assert.equal(bound.ok, true);
        if (bound.ok) {
            assert.equal(bound.data.agentId, "agent-y");
        }

        // agentId=null → 同步到 workspace 当前 agent（仍是 agent-x）
        const unbound = await Sessions.setAgentBinding({
            sessionId,
            agentId: null,
        });
        assert.equal(unbound.ok, true);
        if (unbound.ok) {
            assert.equal(unbound.data.agentId, "agent-x");
        }
    });

    it("T-D1：setModelOverride 写 modelId；清除回 undefined", async () => {
        const project = await Projects.create({ name: "模型覆盖测试" });
        assert.equal(project.ok, true);
        if (!project.ok) {
            return;
        }
        const { DesktopRuntimeSingleton } = await import(
            "../src/main/runtime/desktop-runtime-singleton.js"
        );
        const rtR = await DesktopRuntimeSingleton.get();
        if (!rtR.ok) throw rtR.error;
        const rt = rtR.value;
        const basePrompts = layoutFromFormInput(createDefaultAgentEditorPrompts());
        await upsertAgentDefinition(rt, "agent-y", {
            name: "Agent Y",
            runtime: { maxSteps: 20 },
            prompts: basePrompts,
        });
        await rt.state.setCurrentAgentId("agent-y");

        const session = await Sessions.create({
            projectId: project.data.id,
            title: "s2",
        });
        assert.equal(session.ok, true);
        if (!session.ok) {
            return;
        }
        const sessionId = session.data.id;

        // 写入模型覆盖（agentId 保持现状）
        const overridden = await Sessions.setModelOverride({
            sessionId,
            modelId: "model-override-1",
        });
        assert.equal(overridden.ok, true);
        if (overridden.ok) {
            assert.equal(overridden.data.agentId, "agent-y");
            assert.equal(overridden.data.modelId, "model-override-1");
        }

        // 清除覆盖（agentId 保持）
        const cleared = await Sessions.setModelOverride({
            sessionId,
            modelId: null,
        });
        assert.equal(cleared.ok, true);
        if (cleared.ok) {
            assert.equal(cleared.data.agentId, "agent-y");
            assert.equal(cleared.data.modelId, undefined);
        }
    });

    it("T-D2 + T-M1：handlePromptAgentMeta 消费 sessionId，agent pin 压制会话模型覆盖", async () => {
        const project = await Projects.create({ name: "Meta 两档" });
        assert.equal(project.ok, true);
        if (!project.ok) {
            return;
        }
        const { DesktopRuntimeSingleton } = await import(
            "../src/main/runtime/desktop-runtime-singleton.js"
        );
        const rtR = await DesktopRuntimeSingleton.get();
        if (!rtR.ok) throw rtR.error;
        const rt = rtR.value;

        // 两个真实 saved model：会话覆盖档 + agent pin 档（label 可解析真名）。
        const provider = await Providers.create({
            protocol: "openai",
            baseUrl: "https://api.openai.com/v1",
            displayName: "服务商P",
            apiKey: "sk-test",
        });
        assert.equal(provider.ok, true);
        if (!provider.ok) {
            return;
        }
        const sessionModel = await rt.models.insert({ providerId: provider.data.providerId, vendorModelId: "会话模型" });
        assert.equal(sessionModel.ok, true);
        if (!sessionModel.ok) {
            return;
        }
        const pinModel = await rt.models.insert({ providerId: provider.data.providerId, vendorModelId: "专属模型" });
        assert.equal(pinModel.ok, true);
        if (!pinModel.ok) {
            return;
        }

        const basePrompts = layoutFromFormInput(createDefaultAgentEditorPrompts());
        await upsertAgentDefinition(rt, "agent-plain", {
            name: "普通",
            runtime: { maxSteps: 20 },
            prompts: basePrompts,
        });
        await upsertAgentDefinition(rt, "agent-pinned", {
            name: "带专属模型",
            runtime: { maxSteps: 20 },
            prompts: basePrompts,
            // definition.model 在 wire decode 时校验为 savedModel UUID（v4 变体，第 4 段以 8/9/a/b 开头）
            model: pinModel.value.id,
        });
        await rt.state.setCurrentAgentId("agent-plain");

        const session = await Sessions.create({
            projectId: project.data.id,
            title: "meta-s",
        });
        assert.equal(session.ok, true);
        if (!session.ok) {
            return;
        }
        const projectId = project.data.id;
        const sessionId = session.data.id;

        // ① session + agent 无 pin + 无 modelId → 「未选择模型」占位
        await Sessions.setAgentBinding({ sessionId, agentId: "agent-plain" });
        // 显式清掉可能从 workspace 指针继承来的模型，钉住「无模型」前提。
        await Sessions.setModelOverride({ sessionId, modelId: null });
        await verifyBindingCommitted(sessionId, "agent-plain");
        const metaPlain = await Prompt.agentMeta({ projectId, sessionId });
        assert.equal(metaPlain.ok, true);
        if (metaPlain.ok) {
            assert.equal(metaPlain.data.agentId, "agent-plain");
            assert.equal(metaPlain.data.agentName, "普通");
            assert.equal(metaPlain.data.modelLabel, coreT({ key: "ui.chat.no_model_selected" }));
        }

        // ② session + agent 无 pin + session modelId 覆盖 → label 解析会话覆盖的模型
        await Sessions.setModelOverride({
            sessionId,
            modelId: sessionModel.value.id,
        });
        await verifyBindingCommitted(sessionId, "agent-plain");
        const metaOverride = await Prompt.agentMeta({ projectId, sessionId });
        assert.equal(metaOverride.ok, true);
        if (metaOverride.ok) {
            assert.equal(metaOverride.data.modelLabel, "服务商P/会话模型");
        }

        // ③ session + agent 带 pin → label 解析 pin 的模型（pin 压制会话覆盖）
        await Sessions.setAgentBinding({ sessionId, agentId: "agent-pinned" });
        await verifyBindingCommitted(sessionId, "agent-pinned");
        const metaPinned = await Prompt.agentMeta({ projectId, sessionId });
        assert.equal(metaPinned.ok, true);
        if (metaPinned.ok) {
            assert.equal(metaPinned.data.agentId, "agent-pinned");
            assert.equal(metaPinned.data.agentName, "带专属模型");
            assert.equal(metaPinned.data.modelLabel, "服务商P/专属模型");
        }
    });

    // au/C-orch-2（cr-fix-spec 条目 9，方向 b）：归一口径与 mobile 对齐——
    // 已删 agent → ok:true + agentId:null（待重选态，占位文案）；会话不存在
    // 等其它失败 → 外层 ok:false（报错态，由 SessionDetailDrawer 的失败 toast
    // 兜底，绝不冒充「已被删除」）。
    //
    // 旧形态的 source='none' 旗标与源码守卫（agent-registry.manager.ts 的
    // AGENT_RUN_RESOLVE_KEYS 归一判定）已随响应瘦身退役：handler 现在自行
    // 两层解析（项目层 → 全局层），解析为 null 即落占位分支，不再有错误码
    // 归一链可守；归一口径改由下面的行为断言钉住。
    it("T-C2：已删 agent → agentId:null 待重选；会话不存在 → 外层 ok:false", async () => {
        const project = await Projects.create({ name: "归一口径" });
        assert.equal(project.ok, true);
        if (!project.ok) {
            return;
        }
        const { DesktopRuntimeSingleton } = await import(
            "../src/main/runtime/desktop-runtime-singleton.js"
        );
        const rtR = await DesktopRuntimeSingleton.get();
        if (!rtR.ok) throw rtR.error;
        const rt = rtR.value;
        const basePrompts = layoutFromFormInput(createDefaultAgentEditorPrompts());
        await upsertAgentDefinition(rt, "agent-gone", {
            name: "将被删除",
            runtime: { maxSteps: 20 },
            prompts: basePrompts,
        });
        await rt.state.setCurrentAgentId("agent-gone");

        const session = await Sessions.create({
            projectId: project.data.id,
            title: "gone-s",
        });
        assert.equal(session.ok, true);
        if (!session.ok) {
            return;
        }
        const sessionId = session.data.id;
        await verifyBindingCommitted(sessionId, "agent-gone");

        // 删除绑定的 agent：两层解析都取不到定义 → handler 落占位分支，
        // ok:true + agentId:null + 「未配置 Agent」+ 「—」，前端据此进入待重选态。
        await rt.agentService.deleteByParams({ layer: "global", id: "agent-gone" });
        const meta = await Prompt.agentMeta({
            projectId: project.data.id,
            sessionId,
        });
        assert.equal(meta.ok, true);
        if (meta.ok) {
            assert.equal(meta.data.agentId, null);
            assert.equal(meta.data.agentName, "未配置 Agent");
            assert.equal(meta.data.modelLabel, "—");
        }

        // 会话不存在：沿 Result.err(CHAT_NOT_FOUND) 上行转 ok:false ——
        // 报错态与「已被删除」待重选态是两个口径，不得互相冒充。
        const missingSession = await Prompt.agentMeta({
            projectId: project.data.id,
            sessionId: "a1b2c3d4-0000-4000-8000-000000000099",
        });
        assert.equal(missingSession.ok, false);
    });
});

/**
 * 读回 session 绑定确认写已落盘，同时让出事件循环 tick（SQLite 写后立即读的可见性兜底）。
 * 写入与 handlePromptAgentMeta 内部的 resolve 之间隔着一次显式 read-back，
 * 既验证 SET 正确，又保证后续 meta 读取拿到最新绑定。
 *
 * 注：读回走 core runtime 的 `sessions.getSessionAgentConfig`（与本轮删掉的
 * 会话绑定读侧 IPC 通道同一个数据源），断言口径不变。
 */
async function verifyBindingCommitted(
    sessionId: string,
    expectedAgentId: string
): Promise<void> {
    const { DesktopRuntimeSingleton } = await import(
        "../src/main/runtime/desktop-runtime-singleton.js"
    );
    const rtR = await DesktopRuntimeSingleton.get();
    if (!rtR.ok) throw rtR.error;
    const rt = rtR.value;
    // 旧的 sessions.getSessionAgentConfig 读口已撤：会话级绑定现在挂在 Session.agentConfig
    // 上，经 queryById 取整行再读 agentConfig（同一数据源，断言口径不变）。
    const read = await rt.sessions.queryById(sessionId);
    if (!read.ok) throw read.error;
    assert.equal(read.value?.agentConfig?.agentId, expectedAgentId);
}
