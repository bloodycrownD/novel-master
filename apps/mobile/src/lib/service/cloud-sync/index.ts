/**
 * 云同步域出口（spec service-composition §2.1）：只 re-export 该域端口类型，
 * 不转出任何实现值。消费方引类型走这里；取服务一律 `Services.get('cloudSync')`。
 *
 * @module lib/service/cloud-sync
 */
export type {CloudSyncService, CloudSyncServiceDeps} from './port/cloud-sync.port';
export type {CloudSyncConfigService, CloudSyncConfigDeps} from './port/cloud-sync-config.port';
