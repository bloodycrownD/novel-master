/**
 * Workspace pointer persistence port：契约本体在
 * `domain/manager/persistent-state/persistent-state.port`，
 * 本文件只保留 service 侧既有导入路径（public barrel 与消费方不变）。
 *
 * @module service/persistent-state/persistent-state.port
 */

export type { PersistentState } from "@/domain/manager/persistent-state/persistent-state.port.js";
