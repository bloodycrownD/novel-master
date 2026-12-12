/**
 * Workspace pointer persistence port 契约本体（KKV module `nm-workspace-state`；
 * service/persistent-state/persistent-state.port 只保留既有导入路径）。
 *
 * 接口归位 model（服务层不碰存储守卫：api/service 不直取 repo 面类型），本文件
 * 只保留既有导入路径的转出。
 *
 * @module domain/repo/persistent-state/persistent-state.port
 */

export type { PersistentState } from "@/api/model/persistent-state/persistent-state.js";
