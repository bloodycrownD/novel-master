/**
 * 云同步服务端口（`@novel-master/core/service/cloud-sync`）：同步执行、
 * 远端 status 解析与远端对象键派生（layer-exports-plan §3.1 根出口表
 * CloudSyncCoordinator / CloudSyncStatusParser / CloudSyncPaths 行 H1 §4-06）。
 *
 * @module api/service/cloud-sync/port/cloud-sync.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { CloudSyncCoordinatorDeps, PullOptions, PullResult, PushOptions, PushResult } from "@/internal/infra/cloud-sync/impl/cloud-sync-coordinator.js";
import type { CloudSyncStatus } from "@/internal/infra/cloud-sync/model/cloud-sync-status.js";
import type { CloudSyncPaths } from "@/internal/infra/cloud-sync/logic/paths.js";

/**
 * 同步请求：方向 + 协调器依赖 + 对应操作入参。
 *
 * 协调器依赖（storage/dbSync/哈希/临时路径）由调用方注入——与两端现装配
 * 同一形态；实例在服务内现造现用、不缓存（进程内单例语义不变）。
 */
export type CloudSyncPullRequest = { kind: "pull"; deps: CloudSyncCoordinatorDeps; options: PullOptions };
export type CloudSyncPushRequest = { kind: "push"; deps: CloudSyncCoordinatorDeps; options: PushOptions };

/**
 * 云同步服务契约：同步执行、远端 status 解析与远端对象键派生。
 *
 * 实现是对协调器 / 解析器 / 路径派生零件的逐字转调；租约锁与换代哨兵
 * 逻辑在协调器（`infra/cloud-sync`）内不动。
 */
export interface CloudSyncService {
    /** 拉取一轮：现造协调器执行 pull，业务失败沿 `Result.err` 透传。 */
    syncNow(request: CloudSyncPullRequest): Promise<Result<PullResult, AppError>>;
    /** 推送一轮：现造协调器执行 push，业务失败沿 `Result.err` 透传。 */
    syncNow(request: CloudSyncPushRequest): Promise<Result<PushResult, AppError>>;
    /** 解析远端 status 文档（schemaVersion 1 校验；失败收 `CLOUD_SYNC_INVALID_STATUS`）。 */
    status(raw: unknown): Result<CloudSyncStatus, AppError>;
    /** 远端对象键派生（status.json 键与快照键，与协调器同源）。 */
    readonly remotePaths: typeof CloudSyncPaths;
}
