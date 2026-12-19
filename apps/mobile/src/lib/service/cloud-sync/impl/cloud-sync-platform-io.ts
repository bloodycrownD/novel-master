/**
 * 云同步平台 IO（spec §3.4 保留项：RN 文件读 / AWS RN client）：SK 明文经核心
 * 密钥管理器（secretManager 行，CLOUD_SYNC_SECRET_REF）解析，存储侧未知错误在
 * 平台边界映射为 `CLOUD_SYNC_*` AppError（核心探针端口口径「错误映射保留在两端
 * 实现」），核心协调器与 flow manager 收到的已是带 descriptor 的域错误。装配段
 * （bootstrap）用 {@link CloudSyncPlatformIo.createCloudSyncStorageIo} 造
 * `cloudSyncSeams` 条目、把 {@link CloudSyncPlatformIo.probeCloudSyncStorage} 传给
 * 核心 CloudSyncServiceFactory。
 *
 * @module lib/service/cloud-sync/impl/cloud-sync-platform-io
 */
import {AppError, RequestAbort, Result} from '@novel-master/core/common';
import {CoreServices} from '@novel-master/core/registry';
import type {CloudSyncStorageFactory} from '@novel-master/core/driver/cloud-sync';
import type {ObjectStoragePort} from '@novel-master/core/driver/cloud-sync';
import {CLOUD_SYNC_SECRET_REF} from '@novel-master/core/model/cloud-sync';
import type {CloudSyncStorageConfig, CloudSyncTestOutcome} from '@novel-master/core/model/cloud-sync';
import {HeadBucketCommand, ListObjectsV2Command} from '@aws-sdk/client-s3';
import {S3ObjectStorage} from '@novel-master/cloud-sync-driver-s3';
import type {S3StorageConfig} from '@novel-master/cloud-sync-driver-s3';
import ReactNativeBlobUtil from 'react-native-blob-util';
import {Buffer} from 'buffer';
import {AwsRnS3Client} from '@/lib/infra/aws/aws-rn-s3-client';
import {CloudSyncSdkErrorMapper} from '@/lib/logic/cloud-sync/map-cloud-sync-sdk-error';
import type {CloudSyncStorageCreate} from '../port/cloud-sync.port';

/** 按完整 S3 配置组装带平台边界错误映射的存储客户端（fs 管线注入 react-native-blob-util，对应 A-26）。 */
function buildWrappedMobileStorage(config: S3StorageConfig): ObjectStoragePort {
    const storage = S3ObjectStorage.create(config, {
        client: AwsRnS3Client.create(config),
        // mobile 端注入基于 react-native-blob-util 的 FileSystemPort（对应 A-26）。
        fileSystem: {
            readFile: CloudSyncPlatformIo.readFileBytes,
            writeFile: async (path, bytes) => {
                await CloudSyncPlatformIo.mapStorageThrow(async () => {
                    await ReactNativeBlobUtil.fs.writeFile(path, Buffer.from(bytes).toString('base64'), 'base64');
                });
            },
        },
    });
    // 端口各方法包一层平台边界错误映射（put/putFile/getToPath 的 Result 通道原样转发）。
    const wrapped: ObjectStoragePort = {
        head: key => CloudSyncPlatformIo.mapStorageThrow(() => storage.head(key)),
        get: key => CloudSyncPlatformIo.mapStorageThrow(() => storage.get(key)),
        put: (key, body, options) => CloudSyncPlatformIo.mapStorageThrow(() => storage.put(key, body, options)),
    };
    if (typeof storage.putFile === 'function') wrapped.putFile = (key, filePath, options) => CloudSyncPlatformIo.mapStorageThrow(() => storage.putFile!(key, filePath, options));
    if (typeof storage.getToPath === 'function') wrapped.getToPath = (key, destPath) => CloudSyncPlatformIo.mapStorageThrow(() => storage.getToPath!(key, destPath));
    return wrapped;
}

// nm-style: keep-public — 云同步平台 IO 的收口 namespace（裸函数 gate p24）：装配缝与平台工具的单一入口面。
// nm-style: keep-namespace — 持泛型工具族（mapStorageThrow<T>）与密钥管理器读取的装配缝；object namespace 无私有成员面，转换会扩大公开面。
export const CloudSyncPlatformIo = {
    /** 平台边界错误映射：存储侧未知错误（含 fs 异常）转成 CLOUD_SYNC_* AppError 后上抛，取消信号原样透传不进映射。 */
    mapStorageThrow: async <T>(io: () => Promise<T>): Promise<T> => {
        try {
            return await io();
        } catch (error) {
            // nm-throw: keep — 平台端口契约：ObjectStoragePort head/get 与 FileSystemPort 无失败通道（put/putFile/getToPath 走 Result），取消（不是错误）以 AbortError 原样上抛，依赖方是核心协调器 / flow manager 的 catch（RequestAbort.isAbortLikeError 分流为取消终态）。
            if (RequestAbort.isAbortLikeError(error)) throw error;
            // nm-throw: keep — 同上端口契约：存储侧未知错误在此映射为 CLOUD_SYNC_* AppError 后原样上抛，由核心协调器 / flow manager 的 catch 收口（core 探针端口口径「错误映射保留在两端实现」）。
            throw CloudSyncSdkErrorMapper.map(error);
        }
    },

    /** 读取文件字节（base64 往返，避免整包二进制字符串进 JS 堆）。 */
    readFileBytes: async (path: string): Promise<Uint8Array> => {
        return CloudSyncPlatformIo.mapStorageThrow(async () => {
            const base64 = await ReactNativeBlobUtil.fs.readFile(path, 'base64');
            return new Uint8Array(Buffer.from(base64, 'base64'));
        });
    },

    /** 读取文件大小（stat.size）。 */
    getFileSize: async (path: string): Promise<number> => {
        return CloudSyncPlatformIo.mapStorageThrow(async () => {
            const stat = await ReactNativeBlobUtil.fs.stat(path);
            return Number(stat.size);
        });
    },

    /**
     * 组装手机端云同步存储 IO 装配缝：`createStorage` 由非密字段组装 S3 客户端
     * （SK 经核心密钥管理器 secretManager 按 CLOUD_SYNC_SECRET_REF 读取，缺收
     * `CLOUD_SYNC_NOT_CONFIGURED`，fs 管线注入 react-native-blob-util 实现），供
     * bootstrap 装配 `cloudSyncSeams` 条目；`createStorageFromConfig` 是核心
     * `CloudSyncServiceFactory` 的存储工厂端口形状（config 已由核心
     * buildStorageConfig 组齐含 SK 明文，直接组装），readRemoteRev 编排消费。
     */
    // nm-style: keep-public — 装配缝收口（p24 裸函数 gate 的 namespace 形态）：唯一调用点 bootstrap 装配段造 cloudSyncSeams 条目，密钥管理器读取 + 双工厂口内联会散进 bootstrap。
    createCloudSyncStorageIo: (): {createStorage: CloudSyncStorageCreate; createStorageFromConfig: CloudSyncStorageFactory} => {
        const secretManager = CoreServices.get('secretManager');
        const createStorage: CloudSyncStorageCreate = async base => {
            const secretKey = await secretManager.queryByRef(CLOUD_SYNC_SECRET_REF);
            if (!secretKey.ok || secretKey.value == null || secretKey.value.length === 0) return Result.err(new AppError('CLOUD_SYNC_NOT_CONFIGURED'));
            return Result.ok(buildWrappedMobileStorage({endpoint: base.endpoint, bucket: base.bucket, region: base.region, accessKeyId: base.accessKeyId, secretAccessKey: secretKey.value, forcePathStyle: base.forcePathStyle}));
        };
        const createStorageFromConfig: CloudSyncStorageFactory = config => buildWrappedMobileStorage({endpoint: config.endpoint, bucket: config.bucket, region: config.region, accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey, forcePathStyle: config.forcePathStyle});
        return {createStorage, createStorageFromConfig};
    },

    /** 核心探针端口实现（bootstrap 传入 CloudSyncServiceFactory 的 probeStorage）：AwsRnS3Client HeadBucket 直探 → ListObjectsV2 兜底，存储侧故障映射后沿 `Result.err` 上行。 */
    probeCloudSyncStorage: async (config: CloudSyncStorageConfig): Promise<Result<CloudSyncTestOutcome, AppError>> => {
        const client = AwsRnS3Client.create(config);
        try {
            await client.send(new HeadBucketCommand({Bucket: config.bucket}));
            return Result.ok({via: 'HeadBucket'});
        } catch (headError) {
            try {
                await client.send(new ListObjectsV2Command({Bucket: config.bucket, MaxKeys: 1}));
                return Result.ok({via: 'ListObjectsV2'});
            } catch (listError) {
                return Result.err(CloudSyncSdkErrorMapper.map(listError ?? headError));
            }
        }
    },
} as const;
