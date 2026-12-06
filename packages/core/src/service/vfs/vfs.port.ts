/**
 * Re-exports VFS port from domain (service impl implements {@link VfsService}).
 *
 * @module service/vfs/vfs.port
 */

export type {
    VfsGrepMatch,
    VfsGrepOptions,
    VfsListEntry,
    VfsReadResult,
    VfsService,
} from "@/domain/model/vfs/vfs-service.port.js";
export type {
    VfsIoService,
    VfsImportFormat,
    VfsImportRequest,
    VfsImportOutcome,
    VfsExportRequest,
} from "@/domain/model/vfs/vfs-io.port.js";
