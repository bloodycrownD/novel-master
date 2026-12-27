import { Result } from "../../../src/api/common/errors/result.js";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AppError, AppErrorOps } from "../../../src/api/common/errors/app-error.js";
import type { AgentDefinition } from "../../../src/api/model/agent/agent-definition.js";
import { GENERAL_AGENT_ID } from "../../../src/api/model/agent/general-agent.js";
import { AgentResolveManager } from "../../../src/internal/domain/manager/agent/agent-resolve.manager.js";
// di 测试改道（拍板⑪）：persistentStateRepository / agentManager / sessionManager 假件逐行登记进最小取件口假登记表
//（本文件无 DB、不装完整登记表——不引 core-rows，避免把服务桶导出链拖进装配）。
import { bindCoreContainer } from "../../../src/api/registry/core-container.js";
import { rejectsErr, unwrap } from "../../helpers/result-unwrap.js";

/** 本文件的假登记表：makeRuntime 逐用例覆盖同名行，其余名字误取即断言红。 */
const fakeRows = new Map<string, unknown>();
bindCoreContainer({
    get: (name: string) => {
        assert.ok(fakeRows.has(name), `本文件登记表只供 ${[...fakeRows.keys()].join("/")}，误取行：${name}`);
        return fakeRows.get(name);
    },
} as never);

/** 被测实例（无内存状态，依赖经取值属性从上面的假登记表取）。 */
const shared = new AgentResolveManager();

const sampleDefinition: AgentDefinition = {
    name: "Test",
    prompts: { persist: [], dynamic: [] },
    model: "provider:model",
};

const generalDefinition: AgentDefinition = {
    name: GENERAL_AGENT_ID,
    mode: "subagent",
    prompts: { persist: [], dynamic: [] },
};

function makeRuntime(overrides: {
    readonly currentAgentId?: string | null;
    readonly currentModelId?: string | null;
    /** 全局层是否有 general（回落链用）；缺省视为有。 */
    readonly generalFound?: boolean;
    /** 除 general 外的 id 经 queryAgentFromGlobal 报 AGENT_NOT_FOUND Err；缺省回 sampleDefinition。 */
    readonly agentNotFound?: boolean;
    /** 会话实体的智能体绑定（摊平字段）；session-agent-config 类型随摊平退役，内联形状。 */
    readonly sessionConfig?: { readonly agentId?: string };
}): void {
    fakeRows.set("persistentStateRepository", {
        getCurrentAgentId: async () => Result.ok(overrides.currentAgentId ?? undefined),
        getCurrentModelId: async () => Result.ok(overrides.currentModelId ?? undefined),
    });
    fakeRows.set("agentManager", {
        // 项目层缺省查无（各用例只关心全局层回落与 general 回落）。
        queryAgentFromProject: async () => Result.ok(null),
        queryAgentFromGlobal: async (agentId: string) => {
            if (agentId === GENERAL_AGENT_ID) {
                return Result.ok(overrides.generalFound === false ? null : generalDefinition);
            }
            if (overrides.agentNotFound) {
                return Result.err(new AppError("AGENT_NOT_FOUND", { agentId }));
            }
            return Result.ok(sampleDefinition);
        },
    });
    fakeRows.set("sessionManager", {
        queryById: async () => Result.ok({ agentConfig: overrides.sessionConfig ?? { agentId: "a1" } }),
    });
    // 带 sessionId 的 resolve 委托 modelManager.queryBySession（会话行 agentId/modelId
    // 摊平 + 钉模型/兜底优先级都收在那边）：有 modelId 回该模型，没有即 101015。
    fakeRows.set("modelManager", {
        queryBySession: async () =>
            overrides.sessionConfig?.modelId != null
                ? Result.ok({ id: overrides.sessionConfig.modelId, vendorModelId: "vendor-x" })
                : Result.err(new AppError("AGENT_MODEL_NOT_SET")),
    });
}

describe("agent-resolve", () => {
    it("resolveCurrentId prefers state over registry fallback", async () => {
        makeRuntime({ currentAgentId: "from-state" });
        assert.equal(unwrap(await shared.resolveCurrentId()), "from-state");
    });

    it("resolveCurrentId state 为空时回落到 general（旧「清单首位」契约已退役，现行回落链只认 general）", async () => {
        makeRuntime({ currentAgentId: "", generalFound: true });
        assert.equal(unwrap(await shared.resolveCurrentId()), GENERAL_AGENT_ID);
    });

    it("resolveCurrentDefinition throws when no agent configured（state 空且 general 无效 → 未配置）", async () => {
        makeRuntime({ currentAgentId: "", generalFound: false });
        await rejectsErr(
            shared.resolveCurrentDefinition(),
            (error: unknown) => assert.ok(AppErrorOps.is(error, "AGENT_NOT_CONFIGURED")),
        );
    });

    it("resolveCurrentAgentDefinition normalizes registry AGENT_NOT_FOUND with agentId params", async () => {
        makeRuntime({
            currentAgentId: "missing",
            agentNotFound: true,
        });
        await rejectsErr(
            shared.resolveCurrentDefinition(),
            (error: unknown) =>
                assert.ok(
                    AppErrorOps.is(error, "AGENT_NOT_FOUND") &&
                    (error as AppError).messageKey === "error.agent.not_found" &&
                    (error as AppError).messageParams?.agent_id === "missing",
                ),
        );
    });

    it("resolveApplicationModelIdForRun uses agent model pin", async () => {
        makeRuntime({ currentModelId: "workspace-model" });
        const result = unwrap(await shared.resolveApplicationModelIdForRun(sampleDefinition));
        assert.equal(result.savedModelId, "provider:model");
        assert.equal(result.workspaceModelId, "workspace-model");
    });

    it("resolveApplicationModelIdForRun throws when no model resolved（无 workspace 回退）", async () => {
        makeRuntime({ currentModelId: "workspace-model" });
        const definition: AgentDefinition = { ...sampleDefinition, model: undefined };
        // sessionConfig 默认 { agentId: "a1" } 无 modelId；agent 也无 pin → Err
        await rejectsErr(
            shared.resolveApplicationModelIdForRun(definition, "sess-1"),
            (error: unknown) => assert.ok(AppErrorOps.is(error, "AGENT_MODEL_NOT_SET")),
        );
    });

    it("resolveApplicationModelIdForRun 不传 sessionId 时不读 session 配置", async () => {
        makeRuntime({
            currentModelId: "workspace-model",
            sessionConfig: { agentId: "a1", modelId: "session-model" },
        });
        const definition: AgentDefinition = { ...sampleDefinition, model: undefined };
        // 无 sessionId → 无 sessionModelId；agent 无 pin → Err（不再回退 workspace）
        await rejectsErr(
            shared.resolveApplicationModelIdForRun(definition),
            (error: unknown) => assert.ok(AppErrorOps.is(error, "AGENT_MODEL_NOT_SET")),
        );
    });

    it("resolveApplicationModelIdForRun session.modelId 作为 savedModelId", async () => {
        makeRuntime({
            currentModelId: "workspace-model",
            sessionConfig: {
                agentId: "a1",
                modelId: "session-model",
            },
        });
        const definition: AgentDefinition = { ...sampleDefinition, model: undefined };
        const result = unwrap(await shared.resolveApplicationModelIdForRun(
            definition,
            "sess-1",
        ));
        assert.equal(result.savedModelId, "session-model");
        assert.equal(result.workspaceModelId, "workspace-model");
    });

    // 「agent pin 压制 session 覆盖」用例已删：钉模型/会话兜底的优先级判定已下沉到
    // ModelManager.queryBySession（definition.model || session.modelId 单点），
    // resolveApplicationModelIdForRun 带 sessionId 时只委托它，本单元不再有优先级可守。

    it("resolveApplicationModelIdForRun session 无 modelId 且 agent 无 pin → 抛错", async () => {
        makeRuntime({
            currentModelId: "workspace-model",
            sessionConfig: { agentId: "a1" },
        });
        const definition: AgentDefinition = { ...sampleDefinition, model: undefined };
        await rejectsErr(
            shared.resolveApplicationModelIdForRun(definition, "sess-1"),
            (error: unknown) => assert.ok(AppErrorOps.is(error, "AGENT_MODEL_NOT_SET")),
        );
    });
});