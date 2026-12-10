/**
 * 云端 status.json 类型（schemaVersion 1）。
 *
 * 类型真源住公开类型层（service-rules 裁决 M）；解析零件
 * `CloudSyncStatusParser` 住 `internal/domain/component/cloud-sync/`。
 *
 * @module api/model/cloud-sync/cloud-sync-status
 */

/** 租约锁 */
export type CloudSyncLock = {
    holderDeviceId: string;
    acquiredAt: string;
    expiresAt: string;
};

/** 远端 status.json 文档 */
export type CloudSyncStatus = {
    schemaVersion: 1;
    rev: number;
    snapshotKey?: string;
    snapshotSha256?: string;
    snapshotBytes?: number;
    uploadedAt?: string;
    uploadedByDeviceId?: string;
    lock: CloudSyncLock | null;
};

/** rev=0 且无快照时的默认远端状态 */
export const EMPTY_CLOUD_SYNC_STATUS: CloudSyncStatus = {
    schemaVersion: 1,
    rev: 0,
    lock: null,
};
