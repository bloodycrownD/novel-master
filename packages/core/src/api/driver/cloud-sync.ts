/**
 * 云同步驱动契约：对象存储端口（S3 等驱动包的实现面；cloud-sync-driver-s3
 * 经此实现并回传 {@link ObjectStoragePort} 依赖给协调器）与装配入参
 * （s3 驱动与 desktop 装配共用，layer-exports-plan §3.1 根出口表 drv 段）。
 * 协调器 / status 解析 / 路径派生走 `@novel-master/core/service/cloud-sync`。
 *
 * @module api/driver/cloud-sync
 */

export type { ObjectStorageHeadResult, ObjectStoragePort, CloudSyncConfigInput } from "../../internal/infra/cloud-sync/index.js";
