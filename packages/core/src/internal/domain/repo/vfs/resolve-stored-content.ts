/**
 * 按 SPEC「NULL content 读路径」解出 active 文件明文。
 *
 * 目录（entry）与 deleted 墓碑（revision）的显式分支由调用方先行处理——entry
 * 仓储的 findByPath 按 entryKind 分流、revision 装配按 status 分流；本模块只认
 * active 文件行。领域失败（active 文件双 NULL）与 ContentStore 的解码 / blob
 * 缺失失败一并走 `Result`，本模块不抛。端口 `VfsContentStore` 的实现在
 * content-store/impl。
 *
 * @module domain/repo/vfs/resolve-stored-content
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import type { VfsContentStore } from "./port/vfs-content-store.port.js";

// legacy-port: VfsContentStore — phase 4（get 失败走 Result，本层透传）

/** entry / revision 行上用于解正文的字段。 */
type StoredContentFields = {
    readonly content: string | null;
    readonly contentHash: string | null;
};

export const StoredContent = {
    /**
   * 解出 active 文件明文。
   *
   * @remarks
   * 顺序钉死：content_hash → 遗留明文 → 双 NULL 返回 `VFS_CONTENT_CORRUPT`。
   * 禁止 `String(null)` / `String(row.content)` 产出伪串 `"null"`。
   */
    async activeFile(contentStore: VfsContentStore, fields: StoredContentFields): Promise<Result<string, AppError>> {
        if (fields.contentHash != null && fields.contentHash.length > 0) {
            return contentStore.get(fields.contentHash);
        }
        if (fields.content != null) {
            // 迁移窗口 / 遗留行：读旧明文
            return Result.ok(fields.content);
        }
        return Result.err(new AppError("VFS_CONTENT_CORRUPT", { detail: "vfs 正文损坏：active 文件 content 与 content_hash 均为 NULL" }));
    },
} as const;
