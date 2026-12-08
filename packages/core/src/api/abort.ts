/**
 * 取消域公开入口（signal-abort-scope spec §二）：可驱动 scope /
 * 注册表 / key 工厂，以及 `AbortError.create` 的统一出口。
 *
 * `AbortReason` / `Interrupt` 走 `@novel-master/core/errors`；
 * `isAbortLikeError` 走 `@novel-master/core/llm-protocol`。
 *
 * @module api/abort
 */

export type { AbortScope, LongTaskHooks } from "../internal/domain/component/abort/abort-scope.js";
export { ABORT_KEY } from "../internal/domain/component/abort/abort-key.js";
export { AbortScopeFactory } from "../internal/domain/component/abort/create-abort-scope.js";
export { AbortError } from "../internal/infra/abort/create-abort-error.js";
export { AbortRegistryFactory, AbortRegistry } from "../internal/domain/component/abort/abort-registry.js";
export type { AgentAbortRegistry } from "../internal/infra/abort/agent-abort-registry.js";
