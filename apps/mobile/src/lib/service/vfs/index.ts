/**
 * vfs 域出口（spec service-composition §2.1）：只 re-export 该域端口类型，
 * 不转出任何实现值（裁决 7）。消费方引类型走这里；取服务一律
 * `Container.get('vfsService')` / `Container.get('vfsMetaService')` / `Container.get('fileHistoryService')` /
 * `Container.get('vfsIoService')` / `Container.get('vfsList')` / `Container.get('userVfsTurnService')` /
 * `Container.get('workplaceBlock')`（@/lib/container）。
 *
 * @module lib/service/vfs
 */
export type {VfsListService, ReloadRowsParams} from './port/vfs-list.port';
export type {WorkplaceBlockService} from './port/workplace-block.port';
