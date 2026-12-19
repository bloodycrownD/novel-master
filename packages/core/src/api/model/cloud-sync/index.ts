/**
 * 云同步域数据契约出口（`@novel-master/core/model/cloud-sync`，service-rules
 * 裁决 M 新建目录）：status 文档类型、配置读写面类型、连接测试终态与记账值
 * 编解码。解析零件与键面真源在核心内部（component / manager），不经本出口转出。
 *
 * @module api/model/cloud-sync
 */

export type { CloudSyncLock, CloudSyncStatus } from "./cloud-sync-status.js";
export { EMPTY_CLOUD_SYNC_STATUS } from "./cloud-sync-status.js";
export type { CloudSyncConfig, CloudSyncConfigInput, CloudSyncStorageConfig, CloudSyncTestOutcome } from "./cloud-sync-config.js";
export { CLOUD_SYNC_SECRET_REF } from "./cloud-sync-config.js";
export type { CloudSyncRecordOutcome } from "./cloud-sync-record.js";
export { CloudSyncRecordedResult } from "./cloud-sync-record.js";
