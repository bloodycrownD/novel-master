/**
 * 云同步域数据契约出口（`@novel-master/core/model/cloud-sync`，service-rules
 * 裁决 M 新建目录）：status 文档类型、配置读写面类型与连接测试终态。
 * 解析零件与键面真源在核心内部（component / manager），不经本出口转出。
 *
 * @module api/model/cloud-sync
 */

export type { CloudSyncLock, CloudSyncStatus } from "./cloud-sync-status.js";
export { EMPTY_CLOUD_SYNC_STATUS } from "./cloud-sync-status.js";
export type { CloudSyncConfig, CloudSyncConfigInput, CloudSyncStorageConfig, CloudSyncTestOutcome } from "./cloud-sync-config.js";
