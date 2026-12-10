/**
 * 云同步服务端口：配置读写与连接测试经 `cloudSyncRepo` 仓储行转调核心服务；
 * pull / push 由 `CloudSyncFlow` 组装平台 IO 端口后一行转调核心 syncNow；
 * progressUi 是纯函数映射对象（住 `@/lib/logic/cloud-sync/cloud-sync-progress-ui`）。
 * pull / push 的调用方契约住 `@/lib/model/cloud-sync/cloud-sync-transfer`。
 * 实现住 `impl/cloud-sync.service.ts`（服务面）与 `impl/cloud-sync-coordinator.ts`（流程）。
 *
 * @module lib/service/cloud-sync/port/cloud-sync.port
 */
import type {AppError, Result} from '@novel-master/core/common';
import type {ObjectStoragePort} from '@novel-master/core/driver/cloud-sync';
import type {CloudSyncConfig, CloudSyncConfigInput, CloudSyncTestOutcome} from '@novel-master/core/model/cloud-sync';
import type {CloudSyncService as CloudSyncCoreService} from '@novel-master/core/service/cloud-sync';
import type {CloudSyncStatusView} from '@/lib/model/cloud-sync/cloud-sync-status-view';
import type {CloudSyncPullOptions, CloudSyncPullOutcome, CloudSyncPushOptions, Rebootstrap} from '@/lib/model/cloud-sync/cloud-sync-transfer';
import type {CloudSyncProgressUi} from '@/lib/logic/cloud-sync/cloud-sync-progress-ui';
import type {DbBackupService} from '@/lib/service/service-set.port';

/** 平台存储组装口：由非密字段组装 S3 存储客户端；SK 明文由装配期闭包（secretStore）解析，缺收 `CLOUD_SYNC_NOT_CONFIGURED`。 */
export type CloudSyncStorageCreate = (base: {endpoint: string; bucket: string; region: string; accessKeyId: string; forcePathStyle?: boolean}) => Promise<Result<ObjectStoragePort, AppError>>;

/** 云同步装配缝（bootstrap 经 createCloudSyncStorageIo 组装后存 runtime 条目 `cloudSyncSeams`）：核心服务实例 + pull/push 用的存储组装口。 */
export type CloudSyncSeams = {service: CloudSyncCoreService; createStorage: CloudSyncStorageCreate};

/** 云同步服务依赖（成员名 = 登记表条目名，registry.ts 的 cloudSync 行 pick 同名）：核心服务经 cloudSyncRepo 仓储行（§3.2 #7），dbBackup 供快照导出导入平台段，createStorage 取自 cloudSyncSeams。 */
export type CloudSyncServiceDeps = {cloudSyncRepo: CloudSyncCoreService; createStorage: CloudSyncStorageCreate; dbBackup: DbBackupService};

export interface CloudSyncService {
    /** 默认路径前缀（「未配置时展示值」，与核心键面同源字面量）。 */
    readonly defaultPathPrefix: string;
    /** 进度事件 → UI 文案与阶段进度。 */
    readonly progressUi: typeof CloudSyncProgressUi;
    /** 配置全量读写面（核心 config manager：KKV 非密钥字段 + 密钥在位标记 + 本机同步记账）。 */
    getConfig(): Promise<Result<CloudSyncConfig, AppError>>;
    /** 保存配置：端上本地化非空预检后转调核心（四项校验 + UUIDv4 设备号生成 + 路径前缀归一 + SKSP 写；SK 留空且已存 = 沿用已存密钥）。 */
    saveConfig(input: CloudSyncConfigInput): Promise<Result<CloudSyncConfig, AppError>>;
    /** 测试 S3 连接（核心探针端口，HeadBucket 或 ListObjectsV2 兜底，测已落库配置；行组件 commit 模式下表单 = 已落库值）。 */
    testConnection(): Promise<Result<CloudSyncTestOutcome, AppError>>;
    /** 读取本机状态与云端 rev，供 Profile 展示。已知失败沿 `Result.err` 上行；云端 rev 读不到按缺省 0 收。 */
    getStatusView(): Promise<Result<CloudSyncStatusView, AppError>>;
    /** 取消在途同步任务（核心 cancelSync 中止 `ABORT_KEY.cloudSync('local')` 登记的作用域，键空间不变）。 */
    cancel(): void;
    /** 从云端拉取快照并导入（换库 → 等重建完成 → 记账 → 放互斥令牌的时序在核心 flow manager）。 */
    pull(onRebootstrap: Rebootstrap, options?: CloudSyncPullOptions): Promise<Result<CloudSyncPullOutcome, AppError>>;
    /** 推送本机快照到云端（不触发 rebootstrap）。 */
    push(options?: CloudSyncPushOptions): Promise<Result<{rev: number}, AppError>>;
}
