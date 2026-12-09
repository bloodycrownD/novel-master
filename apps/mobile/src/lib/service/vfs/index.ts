/**
 * vfs 域出口（spec service-composition §2.1）：只 re-export 该域端口类型，
 * 不转出任何实现值（裁决 7）。消费方引类型走这里；取服务一律
 * `Services.get('vfsApi')` / `Services.get('vfsEntries')` / `Services.get('vfsList')` /
 * `Services.get('userVfsTurnManager')` / `Services.get('workplaceBlock')`
 * （@/lib/service/registry）。
 *
 * @module lib/service/vfs
 */
export type {UserVfsTurnService, UserVfsTurnManagerDeps, ExecuteSessionUserVfsOpOptions, SessionSaveFileParams, SessionRenameFileParams} from './port/user-vfs-turn.port';
export type {VfsEntryService, VfsEntryServiceDeps, DeleteEntryParams, RenameEntryParams, CreateEntryParams, MoveBatchParams} from './port/vfs-entry.port';
export type {VfsListService, VfsListServiceDeps, ReloadRowsParams} from './port/vfs-list.port';
export type {VfsRepositoryService, VfsRepositoryServiceDeps, ExportBytesParams} from './port/vfs-repository.port';
export type {WorkplaceBlockService} from './port/workplace-block.port';
