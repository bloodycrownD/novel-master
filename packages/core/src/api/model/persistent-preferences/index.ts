/**
 * 偏好键常量出口（`@novel-master/core/model/persistent-preferences`）：
 * VFS 版本保留上限的键常量与读取口径类型——「core/mobile/desktop 三处引用
 * 同一常量」（变更点 41）的落点。
 *
 * @module api/model/persistent-preferences
 */

export { PREF_KEY_VFS_VERSION_RETENTION_LIMIT, VFS_VERSION_RETENTION_DEFAULT } from "./preference-keys.js";
// VfsVersionRetention 本体是 const 解析器（parse 归一口径），desktop 经值消费；
// export type 会让消费方 TS1362（值用法撞 type-only 导出）。
export { VfsVersionRetention } from "./preference-keys.js";
