import { Result } from "../../src/api/common/errors/result.js";
import type { ModelPort } from "../../src/internal/domain/repository/model/port/model.port.js";
import { Model } from "../../src/api/model/provider/model.js";
import { ModelDefaultSettingsFactory } from "../../src/internal/domain/component/model/model-default-settings.factory.js";

/**
 * Minimal stub for agent-runner tests：对任意 id 返回一条**启用**的假实体。
 *
 * run 前奏对悬空/已关闭引用 fail-fast（PROVIDER_MODEL_UNAVAILABLE，无回落）后，
 * queryById → null 会在发请求前被拦——本 stub 改回启用实体，让测试走到真正
 * 的被测路径；协议推断不受影响（stub providerId 非 builtin UUID → 仍回退
 * savedModelId 字符串推断）。要测「查不到」用
 * `{ ...noopModelRepository(), queryById: async () => Result.ok(null) }`。
 */
export function noopModelRepository(): ModelPort {
    const stub = (id: string): Model => new Model(id, "stub-provider", "stub-vendor-model", "stub model", ModelDefaultSettingsFactory.of("stub-vendor-model"), true, 0, 0);
    return {
        queryByParams: async () => Result.ok([stub("stub-model")]),
        queryById: async (params) => Result.ok(stub(params.id ?? "stub-model")),
        queryEstimatorById: async () => Result.ok(null),
        insert: async () => Result.ok(undefined),
        updateByParams: async () => Result.ok(0),
        deleteByParams: async () => Result.ok(0),
        dumpBackupRows: async () => Result.ok([]),
        scrubBackupRows: async () => Result.ok(undefined),
        restoreBackupRows: async () => Result.ok(undefined),
    };
}
