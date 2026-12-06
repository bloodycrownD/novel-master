/**
 * VFS repository and list option types.
 *
 * @module domain/model/vfs/vfs-options
 */

/** Options for listing paths under a directory. */
export interface VfsListOptions {
    readonly recursive?: boolean;
    readonly maxDepth?: number;
}

/** Options for repository delete. */
export interface VfsDeleteOptions {
    readonly recursive: boolean;
}
