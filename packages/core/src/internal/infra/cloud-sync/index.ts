/**
 * 跨端云同步：协调器、锁、status schema、端口转出（对象存储端口定义住
 * api/driver/cloud-sync）与导入换代哨兵。
 *
 * @module infra/cloud-sync
 */

export type {
    ObjectStorageHeadResult,
    ObjectStoragePort,
} from "@/api/driver/cloud-sync.js";
export type { DbSyncPort } from "./ports/db-sync.port.js";

export { EMPTY_CLOUD_SYNC_STATUS } from "@/api/model/cloud-sync/cloud-sync-status.js";
export type { CloudSyncLock, CloudSyncStatus } from "@/api/model/cloud-sync/cloud-sync-status.js";
export type { CloudSyncConfigInput } from "@/api/model/cloud-sync/cloud-sync-config.js";

export {
    CloudSyncLease,
    DEFAULT_LEASE_SECONDS,
} from "./logic/lock.js";

export { CloudSyncPaths } from "./logic/paths.js";

export { CloudSyncCoordinator, DefaultPushAgentMutex } from "./impl/cloud-sync-coordinator.js";
export type {
    CloudSyncCoordinatorDeps,
    CloudSyncEngineDeps,
    PullOptions,
    PullResult,
    PushOptions,
    PushResult,
} from "./impl/cloud-sync-coordinator.js";
