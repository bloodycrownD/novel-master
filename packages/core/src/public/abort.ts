/**
 * 取消域公开入口（signal-abort-scope spec §二）：只读视图 / 可驱动 scope /
 * 注册表 / key 工厂，以及 `AbortError.create` 的统一出口。
 *
 * `AbortReason` / `Interrupt` 走 `@novel-master/core/errors`；
 * `isAbortLikeError` 走 `@novel-master/core/llm-protocol`。
 *
 * @module public/abort
 */

export type { AbortScope, AbortSignalView, LongTaskHooks } from "../domain/component/abort/abort-scope.js";
export { ABORT_KEY } from "../domain/component/abort/abort-key.js";
export { AbortScopeFactory } from "../domain/component/abort/create-abort-scope.js";
export { AbortError } from "../infra/abort/create-abort-error.js";
export { AbortRegistryFactory } from "../domain/component/abort/create-abort-registry.js";
export type { AbortRegistry } from "../domain/component/abort/abort-registry.port.js";
