import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, describe, it } from "node:test";
import {
    createDefaultAgentEditorPrompts,
    layoutFromFormInput,
} from "../shared/config-forms/agent.js";
import { Projects } from "../src/main/ipc/handlers/projects.js";
import { Sessions } from "../src/main/ipc/handlers/sessions.js";
import { Prompt } from "../src/main/ipc/handlers/prompt.js";
import {
    setupDesktopDbTestEnv,
    teardownDesktopDbTestEnv,
} from "./desktop-db-test-env.js";
import { upsertAgentDefinition } from "./agent-blank-fixture.js";

/**
 * T-D1：SESSIONS_SET_AGENT_BINDING handler 透传 rt.sessions.* 正确，
 *      PromptAgentMetaResponse 含 modelSource 新字段。
 * T-D2：handlePromptAgentMeta 消费 req.sessionId（session source 由 session 维度触发）。
 * T-M1 desktop：session source + modelSource 两档（agent-pin / session）。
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

    it("T-D2 + T-M1：handlePromptAgentMeta 消费 sessionId，session source 与 modelSource 两档正确", async () => {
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
            model: "aabbccdd-1111-1111-8111-111111111111",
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

        // ① session + agent 无 pin + 无 modelId → modelSource = session
        await Sessions.setAgentBinding({ sessionId, agentId: "agent-plain" });
        await verifyBindingCommitted(sessionId, "agent-plain");
        const metaPlain = await Prompt.agentMeta({ projectId, sessionId });
        assert.equal(metaPlain.ok, true);
        if (metaPlain.ok) {
            assert.equal(metaPlain.data.source, "session");
            assert.equal(metaPlain.data.agentId, "agent-plain");
            assert.equal(metaPlain.data.hasDedicatedModel, false);
            assert.equal(metaPlain.data.modelSource, "session");
        }

        // ② session + agent 无 pin + session modelId 覆盖 → modelSource 仍是 session
        //    （agent pin 才会切到 agent-pin；session modelId 不改变来源档位）
        await Sessions.setModelOverride({
            sessionId,
            modelId: "session-model-x",
        });
        await verifyBindingCommitted(sessionId, "agent-plain");
        const metaOverride = await Prompt.agentMeta({ projectId, sessionId });
        assert.equal(metaOverride.ok, true);
        if (metaOverride.ok) {
            assert.equal(metaOverride.data.source, "session");
            assert.equal(metaOverride.data.hasDedicatedModel, false);
            assert.equal(metaOverride.data.modelSource, "session");
        }

        // ③ session + agent 带 pin → modelSource = agent-pin（pin 压制 session 覆盖）
        await Sessions.setAgentBinding({ sessionId, agentId: "agent-pinned" });
        await verifyBindingCommitted(sessionId, "agent-pinned");
        const metaPinned = await Prompt.agentMeta({ projectId, sessionId });
        assert.equal(metaPinned.ok, true);
        if (metaPinned.ok) {
            assert.equal(metaPinned.data.source, "session");
            assert.equal(metaPinned.data.agentId, "agent-pinned");
            assert.equal(metaPinned.data.hasDedicatedModel, true);
            assert.equal(metaPinned.data.modelSource, "agent-pin");
        }
    });

    // au/C-orch-2（cr-fix-spec 条目 9，方向 b）：归一口径与 mobile 对齐——
    // agent 解析失败（AGENT_REFERENCED_NOT_FOUND）→ ok:true + source='none'
    // （待重选）；ChatError 等其它异常 → 外层 catch 包 ok:false（报错态，
    // 由 SessionDetailDrawer 的失败 toast 兜底，绝不冒充「已被删除」）。
    it("T-C2：已删 agent → AGENT_REFERENCED_NOT_FOUND 归一 source='none' 待重选；其它异常落外层 ok:false", async () => {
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

        // 删除绑定的 agent：registry 取不到 → resolveAgentForProject 抛
        // AGENT_REFERENCED_NOT_FOUND → handler 内层 catch 归一为 source='none'。
        await rt.agentService.deleteByParams({ layer: "global", id: "agent-gone" });
        const meta = await Prompt.agentMeta({
            projectId: project.data.id,
            sessionId,
        });
        assert.equal(meta.ok, true);
        if (meta.ok) {
            assert.equal(meta.data.source, "none");
            assert.equal(meta.data.agentName, "未配置 Agent");
            assert.equal(meta.data.hasDedicatedModel, false);
        }

        // 源码口径断言：只归一 AGENT_RUN_RESOLVE_KEYS 内的 agent 解析失败（→ source='none'），
        // 其余沿 Result 上行交 toIpcResult 转码成 ok:false（与 mobile loadChatAgentMeta 对称）。
        // R16 把归一单源下沉核心 resolveSessionAgentMeta（desktop handler 只剩 DTO 映射，
        // 失败一律 Result.err 上行）——守卫跟到核心 manager 本体，仍检查原来那件事：
        // 归一判据在 AGENT_RUN_RESOLVE_KEYS 上、非 resolve key 沿 Result.err 上行、
        // 链路内无 ChatError 异常哨兵。
        const managerSrc = readFileSync(
            join(
                dirname(fileURLToPath(import.meta.url)),
                "..",
                "..",
                "..",
                "packages",
                "core",
                "src",
                "internal",
                "domain",
                "manager",
                "agent",
                "agent-registry.manager.ts"
            ),
            "utf8"
        );
        assert.match(managerSrc, /AGENT_RUN_RESOLVE_KEYS\.has\(resolved\.error\.key\)/);
        // 非 resolve key 的失败沿 Result.err 上行，由 toIpcResult 转成 ok:false ——
        // 与旧「其余 rethrow → 外层 catch」同一落点，语义强度不变。
        assert.match(managerSrc, /return Result\.err\(resolved\.error\);/);
        assert.doesNotMatch(managerSrc, /ChatError/);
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
