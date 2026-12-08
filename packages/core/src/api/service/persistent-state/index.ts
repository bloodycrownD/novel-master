/**
 * 持久状态服务出口（`@novel-master/core/service/persistent-state`）：
 * 对 KKV 的稳定封装端口（非 UI 模块直连 KKV）。装配走
 * `@novel-master/core/factory`（PersistentStateFactory）。
 *
 * @module api/service/persistent-state
 */

export type { PersistentState } from "@/internal/domain/repo/persistent-state/port/persistent-state.port.js";
