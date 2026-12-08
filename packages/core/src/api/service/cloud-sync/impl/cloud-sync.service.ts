/**
 * 云同步服务实现：对协调器 / status 解析器 / 路径派生零件的逐字转调面
 * （layer-exports-plan §3.1 根出口表 H1 §4-06）。
 *
 * 行为不变口径：syncNow 内现造协调器（构造参数原样传入）并调用对应方向
 * 的协调器实例方法；status 转调同一解析器；remotePaths 即同一派生对象。
 * 租约锁与换代哨兵逻辑在协调器内不动。服务无自有状态，单例导出。
 *
 * @module api/service/cloud-sync/impl/cloud-sync.service
 */

import { CloudSyncCoordinator, type PullResult, type PushResult } from "@/internal/infra/cloud-sync/impl/cloud-sync-coordinator.js";
import { CloudSyncStatusParser } from "@/internal/infra/cloud-sync/model/cloud-sync-status.js";
import { CloudSyncPaths } from "@/internal/infra/cloud-sync/logic/paths.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { CloudSyncStatus } from "@/internal/infra/cloud-sync/model/cloud-sync-status.js";
import type { CloudSyncPullRequest, CloudSyncPushRequest, CloudSyncService } from "../port/cloud-sync.port.js";

/** 云同步服务：无状态转调面，进程内单例 {@link cloudSyncService}。 */
class DefaultCloudSyncService implements CloudSyncService {
    syncNow(request: CloudSyncPullRequest): Promise<Result<PullResult, AppError>>;
    syncNow(request: CloudSyncPushRequest): Promise<Result<PushResult, AppError>>;
    async syncNow(request: CloudSyncPullRequest | CloudSyncPushRequest): Promise<Result<PullResult | PushResult, AppError>> {
        const coordinator = new CloudSyncCoordinator(request.deps);
        if (request.kind === "pull") return coordinator.pull(request.options);
        return coordinator.push(request.options);
    }
    status(raw: unknown): Result<CloudSyncStatus, AppError> {
        return CloudSyncStatusParser.parse(raw);
    }
    readonly remotePaths = CloudSyncPaths;
}

/** 云同步服务单例：同步执行 / 远端 status 解析 / 远端对象键派生。 */
export const cloudSyncService: CloudSyncService = new DefaultCloudSyncService();
