/**
 * 云同步配置服务端口：KKV `nm-cloud-sync` 存非密钥字段、SKSP 存 Secret Access Key
 * 的读写方法面。页面经 `Services.get().cloudSync.config` 取用；数据契约（对外配置、
 * 本机状态、状态补丁）住 `lib/model/cloud-sync/cloud-sync-status-view`。实现住
 * `impl/cloud-sync-config.service.ts`。
 */
import type {CloudSyncConfigInput} from '@novel-master/core/driver/cloud-sync';
import type {AppError, Result} from '@novel-master/core/common';
import type {S3StorageConfig} from '@novel-master/cloud-sync-driver-s3';
import type {SecretStore} from '@novel-master/core/driver/sksp';
import type {KkvService} from '@novel-master/core/service/kkv';
import type {CloudSyncConfigPublic, CloudSyncLocalStatus, CloudSyncLocalStatusPatch} from '@/lib/model/cloud-sync/cloud-sync-status-view';

/** 配置存储只依赖 KKV 与 SKSP。 */
export type CloudSyncConfigDeps = {kkv: KkvService; secretStore: SecretStore};

export interface CloudSyncConfigService {
    /** 读取对外配置；未配置时 endpoint 等为空串。失败沿 `Result.err` 接力。 */
    get(): Promise<Result<CloudSyncConfigPublic, AppError>>;
    /** 读取本机同步状态字段。失败沿 `Result.err` 接力。 */
    getLocalStatus(): Promise<Result<CloudSyncLocalStatus, AppError>>;
    /** 保存配置：校验非空、生成 deviceId（若缺）、SK 写 SKSP。校验失败与已知失败统一沿 `Result.err` 上行；成功返回 void（与 desktop `setConfig` 返回通道一致）。 */
    set(input: CloudSyncConfigInput): Promise<Result<void, AppError>>;
    /** 更新本机 Pull/Push 结果与时间戳；绑定创建时的 kkv。pull 换代后记账用「新 runtime 的 kkv 重绑出来」的那份（见 impl/cloud-sync-coordinator）。 */
    patchLocalStatus(patch: CloudSyncLocalStatusPatch): Promise<void>;
    /** 读取 SK 明文（组装 S3 配置与「保留已存密钥」复用）。 */
    readSecretKey(): Promise<string | null>;
    /** 由已存配置组装 S3 驱动配置；未配置完整收 `CLOUD_SYNC_NOT_CONFIGURED`（desktop 镜像同款），读失败沿 `Result.err` 上行。 */
    buildS3StorageConfig(overrides?: Partial<CloudSyncConfigInput>): Promise<Result<S3StorageConfig, AppError>>;
    /** 默认路径前缀（与「未配置时展示值」同源）。 */
    readonly defaultPathPrefix: string;
}
