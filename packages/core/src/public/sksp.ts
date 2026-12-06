/**
 * SKSP（Secret Key Storage Protocol）：异步密钥存储端口、驱动注册与组合实现。
 *
 * **读取优先级：** env 命中 > DB > null（env 未设置、空字符串或仅空白视为未命中）。
 * **写入不对称：** `set`/`delete` 仅作用于 DB；env 为只读覆盖层。
 * **开发陷阱：** 在 DB 中保存 apiKey 后，shell 环境变量仍可覆盖实际请求所用密钥。
 * **Mobile：** 生产运行时 composite 不传 env store。
 * **env 命名：** `NOVEL_MASTER_PROVIDER_<ID>_API_KEY`（见 {@link SkspRefToEnv.toEnvVar}）。
 * **备份：** `sksp_secrets` 含平台绑定密文；跨用户/设备恢复可能 DECRYPT_FAILED；
 *   完整备份导出可能含密文（产品层策略见 db-backup 迭代）。
 *
 * 零 native 依赖；平台驱动通过 {@link SkspRegistry.register} 注册。
 * {@link SkspFactory} 供 CI/脚本使用（无 native）。
 *
 * CLI/Desktop 可选 `NM_SKSP_DISABLE_ENV=1` 关闭 env 层以降低信任面。
 *
 * 密钥保管是一个 domain 功能（不是基础设施）：契约在 `model/sksp`、纯逻辑在
 * `component/sksp`、表访问在 `repo/sksp`、工厂编排在本入口引用的
 * `manager/sksp`。Node 平台加密件（AES-GCM、钥匙串主密钥）只经
 * `@novel-master/core/sksp-node` 暴露，不在本入口的依赖闭包内。
 *
 * @module public/sksp
 */

export type { SecretStore } from "../domain/model/sksp/secret-store.js";
export { SkspError, SkspRefAssert } from "../domain/model/sksp/sksp-error.js";
export type { SkspErrorCode } from "../domain/model/sksp/sksp-error.js";
export { SkspRegistry } from "../domain/component/sksp/registry.js";
export type { SkspDriver } from "../domain/component/sksp/registry.js";
export { SkspFactory } from "../domain/manager/sksp/sksp-factory.manager.js";
export type { EnvSecretStoreLike } from "../domain/manager/sksp/sksp-factory.manager.js";
export { SkspRefToEnv } from "../domain/component/sksp/ref-to-env.js";
export { SkspEnvOverride } from "../domain/component/sksp/env-override.js";
export { BaseSqliteSecretStore } from "../domain/repo/sksp/base-sqlite-secret-store.js";
export type { SkspCryptoStrategy } from "../domain/model/sksp/sksp-strategy.js";
export { SkspPlatform } from "../domain/component/sksp/platform.js";
export type { PlatformSkspName } from "../domain/component/sksp/platform.js";
