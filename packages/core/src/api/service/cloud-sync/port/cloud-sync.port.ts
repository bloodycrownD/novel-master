/**
 * 云同步服务端口（`@novel-master/core/service/cloud-sync`）：同步执行（flow
 * manager 编排）、配置读写面（config manager）、远端对象键派生与任务取消
 * （service-rules R12；成员签名定死，跨线按 §9.7 执行）。
 *
 * @module api/service/cloud-sync/port/cloud-sync.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { SecretStore } from "@/api/driver/sksp.js";
import type { KkvService } from "@/api/model/kkv/kkv.js";
import type { CloudSyncConfig, CloudSyncConfigInput, CloudSyncStorageConfig, CloudSyncTestOutcome } from "@/api/model/cloud-sync/cloud-sync-config.js";
import type { CloudSyncCoordinatorDeps, PullOptions, PullResult, PushOptions, PushResult } from "@/internal/infra/cloud-sync/impl/cloud-sync-coordinator.js";
import type { ObjectStoragePort } from "@/internal/infra/cloud-sync/ports/object-storage.port.js";
import type { CloudSyncPaths } from "@/internal/infra/cloud-sync/logic/paths.js";
import type { CloudSyncStorageProbe } from "@/internal/domain/manager/cloud-sync/cloud-sync-config.manager.js";

/**
 * 同步请求：方向 + 协调器依赖 + 对应操作入参。
 *
 * 协调器依赖（storage/dbSync/哈希/临时路径/换代回调）由调用方注入——与两端
 * 现装配同一形态；实例在 flow manager 内现造现用、不缓存（进程内单例语义不变）。
 */
export type CloudSyncPullRequest = { kind: "pull"; deps: CloudSyncCoordinatorDeps; options: PullOptions };
export type CloudSyncPushRequest = { kind: "push"; deps: CloudSyncCoordinatorDeps; options: PushOptions };

/** 存储驱动工厂端口（平台驱动面：desktop S3ObjectStorage / mobile AwsRnS3Client 经装配注入）。 */
export type CloudSyncStorageFactory = (config: CloudSyncStorageConfig) => ObjectStoragePort;

/** 云同步服务装配依赖（两端按 conn 装配段经工厂实参传入，§4.2「应用只传平台端口」口径）。 */
export type CloudSyncServiceDeps = {
    /** KKV 服务实例（两端 createKkvService({conn}) 现造；runtime 契约不再持有 kkv 字段）。 */
    kkv: KkvService;
    /** 密钥库端口（SkspFactory 注册平台驱动后的产物，装配输入型）。 */
    secretStore: SecretStore;
    /** 存储驱动工厂（readRemoteRev 编排用）。 */
    createStorage: CloudSyncStorageFactory;
    /** 连接测试探针（desktop aws-sdk HeadBucket→ListObjectsV2 / mobile AwsRnS3Client 同款，错误映射保留在两端实现）。 */
    probeStorage: CloudSyncStorageProbe;
};

/**
 * 云同步服务契约：同步执行、配置读写、连接测试、远端 rev 读取与任务取消。
 *
 * 实现是对 config manager / flow manager 的逐方法转调（rules §五）。
 */
export interface CloudSyncService {
    /** 拉取一轮：flow manager 编排（互斥/登记/记账/换代时序），业务失败沿 `Result.err` 透传。 */
    syncNow(request: CloudSyncPullRequest): Promise<Result<PullResult, AppError>>;
    /** 推送一轮：flow manager 编排，业务失败沿 `Result.err` 透传。 */
    syncNow(request: CloudSyncPushRequest): Promise<Result<PushResult, AppError>>;
    /** 远端对象键派生（status.json 键与快照键，与协调器同源）。 */
    readonly remotePaths: typeof CloudSyncPaths;
    /** 配置全量读写面（KKV 非密钥字段 + 密钥在位标记 + 本机同步记账 + enabled 现值）。 */
    getConfig(): Promise<Result<CloudSyncConfig, AppError>>;
    /** 保存配置：四项校验 + UUIDv4 设备号生成 + 路径前缀归一 + SKSP 写 SK。 */
    saveConfig(input: CloudSyncConfigInput): Promise<Result<CloudSyncConfig, AppError>>;
    /** 同步入口预检：五项齐才算已配置（不含 enabled）。 */
    isConfigured(): Promise<boolean>;
    /** 连接测试：S3 探测经注入端口（HeadBucket 直探 / ListObjectsV2 兜底）。 */
    testConnection(): Promise<Result<CloudSyncTestOutcome, AppError>>;
    /** 读取远端 status.json 的 rev（小镜像并入：head 不存在按 0 收，解析失败沿 `Result.err`）。 */
    readRemoteRev(): Promise<Result<number, AppError>>;
    /** 取消在途同步任务：中止 `ABORT_KEY.cloudSync(id)` 登记的作用域。 */
    cancelSync(id: string): void;
    /** enabled 键写入（desktop-only 链路，A12 口径：saveConfig 不触达 enabled，mobile 不调本成员）。 */
    setEnabled(enabled: boolean): Promise<void>;
    /**
     * 本机同步记账直通（lastSyncedRev / lastPullAt / lastPushAt / lastPullResult /
     * lastPushResult 五键；config manager patchLocalStatus 的端口面）。flow manager
     * 的换代记账经 syncNow deps 的 `patchLocalStatus` 活引用到达本成员——调用方
     * 每次 syncNow 现组装（当代服务槽），换代重建后记账不再拿旧代连接。
     */
    patchLocalStatus(patch: { lastSyncedRev?: number; lastPullAt?: string; lastPushAt?: string; lastPullResult?: string; lastPushResult?: string }): Promise<void>;
}
