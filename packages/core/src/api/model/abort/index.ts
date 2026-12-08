/**
 * 取消域数据契约出口（`@novel-master/core/model/abort`）：scope / 注册表 /
 * key 工厂常量的类型面。值构造：`AbortScopeFactory` 走
 * `@novel-master/core/common`（apps 业务 service / ipc 直接消费），
 * `AbortRegistryFactory` 走 `@novel-master/core/factory`；统一错误构造器
 * `AbortError` 走 `@novel-master/core/common`（layer-exports-plan §3.2 abort 行）。
 *
 * @module api/model/abort
 */

export type { AbortScope, LongTaskHooks } from "@/internal/domain/component/abort/abort-scope.js";
export { ABORT_KEY } from "@/internal/domain/component/abort/abort-key.js";
export type { AbortRegistry } from "@/internal/domain/component/abort/abort-registry.js";
export type { AgentAbortRegistry } from "@/internal/infra/abort/agent-abort-registry.js";
