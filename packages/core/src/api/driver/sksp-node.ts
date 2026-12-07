/**
 * SKSP Node 端共享实现（`@novel-master/core/sksp-node`）：钥匙串主密钥工厂
 * 与 `sksp_secrets` 行列解码。
 *
 * 只对 Node 平台包（sksp-linux / sksp-mac / sksp-windows）开放。**禁止**从
 * `../sksp.js`（`@novel-master/core/sksp`）再导出——本入口引用的 manager 件
 * 依赖 `node:crypto`，进了 React Native bundle 会解析失败：mobile 的 Metro
 * 只给 stream / buffer / fs 配了垫片（见 apps/mobile/metro.config.js 的
 * nodeBuiltinAliases），而 core 的既有约定是 RN 图里不引用 node:crypto。
 * `SkspRowBinary` 只用 Node 全局 `Buffer`（Metro 有 buffer 垫片），实现住
 * internal/domain/component/sksp。
 *
 * `AesGcm` 零外部引用，收敛回 internal/domain/manager/sksp/aes-gcm.manager.ts，
 * 不进公开面。
 *
 * @module api/driver/sksp-node
 */

export { SkspRowBinary } from "../../internal/domain/component/sksp/row-binary.js";
export { SkspNodeFactory } from "../../internal/domain/manager/sksp/sksp-node-factory.manager.js";
