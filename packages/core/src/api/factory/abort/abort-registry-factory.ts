/**
 * 取消域装配出口（`@novel-master/core/factory` 经 abort 段）：注册表的值构造
 * 工厂（layer-exports-plan §3.2 abort 行 fct 段；scope 创建件 AbortScopeFactory
 * 因 apps 业务 service / ipc 直接消费，已归位 `@novel-master/core/common`）。
 * 类型面走 `@novel-master/core/model/abort`。
 *
 * @module api/factory/abort/abort-registry-factory
 */

export { AbortRegistryFactory } from "@/internal/domain/component/abort/abort-registry.js";
