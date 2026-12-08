/**
 * 云同步服务端口：绑定 KKV / SKSP / 连接 / 取消注册表的配置读写与 pull / push 编排的方法面。
 * config / progressUi / cancel 在实现工厂体内组装，getStatusView / testConnection / pull /
 * push 来自域根 `cloud-sync-coordinator.ts` 的流程工厂。实现住 `impl/cloud-sync.service.ts`。
 *
 * @module lib/service/cloud-sync/port/cloud-sync.port
 */
import type {CloudSyncConfigInput} from '@novel-master/core/driver/cloud-sync';
import type {AppError, Result} from '@novel-master/core/common';
import type {createCloudSyncConfigStore} from '../cloud-sync-config.store';
import type {CloudSyncPullOptions, CloudSyncPullOutcome, CloudSyncPushOptions, CloudSyncStatusView, Rebootstrap} from '../cloud-sync-coordinator';
import type {CloudSyncProgressUi} from '../cloud-sync-progress-ui';

export interface CloudSyncService {
    /** 配置读写（KKV / SKSP）：含默认路径前缀与组装 S3 配置。 */
    readonly config: ReturnType<typeof createCloudSyncConfigStore>;
    /** 进度事件 → UI 文案与阶段进度。 */
    readonly progressUi: typeof CloudSyncProgressUi;
    cancel(): void;
    /** 读取本机状态与云端 rev，供 Profile 展示。已知失败沿 `Result.err` 上行；云端 rev 读不到按缺省 0 收。 */
    getStatusView(): Promise<Result<CloudSyncStatusView, AppError>>;
    /** 测试 S3 连接（HeadBucket 或 ListObjectsV2，不读写 status.json）。配置类失败沿 `Result.err` 上行，存储侧故障保持异常（屏幕 catch 提示）。 */
    testConnection(input?: CloudSyncConfigInput): Promise<Result<void, AppError>>;
    /** 从云端拉取快照并导入（契约顺序：换库 → 重建 runtime → 用新 runtime 记账 → 再放互斥令牌）。 */
    pull(onRebootstrap: Rebootstrap, options?: CloudSyncPullOptions): Promise<Result<CloudSyncPullOutcome, AppError>>;
    /** 推送本机快照到云端（不触发 rebootstrap）。 */
    push(options?: CloudSyncPushOptions): Promise<Result<{rev: number}, AppError>>;
}
