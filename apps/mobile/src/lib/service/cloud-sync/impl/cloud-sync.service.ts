/**
 * 云同步服务实现：配置读写与取消经 `cloudSyncRepository` 仓储行一行转调核心服务；
 * pull / push 转调 {@link CloudSyncFlowManager}（平台 IO 端口组装 + 一行转调核心
 * syncNow）。方法面见 `../port/cloud-sync.port.ts`。
 *
 * @module lib/service/cloud-sync/impl/cloud-sync.service
 */
import {AppError, Coerce, Result} from '@novel-master/core/common';
import type {CloudSyncConfig, CloudSyncConfigInput, CloudSyncTestOutcome} from '@novel-master/core/model/cloud-sync';
import {CloudSyncRecordedResult} from '@novel-master/core/model/cloud-sync';
import {coreT} from '@/lib/utils/i18n/core';
import {CloudSyncProgressUi} from '@/lib/logic/cloud-sync/cloud-sync-progress-ui';
import {Container} from '@/lib/container';
import {CloudSyncFlowManager} from './cloud-sync-coordinator';
import type {CloudSyncPullOptions, CloudSyncPullOutcome, CloudSyncPushOptions, Rebootstrap} from '@/lib/model/cloud-sync/cloud-sync-transfer';
import type {CloudSyncStatusView} from '@/lib/model/cloud-sync/cloud-sync-status-view';

/** 云同步服务：核心服务的手机端包装面（配置/取消/连接测试一行转调；pull/push 经流程壳）。 */
export class CloudSyncService {
    /** 进度事件 → UI 文案与阶段进度。 */
    readonly progressUi = CloudSyncProgressUi;
    /** 默认路径前缀（「未配置时展示值」，与核心 DEFAULT_CLOUD_SYNC_PATH_PREFIX 同一字面量）。 */
    readonly defaultPathPrefix = 'novel-master/sync/';

    // 依赖构造参数改取值属性：核心服务经 cloudSyncRepository 仓储行每代现取，不存字段（pull/push 的端口组装在 CloudSyncFlowManager，dbBackup/createStorage 由 flow 自取）。
    private get cloudSyncRepository() { return Container.get('cloudSyncRepository'); }

    // 流程壳经登记行现取（登记表唯一出口：不字段自造协作类；行名以 Manager 结尾，服务实现取件守卫放行）。
    private get flow() { return Container.get('cloudSyncFlowManager'); }

    /** 配置全量读写面（核心 config manager）。 */
    getConfig(): Promise<Result<CloudSyncConfig, AppError>> {
        return this.cloudSyncRepository.getConfig();
    }

    /** 保存配置：端上本地化非空预检（用户可见文案不变）后转调核心 saveConfig（UUID 设备号 / 前缀归一 / SKSP 落库；SK 留空且已存 = 沿用已存密钥）。 */
    async saveConfig(input: CloudSyncConfigInput): Promise<Result<CloudSyncConfig, AppError>> {
        if (!input.endpoint.trim()) return Result.err(new AppError('INFRA_VALIDATION_FAILED', {detail: coreT({key: 'ui.cloud_sync.endpoint_required'})}));
        if (!input.bucket.trim()) return Result.err(new AppError('INFRA_VALIDATION_FAILED', {detail: coreT({key: 'ui.cloud_sync.bucket_required'})}));
        if (!input.accessKeyId.trim()) return Result.err(new AppError('INFRA_VALIDATION_FAILED', {detail: coreT({key: 'ui.cloud_sync.access_key_required'})}));
        return this.cloudSyncRepository.saveConfig(input);
    }

    /** 测试 S3 连接（核心探针端口：HeadBucket 或 ListObjectsV2 兜底）。 */
    testConnection(): Promise<Result<CloudSyncTestOutcome, AppError>> {
        return this.cloudSyncRepository.testConnection();
    }

    /** 读取本机状态与云端 rev，供 Profile 展示。已知失败沿 `Result.err` 上行；云端 rev 读不到按缺省 0 收（旧 catch 同路径）。 */
    async getStatusView(): Promise<Result<CloudSyncStatusView, AppError>> {
        const config = await this.cloudSyncRepository.getConfig();
        if (!config.ok) return Result.err(config.error);
        const value = config.value;
        const local = {
            configured: Coerce.nonEmptyText(value.endpoint) != null && Coerce.nonEmptyText(value.bucket) != null && Coerce.nonEmptyText(value.accessKeyId) != null && value.hasSecretKey && Coerce.nonEmptyText(value.deviceId) != null,
            deviceId: value.deviceId,
            lastSyncedRev: value.lastSyncedRev,
            lastPullAt: value.lastPullAt || undefined,
            lastPushAt: value.lastPushAt || undefined,
            // 记账值按枚举读（核心 CloudSyncRecordedResult.parse 的按枚举口子）：核心新形态
            // `<枚举>:<明细>` 只取枚举位（屏幕转译与旧裸枚举同款，明细不参与 mobile 展示），
            // 遗留中文文案原样透传（兜底分支显示原文），空值收 undefined——四类输入展示行为均不变。
            lastPullResult: CloudSyncRecordedResult.parse(value.lastPullResult)?.result,
            lastPushResult: CloudSyncRecordedResult.parse(value.lastPushResult)?.result,
        };
        if (!local.configured) {
            return Result.ok({...local, remoteRev: 0, suggestPull: false});
        }
        try {
            const remote = await this.cloudSyncRepository.readRemoteRev();
            const remoteRev = remote.ok ? remote.value : 0;
            return Result.ok({...local, remoteRev, suggestPull: remoteRev > local.lastSyncedRev});
        } catch {
            return Result.ok({...local, remoteRev: 0, suggestPull: false});
        }
    }

    /** 取消在途同步任务（核心 cancelSync 中止 `ABORT_KEY.cloudSync('local')` 登记的作用域，键空间不变）。 */
    cancel(): void {
        this.cloudSyncRepository.cancelSync('local');
    }

    pull(onRebootstrap: Rebootstrap, options?: CloudSyncPullOptions): Promise<Result<CloudSyncPullOutcome, AppError>> {
        return this.flow.pull(onRebootstrap, options);
    }

    push(options?: CloudSyncPushOptions): Promise<Result<{rev: number}, AppError>> {
        return this.flow.push(options);
    }
}
