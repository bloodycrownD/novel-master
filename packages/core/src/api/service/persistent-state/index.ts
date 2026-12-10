/**
 * 持久状态服务出口（`@novel-master/core/service/persistent-state`）：
 * 对 KKV 的稳定封装端口（非 UI 模块直连 KKV）。装配走
 * `@novel-master/core/factory`（PersistentStateFactory）。
 *
 * service-rules §4.1 转真：服务接口真源是本目录
 * `port/persistent-state.port.ts` 的 {@link PersistentStateService}
 * （实现类 `impl/persistent-state.service.ts` 包 repo 逐方法转调）；
 * repo 端口类型 `PersistentState` 保留转出（既有消费方的类型标注面，
 * 与 {@link PersistentStateService} 结构一致）。
 *
 * @module api/service/persistent-state
 */

export type { PersistentStateService } from "./port/persistent-state.port.js";
export type { PersistentState } from "@/internal/domain/repo/persistent-state/port/persistent-state.port.js";