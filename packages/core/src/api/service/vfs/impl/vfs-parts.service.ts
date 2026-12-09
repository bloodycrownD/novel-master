/**
 * Default VFS parts service（layer-exports-plan §3.2 vfs 行 H1 §4-94~99）：
 * 方法体一行转调 `domain` 零件本体——参数原样、返回原对象、错误码不变。
 * 条目名校验 / 错误文案 / zip 路径 / zip 归档纯零件成员已改
 * `@novel-master/core/common` 直接导出，不再占端口成员。
 *
 * @module api/service/vfs/impl/vfs-parts.service
 */

import { UserVfsSaveBaseline } from "@/internal/domain/manager/vfs/read-user-vfs-save-baseline.manager.js";
import { VfsEntryOps } from "@/internal/domain/component/vfs/vfs-entry-ops.js";
import { VfsMove } from "@/internal/domain/component/vfs/vfs-move.js";
import type { VfsPartsService } from "../port/vfs-parts.port.js";

/** 无状态纯规则单例（双端 handler / renderer / 仓储共用同一零件本体）。 */
export const VfsParts: VfsPartsService = {
    async readUserVfsSaveBaseline(vfs, path) {
        return UserVfsSaveBaseline.read(vfs, path);
    },
    async moveEntry(vfs, from, to) {
        return VfsMove.move(vfs, from, to);
    },
    async createEntryFile(vfs, path, content) {
        return VfsEntryOps.createFile(vfs, path, content);
    },
    async createEntryDirectory(vfs, dirPath) {
        return VfsEntryOps.createDirectory(vfs, dirPath);
    },
    async deleteEntry(vfs, path, options) {
        return VfsEntryOps.deleteEntry(vfs, path, options);
    },
};
