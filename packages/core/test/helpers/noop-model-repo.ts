import {  Result  } from "../../src/api/common/errors/result.js";
import type { ModelPort } from "../../src/internal/domain/repository/provider/port/model.port.js";
import type { Model } from "@/api/model/provider/model.js";
import { DefaultModelSettings } from "../../src/internal/domain/manager/provider/default-model-settings.manager.js";

/**
 * Minimal stub for agent-runner tests：对任意 id 返回一条**启用**的假实体。
 *
 * run 前奏对悬空/已关闭引用 fail-fast（PROVIDER_MODEL_UNAVAILABLE，无回落）后，
 * findById → null 会在发请求前被拦——本 stub 改回启用实体，让测试走到真正
 * 的被测路径；协议推断不受影响（stub providerId 非 builtin UUID → 仍回退
 * savedModelId 字符串推断）。要测「查不到」用
 * `{ ...noopModelRepository(), findById: async () => Result.ok(null) }`。
 */
export function noopModelRepository(): ModelPort {
    // DefaultModelSettings 原对象字面量已随对象装配补成类（登记内部行
    // defaultModelSettings）：无依赖、无内存状态，这里直构实例调 of——与
    // 行体 `() => new DefaultModelSettings()` 同形，不依赖取件口已绑定。
    const defaultModelSettings = new DefaultModelSettings();
    const stub = (id: string): Model => ({
        id,
        providerId: "stub-provider",
        vendorModelId: "stub-vendor-model",
        modelName: "stub model",
        settings: defaultModelSettings.of("stub-vendor-model"),
        enabled: true,
        createdAtMs: 0,
        updatedAtMs: 0,
    });
    return {
        listByProvider: async () => Result.ok([]),
        findById: async (id) => Result.ok(stub(id)),
        insert: async () => Result.ok(undefined),
        updateById: async () => Result.ok(undefined),
        deleteById: async () => Result.ok(false),
        deleteByProvider: async () => Result.ok(undefined),
    };
}
