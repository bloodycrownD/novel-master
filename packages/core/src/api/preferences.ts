/**
 * PersistentPreferences 偏好键常量的公共出口（`@novel-master/core/preferences` 子路径）。
 *
 * 主 barrel 的键常量段是 core 内部消费的承诺面；两端设置入口（desktop renderer
 * / mobile）无法 import 主 barrel（renderer 浏览器 bundle），经本子路径取同一
 * 常量与读取口径——「core/mobile/desktop 三处引用同一常量」（变更点 41）的落点。
 *
 * @module public/preferences
 */

export { PREF_KEY_VFS_VERSION_RETENTION_LIMIT, VFS_VERSION_RETENTION_DEFAULT, VfsVersionRetention } from "../internal/domain/model/persistent-preferences/preference-keys.js";
