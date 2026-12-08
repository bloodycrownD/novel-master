/**
 * 云同步服务出口（`@novel-master/core/service/cloud-sync`）：同步执行、
 * status 解析与远端路径派生的服务端口面（layer-exports-plan §3.1 根出口表
 * H1 §4-06）。协调器 / 解析器 / 路径零件已归位——经 syncNow()/status()/
 * remotePaths 端口转调，不再从本出口转出。
 * 对象存储驱动契约走 `@novel-master/core/driver/cloud-sync`。
 *
 * @module api/service/cloud-sync
 */

export { cloudSyncService } from "./impl/cloud-sync.service.js";
export type { CloudSyncService } from "./port/cloud-sync.port.js";
export type { CloudSyncPullRequest, CloudSyncPushRequest } from "./port/cloud-sync.port.js";
export type { CloudSyncCoordinatorDeps } from "@/internal/infra/cloud-sync/impl/cloud-sync-coordinator.js";
