/**
 * 云同步配置数据契约（desktop / mobile 共用单一类型；service-rules 裁决 M 落公开类型层）。
 *
 * 键面真源在 `internal/domain/manager/cloud-sync/cloud-sync-config.manager.ts`
 * （KKV module `nm-cloud-sync` + secret 表 `cloud-sync/s3-secret-key`，红线 R1 逐字迁移）。
 *
 * @module api/model/cloud-sync/cloud-sync-config
 */

/** 云同步访问密钥在 secret 表里的名字。 */
export const CLOUD_SYNC_SECRET_REF = "cloud-sync/s3-secret-key";

/** 保存云同步配置的输入（含明文 SK，仅写入时短暂存在内存）。 */
export interface CloudSyncConfigInput {
    endpoint: string;
    bucket: string;
    region: string;
    pathPrefix: string;
    accessKeyId: string;
    /** 留空表示保留已存密钥（由各端 store 的校验策略决定是否允许）。 */
    secretAccessKey?: string;
    forcePathStyle: boolean;
    deviceLabel?: string;
}

/**
 * 云同步配置全量读写面：KKV 非密钥字段 + 密钥在位标记 + 本机同步记账。
 *
 * `enabled` 是 desktop 链路专属键（mobile 不触达，A12 口径）；
 * 五个记账字段由 flow manager 在 pull/push 收口时写入。
 */
export type CloudSyncConfig = {
    endpoint: string;
    bucket: string;
    region: string;
    pathPrefix: string;
    accessKeyId: string;
    forcePathStyle: boolean;
    deviceId: string;
    deviceLabel: string;
    /** secret 表 是否已存 Secret Access Key（不含明文）。 */
    hasSecretKey: boolean;
    enabled: boolean;
    lastSyncedRev: number;
    lastPullAt: string;
    lastPushAt: string;
    lastPullResult: string;
    lastPushResult: string;
};

/** 连接测试终态：`via` 记录实际探通的探测方式（HeadBucket 直探 / ListObjectsV2 兜底）。 */
export type CloudSyncTestOutcome = {
    via: "HeadBucket" | "ListObjectsV2";
};

/**
 * 对象存储驱动配置（核心内形状；结构与两端驱动包的 S3StorageConfig 兼容，
 * core 不引驱动包——两端 createStorage/probeStorage 端口实现按结构接收）。
 */
export type CloudSyncStorageConfig = {
    endpoint: string;
    region: string;
    bucket: string;
    accessKeyId: string;
    secretAccessKey: string;
    forcePathStyle?: boolean;
};
