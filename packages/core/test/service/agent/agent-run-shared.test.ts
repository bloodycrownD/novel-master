import {  Result  } from "../../../src/api/common/errors/either.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  AppError, AppErrorOps  } from "../../../src/api/common/errors/app-error.js";
import type { AgentDefinition  } from "../../../src/api/model/agent/agent-definition.js";
import type { SessionAgentConfig } from "../../../src/api/model/chat/session-agent-config.js";
import {  AgentRunShared  } from "../../../src/internal/domain/manager/agent/agent-run-shared.manager.js";
// di 测试改道（拍板⑪）：state / agentRegistry / sessions 假件逐行登记进最小取件口假登记表
//（本文件无 DB、不装完整登记表——不引 core-rows，避免把服务桶导出链拖进装配）。
import {  bindCoreContainer  } from "../../../src/api/registry/core-container.js";
import {  tCore  } from "../../helpers/core-i18n.js";
import {  rejectsErr, unwrap  } from "../../helpers/result-unwrap.js";

/** 本文件的假登记表：makeRuntime 逐用例覆盖同名行，其余名字误取即断言红。 */
const fakeRows = new Map<string, unknown>();
bindCoreContainer({
    get: (name: string) => {
        assert.ok(fakeRows.has(name), `本文件登记表只供 ${[...fakeRows.keys()].join("/")}，误取行：${name}`);
        return fakeRows.get(name);
    },
} as never);

/** 被测实例（无内存状态，依赖经取值属性从上面的假登记表取）。 */
const shared = new AgentRunShared();

const sampleDefinition: AgentDefinition = {
    name: "Test",
    prompts: { persist: [], dynamic: [] },
    model: "provider:model",
};

function makeRuntime(overrides: {
    readonly currentAgentId?: string | null;
    readonly currentModelId?: string | null;
    readonly agentIds?: string[];
    readonly getAgent?: (id: string) => Promise<AgentDefinition>;
    readonly sessionConfig?: SessionAgentConfig;
}): void {
    fakeRows.set("state", {
        getCurrentAgentId: async () => Result.ok(overrides.currentAgentId ?? undefined),
        getCurrentModelId: async () => Result.ok(overrides.currentModelId ?? undefined),
    });
    fakeRows.set("agentRegistry", {
        listAgentIds: async () => overrides.agentIds ?? ["fallback-agent"],
        // 错误通道迁移四期：agentRegistry.get 走 Result 通道（throw 契约仅限 repository 未知异常）。
        get: async (id: string) => {
            if (overrides.getAgent != null) {
                try {
                    return Result.ok(await overrides.getAgent(id)) as never;
                } catch (error) {
                    // 已知失败沿 Result.err 回传，让 resolveCurrentAgentDefinition 的归一分支接管。
                    return Result.err(error as AppError) as never;
                }
            }
            return Result.ok(sampleDefinition);
        },
    });
    fakeRows.set("sessions", {
        getSessionAgentConfig: async () =>
            overrides.sessionConfig != null
                ? Result.ok(overrides.sessionConfig)
                : Result.ok({ agentId: "a1" }),
    });
}

describe("agent-run-shared", () => {
    it("resolveCurrentAgentId prefers state over registry fallback", async () => {
        const runtime = makeRuntime({
            currentAgentId: "from-state",
            agentIds: ["fallback-agent"],
        });
        assert.equal(unwrap(await shared.resolveCurrentId()), "from-state");
    });

    it("resolveCurrentAgentId falls back to first registry id", async () => {
        const runtime = makeRuntime({ currentAgentId: "", agentIds: ["a", "b"] });
        assert.equal(unwrap(await shared.resolveCurrentId()), "a");
    });

    it("resolveCurrentAgentDefinition throws when no agent configured", async () => {
        const runtime = makeRuntime({ currentAgentId: "", agentIds: [] });
        await rejectsErr(
            shared.resolveCurrentDefinition(),
            (error: unknown) => assert.ok(AppErrorOps.is(error, "AGENT_NOT_CONFIGURED")),
        );
    });

    it("resolveCurrentAgentDefinition normalizes registry AGENT_NOT_FOUND with agentId params", async () => {
        const runtime = makeRuntime({
            currentAgentId: "missing",
            getAgent: async () => {
                throw new AppError("AGENT_NOT_FOUND", { agentId: "missing" });
            },
        });
        await rejectsErr(
            shared.resolveCurrentDefinition(),
            (error: unknown) =>
                assert.ok(
                    AppErrorOps.is(error, "AGENT_NOT_FOUND") &&
                    error.messageKey === "error.agent.not_found" &&
                    error.messageParams?.agent_id === "missing",
                ),
        );
    });

    it("resolveApplicationModelIdForRun uses agent model pin", async () => {
        const runtime = makeRuntime({ currentModelId: "workspace-model" });
        const result = unwrap(await shared.resolveApplicationModelIdForRun(sampleDefinition));
        assert.equal(result.savedModelId, "provider:model");
        assert.equal(result.workspaceModelId, "workspace-model");
    });

    it("resolveApplicationModelIdForRun throws when no model resolved（无 workspace 回退）", async () => {
        const runtime = makeRuntime({ currentModelId: "workspace-model" });
        const definition: AgentDefinition = { ...sampleDefinition, model: undefined };
        // sessionConfig 默认 { agentId: "a1" } 无 modelId；agent 也无 pin → Err
        await rejectsErr(
            shared.resolveApplicationModelIdForRun(definition, "sess-1"),
            (error: unknown) => assert.ok(AppErrorOps.is(error, "AGENT_MODEL_NOT_SET")),
        );
    });

    it("resolveApplicationModelIdForRun 不传 sessionId 时不读 session 配置", async () => {
        const runtime = makeRuntime({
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
        const runtime = makeRuntime({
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

    it("resolveApplicationModelIdForRun agent pin 压制 session 覆盖", async () => {
        const runtime = makeRuntime({
            currentModelId: "workspace-model",
            sessionConfig: {
                agentId: "a1",
                modelId: "session-model",
            },
        });
        const result = unwrap(await shared.resolveApplicationModelIdForRun(
            sampleDefinition, // model = "provider:model"
            "sess-1",
        ));
        assert.equal(result.savedModelId, "provider:model");
    });

    it("resolveApplicationModelIdForRun session 无 modelId 且 agent 无 pin → 抛错", async () => {
        const runtime = makeRuntime({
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

/** 错误用户可见文案：带 messageKey 时经 tCore 渲染（G1-G3 descriptor 契约），否则回退 message。 */
function renderError(error: unknown): string {
    const e = error as {message: string; messageKey?: string; messageParams?: Record<string, unknown>};
    return textOf(error);
}

/** 含 cause 链（ToolError 包装 AppError 时 messageKey 在 cause 上）。 */
function textOf(error: unknown): string {
    const e = error as {message: string; messageKey?: string; messageParams?: Record<string, unknown>; cause?: unknown};
    if (e.messageKey != null) return tCore({key: e.messageKey as never, params: e.messageParams as never});
    if (e.cause != null && typeof e.cause === "object") return textOf(e.cause);
    return e.message;
}
