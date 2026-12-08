/**
 * 模型启用开关 IPC 测试（模型开关 spec §5.7 桌面段；此前对 modelListPicker /
 * modelSetCurrent / resolveModelLabel / agentMeta 零既有直测，本文件全部为新增）：
 *
 * - `Agent.modelListPicker`：rows 走 selectableList（只含启用）；currentModel 无论
 *   开关与否都解析 label 带回；currentId 查不到（悬空指针）→ 不带 currentModel。
 * - `Agent.modelSetCurrent`：已关闭模型 → `PROVIDER_MODEL_UNAVAILABLE`（接口层兜底）；
 *   启用模型放行。
 * - `ProviderModels.savedList`：`enabledOnly` 路由 selectableList / savedList；
 *   DTO 行带 `enabled`；`setEnabled` 透传。
 * - `Prompt.agentMeta`：结构化三态——存在（modelDisabled=false）/ 已关闭
 *   （modelDisabled=true）/ 不存在（占位 label + modelDisabled=true）。
 *
 * runtime 走 module hook（与 run-abort-handlers.test.ts 同范式）：先把
 * desktop-runtime-singleton 重定向到 model-toggle-runtime-stub.mjs，再动态导入 handler。
 */
import assert from "node:assert/strict";
import { register } from "node:module";
import { afterEach, describe, it } from "node:test";

import { Result, type AppError } from "@novel-master/core/common";
import type { SavedModel } from "@novel-master/core/model/provider";
import { coreT } from "../shared/logic/core-i18n.js";

register(new URL("./model-toggle-runtime-hook.mjs", import.meta.url));
const { Agent } = await import("../src/main/ipc/handlers/agent.js");
const { Prompt } = await import("../src/main/ipc/handlers/prompt.js");
const { ProviderModels } = await import("../src/main/ipc/handlers/provider-models.js");

const PROVIDER_ID = "p1";
const ENABLED_ID = "a1b2c3d4-0000-4000-8000-000000000001";
const DISABLED_ID = "a1b2c3d4-0000-4000-8000-000000000002";
const MISSING_ID = "a1b2c3d4-0000-4000-8000-000000000003";

function fakeModel(id: string, enabled: boolean) {
    return {
        id,
        providerId: PROVIDER_ID,
        vendorModelId: `vendor-${id.slice(-4)}`,
        modelName: `模型-${id.slice(-4)}`,
        settings: {},
        enabled,
        createdAtMs: 0,
        updatedAtMs: 0,
    };
}

/** 主进程 handler 直调的最小 runtime 替身（只实现在本测试会被触到的方法）。 */
function installRuntime(overrides: Record<string, unknown> = {}) {
    const calls = { setCurrentModelId: [] as string[], setEnabled: [] as Array<{ savedModelId: string; enabled: boolean }>, selectableList: 0, savedList: 0 };
    const rt = {
        state: {
            getCurrentModelId: async () => Result.ok<string | null>(null),
            setCurrentModelId: async (id: string) => {
                calls.setCurrentModelId.push(id);
                return Result.ok(undefined);
            },
        },
        providers: {
            list: async () => Result.ok([{ id: PROVIDER_ID, displayName: "服务商A" }]),
            get: async () => Result.ok({ id: PROVIDER_ID, displayName: "服务商A" }),
        },
        providerModels: {
            savedList: async () => {
                calls.savedList += 1;
                return Result.ok([fakeModel(ENABLED_ID, true), fakeModel(DISABLED_ID, false)]);
            },
            selectableList: async () => {
                calls.selectableList += 1;
                return Result.ok([fakeModel(ENABLED_ID, true)]);
            },
            getSavedById: async () => Result.ok(null),
            setEnabled: async (savedModelId: string, enabled: boolean) => {
                calls.setEnabled.push({ savedModelId, enabled });
                return Result.ok(fakeModel(savedModelId, enabled));
            },
            // 端口方法转调（provider-model.port）：handler 经 rt.providerModels.assertSavedModelUuid
            // 做 UUID/存在性校验，替身按真实形态转调它传入的 repo 的 findById。
            assertSavedModelUuid: async (
                savedModelId: string,
                savedModels: { findById: (id: string) => Promise<Result<SavedModel | null, AppError>> },
            ) => savedModels.findById(savedModelId),
        },
        savedModelRepo: {
            findById: async () => Result.ok(null),
        },
        ...overrides,
    };
    (globalThis as unknown as { __modelToggleTestRuntime?: unknown }).__modelToggleTestRuntime = rt;
    return { rt: rt as Record<string, any>, calls };
}

afterEach(() => {
    delete (globalThis as unknown as { __modelToggleTestRuntime?: unknown }).__modelToggleTestRuntime;
});

describe("Agent.modelListPicker（模型开关）", () => {
    it("rows 只含启用模型（selectableList 数据源，不再走 savedList 全量）", async () => {
        const { calls } = installRuntime();
        const res = await Agent.modelListPicker();
        assert.equal(res.ok, true);
        if (!res.ok) return;
        assert.equal(calls.selectableList, 1);
        assert.equal(calls.savedList, 0);
        assert.deepEqual(res.data.rows.map((r) => r.savedModelId), [ENABLED_ID]);
    });

    it("currentModel 无论开关与否都解析 label 带回（enabled=false）", async () => {
        installRuntime({
            state: {
                getCurrentModelId: async () => Result.ok<string | null>(DISABLED_ID),
                setCurrentModelId: async () => Result.ok(undefined),
            },
            providerModels: {
                savedList: async () => Result.ok([]),
                selectableList: async () => Result.ok([]),
                getSavedById: async (id: string) => Result.ok(id === DISABLED_ID ? fakeModel(DISABLED_ID, false) : null),
            },
        });
        const res = await Agent.modelListPicker();
        assert.equal(res.ok, true);
        if (!res.ok) return;
        assert.deepEqual(res.data.currentModel, { savedModelId: DISABLED_ID, label: "服务商A/模型-0002", enabled: false });
    });

    it("currentId 查不到（悬空指针）→ 不带 currentModel；rows 已含启用模型", async () => {
        installRuntime({
            state: {
                getCurrentModelId: async () => Result.ok<string | null>(MISSING_ID),
                setCurrentModelId: async () => Result.ok(undefined),
            },
        });
        const res = await Agent.modelListPicker();
        assert.equal(res.ok, true);
        if (!res.ok) return;
        assert.equal(res.data.currentModel, undefined);
        assert.deepEqual(res.data.rows.map((r) => r.savedModelId), [ENABLED_ID]);
    });
});

describe("Agent.modelSetCurrent（接口层 enabled 兜底）", () => {
    it("已关闭模型 → PROVIDER_MODEL_UNAVAILABLE，且不写指针", async () => {
        const { calls } = installRuntime({
            savedModelRepo: { findById: async () => Result.ok(fakeModel(DISABLED_ID, false)) },
        });
        const res = await Agent.modelSetCurrent({ savedModelId: DISABLED_ID });
        assert.equal(res.ok, false);
        if (res.ok) return;
        assert.equal(res.error.code, "PROVIDER_MODEL_UNAVAILABLE");
        assert.deepEqual(calls.setCurrentModelId, []);
    });

    it("启用模型放行并写指针", async () => {
        const { calls } = installRuntime({
            savedModelRepo: { findById: async () => Result.ok(fakeModel(ENABLED_ID, true)) },
        });
        const res = await Agent.modelSetCurrent({ savedModelId: ENABLED_ID });
        assert.equal(res.ok, true);
        assert.deepEqual(calls.setCurrentModelId, [ENABLED_ID]);
    });
});

describe("ProviderModels.savedList / setEnabled（模型开关）", () => {
    it("enabledOnly=true 转调 selectableList；DTO 行带 enabled", async () => {
        const { calls } = installRuntime();
        const res = await ProviderModels.savedList({ providerId: PROVIDER_ID, enabledOnly: true });
        assert.equal(res.ok, true);
        if (!res.ok) return;
        assert.equal(calls.selectableList, 1);
        assert.equal(calls.savedList, 0);
        assert.equal(res.data.length, 1);
        assert.equal(res.data[0]!.enabled, true);
    });

    it("缺省 enabledOnly 走 savedList 全量（含关闭模型）", async () => {
        const { calls } = installRuntime();
        const res = await ProviderModels.savedList({ providerId: PROVIDER_ID });
        assert.equal(res.ok, true);
        if (!res.ok) return;
        assert.equal(calls.savedList, 1);
        assert.equal(calls.selectableList, 0);
        assert.deepEqual(res.data.map((m) => m.enabled), [true, false]);
    });

    it("setEnabled 透传 savedModelId + enabled", async () => {
        const { calls } = installRuntime();
        const res = await ProviderModels.setEnabled({ savedModelId: DISABLED_ID, enabled: true });
        assert.equal(res.ok, true);
        assert.deepEqual(calls.setEnabled, [{ savedModelId: DISABLED_ID, enabled: true }]);
    });
});

describe("Prompt.agentMeta（展示层结构化三态）", () => {
    function installMetaRuntime(saved: ReturnType<typeof fakeModel> | null, modelId: string | undefined) {
        return installRuntime({
            sessions: { getSessionAgentConfig: async () => Result.ok({ agentId: "agent-1", modelId }) },
            agentRegistry: { get: async () => Result.ok({ name: "助手", model: undefined }) },
            providerModels: {
                savedList: async () => Result.ok([]),
                selectableList: async () => Result.ok([]),
                getSavedById: async () => Result.ok(saved),
                setEnabled: async () => Result.err(new Error("not used") as never),
            },
            projects: {},
        });
    }

    it("启用模型 → label 正常、modelDisabled=false", async () => {
        installMetaRuntime(fakeModel(ENABLED_ID, true), ENABLED_ID);
        const res = await Prompt.agentMeta({ projectId: "prj", sessionId: "sess" });
        assert.equal(res.ok, true);
        if (!res.ok) return;
        assert.equal(res.data.modelLabel, "服务商A/模型-0001");
        assert.equal(res.data.modelDisabled, false);
    });

    it("已关闭模型 → label 正常、modelDisabled=true", async () => {
        installMetaRuntime(fakeModel(DISABLED_ID, false), DISABLED_ID);
        const res = await Prompt.agentMeta({ projectId: "prj", sessionId: "sess" });
        assert.equal(res.ok, true);
        if (!res.ok) return;
        assert.equal(res.data.modelLabel, "服务商A/模型-0002");
        assert.equal(res.data.modelDisabled, true);
    });

    it("模型不存在（悬空引用）→ 占位 label、modelDisabled=true，不报错", async () => {
        installMetaRuntime(null, MISSING_ID);
        const res = await Prompt.agentMeta({ projectId: "prj", sessionId: "sess" });
        assert.equal(res.ok, true);
        if (!res.ok) return;
        assert.equal(res.data.modelLabel, coreT({key: "ui.provider.model_missing"}));
        assert.equal(res.data.modelDisabled, true);
    });

    it("未绑模型 → 未选择 label、不带 modelDisabled", async () => {
        installMetaRuntime(null, undefined);
        const res = await Prompt.agentMeta({ projectId: "prj", sessionId: "sess" });
        assert.equal(res.ok, true);
        if (!res.ok) return;
        assert.equal(res.data.modelLabel, coreT({key: "ui.chat.no_model_selected"}));
        assert.equal(res.data.modelDisabled, undefined);
    });
});
