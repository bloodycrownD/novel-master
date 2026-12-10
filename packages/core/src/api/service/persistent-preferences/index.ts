/**
 * 持久偏好服务出口（`@novel-master/core/service/persistent-preferences`）：
 * 对 KKV 的稳定封装端口（非 UI 模块直连 KKV）。装配走
 * `@novel-master/core/factory`（createPersistentPreferences）。
 *
 * @module api/service/persistent-preferences
 */

export type { DesktopUiPreferences, PersistentPreferences } from "./port/persistent-preferences.port.js";
