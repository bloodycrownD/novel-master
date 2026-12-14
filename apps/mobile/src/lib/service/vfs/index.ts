/**
 * vfs 域出口（spec service-composition §2.1）：只 re-export 该域端口类型，
 * 不转出任何实现值（裁决 7）。消费方引类型走这里；取服务一律
 * `Container.get('vfsApi')` / `Container.get('vfsEntries')` / `Container.get('vfsList')` /
 * `Container.get('userVfsTurnManager')` / `Container.get('workplaceBlock')`
 * （@/lib/container）。
 *
 * @module lib/service/vfs
 */
export type {UserVfsTurnService, ExecuteSessionUserVfsOpOptions, SessionSaveFileParams, SessionRenameFileParams} from './port/user-vfs-turn.port';
export type {VfsEntryService, DeleteEntryParams, RenameEntryParams, CreateEntryParams, MoveBatchParams} from './port/vfs-entry.port';
export type {VfsListService, ReloadRowsParams} from './port/vfs-list.port';
export type {VfsRepositoryService, ExportBytesParams} from './port/vfs-repository.port';
export type {WorkplaceBlockService} from './port/workplace-block.port';
