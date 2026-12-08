/**
 * 云同步配置与本机同步状态的跨层数据契约（不含 SK 明文）。
 * 读写函数面住 `lib/service/cloud-sync/impl/cloud-sync-config.service`。
 */

/** 对外展示的配置（不含 SK 明文） */
export type CloudSyncConfigPublic = {
    endpoint: string;
    bucket: string;
    region: string;
    pathPrefix: string;
    accessKeyId: string;
    forcePathStyle: boolean;
    deviceId: string;
    deviceLabel?: string;
    secretKeySet: boolean;
};

/** 本机同步状态（不含云端 rev，由 service 另行读取） */
export type CloudSyncLocalStatus = {
    configured: boolean;
    deviceId: string;
    lastSyncedRev: number;
    lastPullAt?: string;
    lastPushAt?: string;
    lastPullResult?: string;
    lastPushResult?: string;
};

/** 本机状态与云端 rev 的合成视图：Profile 页展示用，suggestPull 表示云端比本机新。 */
export type CloudSyncStatusView = CloudSyncLocalStatus & {
    remoteRev: number;
    suggestPull: boolean;
};

/** 更新本机 Pull/Push 结果与时间戳。 */
export type CloudSyncLocalStatusPatch = {
    lastSyncedRev?: number;
    lastPullAt?: string;
    lastPushAt?: string;
    lastPullResult?: string;
    lastPushResult?: string;
};
