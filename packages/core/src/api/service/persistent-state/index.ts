/**
 * 持久状态服务出口（`@novel-master/core/service/persistent-state`）：
 * 对 KKV 的稳定封装端口（非 UI 模块直连 KKV）。装配走
 * `@novel-master/core/registry`（`persistentState` 行）。
 *
 * service-rules §4.1 转真：服务接口真源是本目录
 * `port/persistent-state.port.ts` 的 {@link PersistentStateService}
 * （实现类 `impl/persistent-state.service.ts` 包 repo 逐方法转调）；
 * 原 repo 端口类型 `PersistentState` 的转出已撤（service-no-storage ①：
 * 服务层不 import internal/domain/repo，type-only 同算；类型标注消费方改引
 * {@link PersistentStateService}——方法面与 repo 端口逐字一致）。
 *
 * @module api/service/persistent-state
 */

export type { PersistentStateService } from "./port/persistent-state.port.js";
