/**
 * 偏好键常量出口（`@novel-master/core/model/persistent-preferences`）：
 * VFS 版本保留上限的键常量与读取口径类型——「core/mobile/desktop 三处引用
 * 同一常量」（变更点 41）的落点。
 *
 * @module api/model/persistent-preferences
 */

export { PREF_KEY_VFS_VERSION_RETENTION_LIMIT, VFS_VERSION_RETENTION_DEFAULT } from "@/internal/domain/model/persistent-preferences/preference-keys.js";
export type { VfsVersionRetention } from "@/internal/domain/model/persistent-preferences/preference-keys.js";
