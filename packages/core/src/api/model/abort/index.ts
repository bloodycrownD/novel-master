/**
 * 取消域数据契约出口（`@novel-master/core/model/abort`）：scope / key 工厂
 * 常量的类型面。值构造：`AbortScopeFactory` 走 `@novel-master/core/common`
 * （apps 业务 service / ipc 直接消费）；统一错误构造器 `AbortError` 走
 * `@novel-master/core/common`（layer-exports-plan §3.2 abort 行）。
 *
 * 注册表（`AbortRegistry` / `AgentAbortRegistry`）随存储收回核心
 * （service-rules §4.1）不再出厂：类型真源在 api/common/cancel/abort-scope.ts
 * （工厂旁），值构造在核心内部（internal/domain/component/abort/），
 * `ABORT_KEY.*` 键空间常量保留在本出口。
 *
 * @module api/model/abort
 */

export type { AbortScope, LongTaskHooks } from "@/api/common/cancel/abort-scope.js";
export { ABORT_KEY } from "./abort-key.js";
