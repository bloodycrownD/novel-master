/**
 * 云同步服务出口（`@novel-master/core/service/cloud-sync`）：同步执行（flow
 * manager 编排）、配置读写面（config manager）、远端对象键派生与任务取消
 * （service-rules R12；成员签名定死，跨线按 §9.7 执行）。status 解析零件已收
 * `internal/domain/component/cloud-sync`（裁决 I），不经本出口转出；infra 桶
 * （`internal/infra/cloud-sync`）保留协调器与端口的内部出口。对象存储驱动契约
 * 走 `@novel-master/core/driver/cloud-sync`。
 *
 * @module api/service/cloud-sync
 */

export { CloudSyncServiceFactory } from "./impl/cloud-sync.service.js";
export type { CloudSyncService } from "./port/cloud-sync.port.js";
export type { CloudSyncPullRequest, CloudSyncPushRequest, CloudSyncServiceDeps, CloudSyncStorageFactory } from "./port/cloud-sync.port.js";
export type { CloudSyncCoordinatorDeps, CloudSyncEngineDeps } from "@/internal/infra/cloud-sync/impl/cloud-sync-coordinator.js";
