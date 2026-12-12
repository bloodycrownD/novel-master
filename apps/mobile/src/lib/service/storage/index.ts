/**
 * storage 域出口（spec service-composition §2.1）：只 re-export 该域端口类型，
 * 不转出任何实现值（裁决 7）。消费方引类型走这里；取服务一律
 * `Services.get('storage')` / `Services.get('dbBackup')`（@/lib/service/registry，
 * 备份逻辑本体住管理器行 dbBackupManager）。
 *
 * @module lib/service/storage
 */
export type {StorageService, LogExport} from './port/storage.port';
export type {DbBackupService, DbImportOutcome} from './port/db-backup.port';
