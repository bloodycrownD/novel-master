/**
 * 云同步服务端口：绑定 KKV / SKSP / 连接 / 取消注册表的配置读写与 pull / push 编排的方法面。
 * config 来自 `port/cloud-sync-config.port.ts` 的配置服务；progressUi 是纯函数映射对象
 * （住 `@/lib/logic/cloud-sync/cloud-sync-progress-ui`）；cancel 在实现工厂体内组装，
 * getStatusView / testConnection / pull / push 来自 `impl/cloud-sync-coordinator.ts` 的
 * 流程工厂。pull / push 的调用方契约住 `@/lib/model/cloud-sync/cloud-sync-transfer`。
 * 实现住 `impl/cloud-sync.service.ts`。
 *
 * @module lib/service/cloud-sync/port/cloud-sync.port
 */
import type {CloudSyncConfigInput} from '@novel-master/core/driver/cloud-sync';
import type {AppError, Result} from '@novel-master/core/common';
import type {TdbcConnection} from '@novel-master/core/driver/tdbc';
import type {AbortRegistry} from '@novel-master/core/model/abort';
import type {CloudSyncConfigService, CloudSyncConfigDeps} from './cloud-sync-config.port';
import type {CloudSyncStatusView} from '@/lib/model/cloud-sync/cloud-sync-status-view';
import type {CloudSyncPullOptions, CloudSyncPullOutcome, CloudSyncPushOptions, Rebootstrap} from '@/lib/model/cloud-sync/cloud-sync-transfer';
import type {CloudSyncProgressUi} from '@/lib/logic/cloud-sync/cloud-sync-progress-ui';
import type {DbBackupService} from '@/lib/service/service-set.port';

/** 云同步流程依赖（成员名 = 登记表条目名，registry.ts 的 cloudSync 行 pick 同名）：配置存储的 KKV / SKSP，加快照导出导入用的连接、任务级取消注册表与 db-backup 行实例（deps 懒解析，重建后读到新代）。 */
export type CloudSyncServiceDeps = CloudSyncConfigDeps & {conn: TdbcConnection; abortRegistry: AbortRegistry; dbBackup: DbBackupService};

export interface CloudSyncService {
    /** 配置读写（KKV / SKSP）：含默认路径前缀与组装 S3 配置。 */
    readonly config: CloudSyncConfigService;
    /** 进度事件 → UI 文案与阶段进度。 */
    readonly progressUi: typeof CloudSyncProgressUi;
    cancel(): void;
    /** 读取本机状态与云端 rev，供 Profile 展示。已知失败沿 `Result.err` 上行；云端 rev 读不到按缺省 0 收。 */
    getStatusView(): Promise<Result<CloudSyncStatusView, AppError>>;
    /** 测试 S3 连接（HeadBucket 或 ListObjectsV2，不读写 status.json）。配置类失败沿 `Result.err` 上行，存储侧故障保持异常（屏幕 catch 提示）。 */
    testConnection(input?: CloudSyncConfigInput): Promise<Result<void, AppError>>;
    /** 从云端拉取快照并导入（契约顺序：换库 → 等重建完成 → 记账 → 再放互斥令牌；kkv 等依赖经 deps 懒解析，重建完成后自动为新代）。 */
    pull(onRebootstrap: Rebootstrap, options?: CloudSyncPullOptions): Promise<Result<CloudSyncPullOutcome, AppError>>;
    /** 推送本机快照到云端（不触发 rebootstrap）。 */
    push(options?: CloudSyncPushOptions): Promise<Result<{rev: number}, AppError>>;
}
