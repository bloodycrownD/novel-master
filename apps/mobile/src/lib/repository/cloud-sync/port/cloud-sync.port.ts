/**
 * 云同步仓储的契约（登记行 cloudSyncRepository）：core 云同步服务（条目 cloudSyncSeams
 * 的 service 面）的手机端触点——配置读写、连接测试、远端 rev、任务取消与
 * pull/push 同步执行（cloudSync / cloudSyncFlowManager 两行的核心转调通道）。依赖经
 * 仓储取值属性现取，方法只收业务参数（同层依赖整改【仓储名不副实】：原行体为
 * 条目投影直通，补真仓储类，行名不变）。实现见 ../impl/cloud-sync.repository.ts。
 */
import type {AppError, Result} from '@novel-master/core/common';
import type {CloudSyncConfig, CloudSyncConfigInput, CloudSyncTestOutcome} from '@novel-master/core/model/cloud-sync';
import type {CloudSyncPullRequest, CloudSyncPushRequest} from '@novel-master/core/service/cloud-sync';

export interface CloudSyncRepositoryPort {
    /** 配置全量读写面（核心 config manager）。 */
    getConfig(): Promise<Result<CloudSyncConfig, AppError>>;
    /** 保存配置：UUID 设备号 / 前缀归一 / SKSP 落库；SK 留空且已存 = 沿用已存密钥。 */
    saveConfig(input: CloudSyncConfigInput): Promise<Result<CloudSyncConfig, AppError>>;
    /** 连接测试（核心探针端口：HeadBucket 或 ListObjectsV2 兜底）。 */
    testConnection(): Promise<Result<CloudSyncTestOutcome, AppError>>;
    /** 读取远端 status.json 的 rev。 */
    readRemoteRev(): Promise<Result<number, AppError>>;
    /** 取消在途同步任务：中止 `ABORT_KEY.cloudSync(id)` 登记的作用域。 */
    cancelSync(id: string): void;
    /** 拉取一轮（flow manager 编排）；返回形状按消费方窄化标注（核心 PullResult 未过域出口，结构兼容）。 */
    syncNow(request: CloudSyncPullRequest): Promise<Result<{rev: number; databaseReplaced: boolean; alreadyUpToDate?: boolean}, AppError>>;
    /** 推送一轮（flow manager 编排，不触发 rebootstrap）。 */
    syncNow(request: CloudSyncPushRequest): Promise<Result<{rev: number}, AppError>>;
}
