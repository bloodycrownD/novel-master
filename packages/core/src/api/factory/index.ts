/**
 * 根出口的装配工厂归置点（api/internal 重组 §5）：根面 `@novel-master/core`
 * 的工厂类符号统一从这里转出（api 是声明面，只转出 internal 的实现，不写逻辑）。
 */

/**
 * 启动与迁移：Novel Master 运行时基础建表。
 */
export { NovelMasterBootstrap } from "../../internal/bootstrap/novel-master-bootstrap.js";

/**
 * 偏好与持久状态：对 KKV 的稳定封装（非 UI 模块直连 KKV）。
 */
export { PersistentStateFactory } from "../../internal/bootstrap/persistent-state/create-persistent-state.js";
export { createPersistentPreferences } from "../../internal/bootstrap/persistent-preferences/create-persistent-preferences.js";
