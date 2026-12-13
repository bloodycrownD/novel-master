/**
 * 云同步服务出口（`@novel-master/core/service/cloud-sync`）：同步执行（flow
 * manager 编排）、配置读写面（config manager）、远端对象键派生与任务取消
 * （service-rules R12；成员签名定死，跨线按 §9.7 执行）。status 解析零件已收
 * `internal/domain/component/cloud-sync`（裁决 I），不经本出口转出；infra 桶
 * （`internal/infra/cloud-sync`）保留协调器的内部出口。对象存储驱动契约
 * 走 `@novel-master/core/driver/cloud-sync`（工厂/探针两类型住驱动出口，本出口
 * 转出；存储驱动由两端装配经 `ObjectStorageRegistry.register` 登记）。实例是
 * 登记表 `cloudSync` 行（原 CloudSyncServiceFactory 随「不许工厂函数造对象」退役）。
 *
 * @module api/service/cloud-sync
 */

export type { CloudSyncService } from "./port/cloud-sync.port.js";
export type { CloudSyncPullRequest, CloudSyncPushRequest } from "./port/cloud-sync.port.js";
export type { CloudSyncStorageFactory, CloudSyncStorageProbe } from "@/api/driver/cloud-sync.js";
export type { CloudSyncCoordinatorDeps, CloudSyncEngineDeps } from "@/internal/infra/cloud-sync/impl/cloud-sync-coordinator.js";
