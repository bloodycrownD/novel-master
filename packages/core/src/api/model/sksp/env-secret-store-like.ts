/**
 * SKSP 公开类型层（`@novel-master/core/model/sksp`）：环境密钥库形态契约
 * （EnvSecretStoreLike）。定义逐字搬自 internal/domain/manager/sksp/
 * sksp-factory.manager.ts（di 登记表：CoreEntries.skspEnv 条目的值形态，
 * 桌面按 NM_SKSP_DISABLE_ENV 开关装入）；internal 反向引用本定义，只搬类型，
 * 不带逻辑（EnvSecretStore 实现本体仍在 manager 层，不进公开面）。
 *
 * @module api/model/sksp/env-secret-store-like
 */

/** Env-backed store: get/has only (no set/delete). */
export interface EnvSecretStoreLike {
    get(ref: string): Promise<string | null>;
    has(ref: string): Promise<boolean>;
}
