/**
 * 云同步保存配置的输入 DTO（desktop / mobile 共用单一类型）。
 *
 * 类型真源随裁决 M 上移 `@/api/model/cloud-sync/cloud-sync-config.js`；
 * 本文件保留为 infra 出口的转发位（driver/cloud-sync 经 infra 桶转出该类型，
 * 出口链不断）。
 *
 * @module infra/cloud-sync/model/cloud-sync-config
 */

export type { CloudSyncConfigInput } from "@/api/model/cloud-sync/cloud-sync-config.js";
