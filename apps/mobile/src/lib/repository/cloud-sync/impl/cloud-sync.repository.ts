/**
 * 云同步仓储实现（登记行 cloudSyncRepository）：core 云同步服务的唯一触点——六个
 * 成员逐字转调条目 cloudSyncSeams 的 service 面（同层依赖整改【仓储名不副实】：
 * 原行体 `get('cloudSyncSeams').service` 投影直通拿到的是核心服务实例本身，
 * 补真仓储类，逐成员转调）。核心实例经取值属性现取，不攥本代引用。
 */
import {Container} from '@/lib/container';
import type {AppError, Result} from '@novel-master/core/common';
import type {CloudSyncConfig, CloudSyncConfigInput, CloudSyncTestOutcome} from '@novel-master/core/model/cloud-sync';
import type {CloudSyncPullRequest, CloudSyncPushRequest} from '@novel-master/core/service/cloud-sync';
import type {CloudSyncRepositoryPort} from '../port/cloud-sync.port';

// nm-style: keep-public — 仓储是服务层调核心的唯一通道，registry 是唯一调用方
/** core 云同步服务的手机端仓储：依赖经取值属性现取，方法只收业务参数。 */
export class CloudSyncRepository implements CloudSyncRepository {
    /** core 云同步服务（条目 cloudSyncSeams 的 service 面）：调用时才查登记表，不攥本代实例。 */
    private get seams() {
        return Container.get('cloudSyncSeams');
    }

    getConfig(): Promise<Result<CloudSyncConfig, AppError>> {
        return this.seams.service.getConfig();
    }

    saveConfig(input: CloudSyncConfigInput): Promise<Result<CloudSyncConfig, AppError>> {
        return this.seams.service.saveConfig(input);
    }

    testConnection(): Promise<Result<CloudSyncTestOutcome, AppError>> {
        return this.seams.service.testConnection();
    }

    readRemoteRev(): Promise<Result<number, AppError>> {
        return this.seams.service.readRemoteRev();
    }

    cancelSync(id: string): void {
        this.seams.service.cancelSync(id);
    }

    syncNow(request: CloudSyncPullRequest): Promise<Result<{rev: number; databaseReplaced: boolean; alreadyUpToDate?: boolean}, AppError>>;
    syncNow(request: CloudSyncPushRequest): Promise<Result<{rev: number}, AppError>>;
    syncNow(request: CloudSyncPullRequest | CloudSyncPushRequest): Promise<Result<{rev: number; databaseReplaced: boolean; alreadyUpToDate?: boolean} | {rev: number}, AppError>> {
        // pull / push 各自转调核心（核心返回的 PullResult / PushResult 对窄化形状结构兼容）。
        if (request.kind === 'pull') return this.seams.service.syncNow(request);
        return this.seams.service.syncNow(request);
    }
}
