/**
 * files 域出口（spec service-composition §2.1）：只 re-export 该域端口类型，
 * 不转出任何实现值（裁决 7）。消费方引类型走这里；取服务一律
 * `Services.get('files')` / `Services.get('fileHistory')` / `Services.get('vfsMarkdownPreview')`
 * （@/lib/service/registry）。
 *
 * @module lib/service/files
 */
export type {FilesService, FilesServiceDeps, VfsServiceHandle, WorkplaceHandle} from './port/files.port';
export type {FileHistoryService, FileHistoryServiceDeps} from './port/file-history.port';
export type {VfsMarkdownPreviewEngine, VfsMarkdownPreviewEngineService, VfsMarkdownPreviewEngineServiceDeps} from './port/vfs-markdown-preview-engine.port';
