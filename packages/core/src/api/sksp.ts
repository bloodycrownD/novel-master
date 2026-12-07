/**
 * SKSP（Secret Key Storage Protocol，`@novel-master/core/sksp`）：异步密钥
 * 存储端口、驱动注册与组合实现。
 *
 * **读取优先级：** env 命中 > DB > null（env 未设置、空字符串或仅空白视为未命中）。
 * **写入不对称：** `set`/`delete` 仅作用于 DB；env 为只读覆盖层。
 * **开发陷阱：** 在 DB 中保存 apiKey 后，shell 环境变量仍可覆盖实际请求所用密钥。
 * **Mobile：** 生产运行时 composite 不传 env store。
 * **env 命名：** `NOVEL_MASTER_PROVIDER_<ID>_API_KEY`（env 变量推导见
 *   internal/domain/component/sksp/ref-to-env.ts 的 toEnvVar）。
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
 * 只放行 apps / 兄弟包实际具名引用的符号；`SkspRefAssert` / `SkspRefToEnv` /
 * `SkspEnvOverride` 与 `SkspErrorCode` / `SkspDriver` / `EnvSecretStoreLike`
 * 零外部引用，收敛回 internal 原处。
 *
 * @module api/sksp
 */

export type { SecretStore } from "../internal/domain/model/sksp/secret-store.js";
export { SkspError } from "../internal/domain/model/sksp/sksp-error.js";
export { SkspRegistry } from "../internal/domain/component/sksp/registry.js";
export { SkspFactory } from "../internal/domain/manager/sksp/sksp-factory.manager.js";
export { BaseSqliteSecretStore } from "../internal/domain/repo/sksp/base-sqlite-secret-store.js";
export { SkspPlatform } from "../internal/domain/component/sksp/platform.js";
export type { SkspCryptoStrategy } from "../internal/domain/model/sksp/sksp-strategy.js";
export type { PlatformSkspName } from "../internal/domain/component/sksp/platform.js";
