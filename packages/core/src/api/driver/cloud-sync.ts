/**
 * cloud-sync 驱动出口：对象存储端口与登记入口（实现由 cloud-sync-driver-s3
 * 小包经 {@link ObjectStorageRegistry.register} 登记后，协调器与管理器经
 * `resolve()` 取用）。四个类型逐字搬入：ObjectStoragePort /
 * ObjectStorageHeadResult 搬自原 internal/infra/cloud-sync/ports/object-storage.port.ts，
 * CloudSyncStorageFactory / CloudSyncStorageProbe 搬自原
 * api/service/cloud-sync/port/cloud-sync.port.ts 与
 * internal/domain/manager/cloud-sync/cloud-sync-config.manager.ts。
 *
 * @module api/driver/cloud-sync
 */

import { createDriverRegistry } from "@/internal/infra/driver-registry.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { CloudSyncStorageConfig, CloudSyncTestOutcome } from "@/api/model/cloud-sync/cloud-sync-config.js";

/** Head 对象结果 */
// nm-style: keep-public — packages/core/src/index.ts 主入口再导出的公共类型契约（无生产直引）
export type ObjectStorageHeadResult = {
    exists: boolean;
    etag?: string;
    bytes?: number;
};

/**
 * S3 兼容对象存储抽象；条件 PUT 由驱动映射 If-Match / IfNoneMatch。
 */
export interface ObjectStoragePort {
    head(key: string): Promise<ObjectStorageHeadResult>;
    get(key: string): Promise<{ body: Uint8Array; etag: string }>;
    put(
        key: string,
        body: Uint8Array,
        options?: { ifMatch?: string; ifNoneMatch?: string }
    ): Promise<Result<{ etag: string }, AppError>>;
    /** 从本地文件上传对象（可选；协调器在 Push 时优先于 bytes 路径） */
    putFile?(
        key: string,
        filePath: string,
        options?: { ifMatch?: string; ifNoneMatch?: string }
    ): Promise<Result<{ etag: string }, AppError>>;
    /** 下载对象到本地文件（可选；协调器在 Pull 时优先于内存路径） */
    getToPath?(key: string, destPath: string): Promise<Result<{ etag: string }, AppError>>;
}

/** 存储驱动工厂端口（平台驱动面：desktop S3ObjectStorage / mobile AwsRnS3Client 经装配注入）。 */
export type CloudSyncStorageFactory = (config: CloudSyncStorageConfig) => ObjectStoragePort;

/** 连接测试探针端口（平台驱动面，两端装配注入：desktop aws-sdk / mobile AwsRnS3Client 各自 HeadBucket→ListObjectsV2 与错误映射保留）。 */
export type CloudSyncStorageProbe = (config: CloudSyncStorageConfig) => Promise<Result<CloudSyncTestOutcome, AppError>>;

/** 对象存储驱动登记入口：驱动的形状就是原 `cloudSyncStorage` 条目的 `createStorage` / `probeStorage` 两成员加 `name`（A.6）。 */
export const ObjectStorageRegistry = createDriverRegistry<{ readonly name: string; readonly createStorage: CloudSyncStorageFactory; readonly probeStorage: CloudSyncStorageProbe }>({ label: "ObjectStorage" });
