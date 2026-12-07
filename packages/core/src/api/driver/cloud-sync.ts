/**
 * 云同步驱动契约：对象存储端口（S3 等驱动包的实现面；cloud-sync-driver-s3
 * 经此实现并回传 {@link ObjectStoragePort} 依赖给协调器）。
 *
 * @module api/driver/cloud-sync
 */

export type { ObjectStorageHeadResult, ObjectStoragePort } from "../../internal/infra/cloud-sync/index.js";
