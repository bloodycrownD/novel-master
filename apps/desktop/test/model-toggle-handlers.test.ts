/**
 * 模型启用开关 IPC 测试（模型开关 spec §5.7 桌面段；此前对 modelListPicker /
 * modelSetCurrent / resolveModelLabel / agentMeta 零既有直测，本文件全部为新增）：
 *
 * - `Providers.modelListPicker`：R19 一行转调核心 `modelPickerRows`（拼行编排 /
 *   启用过滤 / 悬空指针三态住核心 manager）；壳层锁转调形状（state 当前指针透传
 *   params.currentId）与 DTO 投影（rows / currentId / currentModel 原样上行）。
 * - `Providers.modelSetCurrent`：R19 一行转调核心 `setDefaultModel`（裁决⑦
 *   enabled 校验进核心，错误键 `PROVIDER_MODEL_UNAVAILABLE` 不变）；壳层锁错误
 *   键透传、成功放行与 savedModelId 入参透传，handler 自身不写指针。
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

import { AppError, Result } from "@novel-master/core/common";
import type { SavedModel } from "@novel-master/core/model/provider";
import { coreT } from "../shared/logic/core-i18n.js";

register(new URL("./model-toggle-runtime-hook.mjs", import.meta.url));
const { Prompt } = await import("../src/main/ipc/handlers/prompt.js");
const { Providers } = await import("../src/main/ipc/handlers/providers.js");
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

/** 替身 rt 的最小形状标注：providerModels 替身按真实形态转调 rt.savedModelRepo（overrides 可整体换掉它）。 */
type RuntimeStub = { savedModelRepo: { findById: (id: string) => Promise<Result<SavedModel | null, AppError>> } } & Record<string, unknown>;

/** 主进程 handler 直调的最小 runtime 替身（只实现在本测试会被触到的方法）。 */
function installRuntime(overrides: Record<string, unknown> = {}) {
    const calls = { setCurrentModelId: [] as string[], setEnabled: [] as Array<{ savedModelId: string; enabled: boolean }>, selectableList: 0, savedList: 0 };
    const rt: RuntimeStub = {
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
            // 端口方法（provider-model.port）：真实实现 SavedModelUuid.assert 用自持仓储校验 UUID 与
            // DB 行存在；替身按真实形态转调 rt.savedModelRepo.findById，overrides 换 repo 即换校验结果。
            assertSavedModelUuid: async (savedModelId: string) => rt.savedModelRepo.findById(savedModelId),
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

describe("Providers.modelListPicker（模型开关，R19 壳层转调）", () => {
    it("转调 modelPickerRows 并透传 state 当前指针；rows 原样上行", async () => {
        const calls = { modelPickerRows: [] as Array<{ currentId?: string }> };
        installRuntime({
            providerModels: {
                modelPickerRows: async (params: { currentId?: string }) => {
                    calls.modelPickerRows.push(params);
                    return Result.ok({ rows: [{ savedModelId: ENABLED_ID, label: "服务商A/模型-0001" }], currentId: params.currentId });
                },
            },
        });
        const res = await Providers.modelListPicker();
        assert.equal(res.ok, true);
        if (!res.ok) return;
        // 缺省指针（getCurrentModelId → null）→ params.currentId = undefined。
        assert.deepEqual(calls.modelPickerRows, [{ currentId: undefined }]);
        assert.deepEqual(res.data.rows.map((r) => r.savedModelId), [ENABLED_ID]);
    });

    it("currentModel 无论开关与否都原样带回（enabled=false）", async () => {
        installRuntime({
            state: {
                getCurrentModelId: async () => Result.ok<string | null>(DISABLED_ID),
                setCurrentModelId: async () => Result.ok(undefined),
            },
            providerModels: {
                modelPickerRows: async () => Result.ok({ rows: [], currentId: DISABLED_ID, currentModel: { savedModelId: DISABLED_ID, label: "服务商A/模型-0002", enabled: false } }),
            },
        });
        const res = await Providers.modelListPicker();
        assert.equal(res.ok, true);
        if (!res.ok) return;
        assert.deepEqual(res.data.currentModel, { savedModelId: DISABLED_ID, label: "服务商A/模型-0002", enabled: false });
    });

    it("currentId 查不到（悬空指针，核心不带 currentModel）→ DTO 不带 currentModel；rows 照常上行", async () => {
        installRuntime({
            state: {
                getCurrentModelId: async () => Result.ok<string | null>(MISSING_ID),
                setCurrentModelId: async () => Result.ok(undefined),
            },
            providerModels: {
                modelPickerRows: async () => Result.ok({ rows: [{ savedModelId: ENABLED_ID, label: "服务商A/模型-0001" }], currentId: MISSING_ID }),
            },
        });
        const res = await Providers.modelListPicker();
        assert.equal(res.ok, true);
        if (!res.ok) return;
        assert.equal(res.data.currentModel, undefined);
        assert.deepEqual(res.data.rows.map((r) => r.savedModelId), [ENABLED_ID]);
    });
});

describe("Providers.modelSetCurrent（R19 壳层转调；enabled 兜底在核心 setDefaultModel）", () => {
    it("核心拒绝（已关闭模型 → PROVIDER_MODEL_UNAVAILABLE）错误键原样上行，且 handler 不写指针", async () => {
        const { calls } = installRuntime({
            providerModels: {
                setDefaultModel: async () => Result.err(new AppError("PROVIDER_MODEL_UNAVAILABLE", { modelId: DISABLED_ID, model_label: "模型-0002" })),
            },
        });
        const res = await Providers.modelSetCurrent({ savedModelId: DISABLED_ID });
        assert.equal(res.ok, false);
        if (res.ok) return;
        assert.equal(res.error.code, "PROVIDER_MODEL_UNAVAILABLE");
        assert.deepEqual(calls.setCurrentModelId, []);
    });

    it("核心放行 → ok；savedModelId 入参透传", async () => {
        const calls = { setDefaultModel: [] as Array<{ savedModelId: string }> };
        installRuntime({
            providerModels: {
                setDefaultModel: async (params: { savedModelId: string }) => {
                    calls.setDefaultModel.push(params);
                    return Result.ok(undefined);
                },
            },
        });
        const res = await Providers.modelSetCurrent({ savedModelId: ENABLED_ID });
        assert.equal(res.ok, true);
        assert.deepEqual(calls.setDefaultModel, [{ savedModelId: ENABLED_ID }]);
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
