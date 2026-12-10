/**
 * Default VFS parts service（layer-exports-plan §3.2 vfs 行 H1 §4-94~99 + §一表 26/27）：
 * 方法体一行转调 `domain` 零件本体——参数原样、返回原对象、错误码不变。
 * 条目名校验 / 错误文案成员转调收回 internal/domain/component/vfs 的零件本体
 * （§一表 26/27 经本服务扩员暴露）；zip 路径 / zip 归档纯零件为 R3 编排内部使用、
 * 不占端口成员。
 *
 * 无状态服务：导出单例名 `VfsParts`（双端消费面零改动）。
 *
 * @module api/service/vfs/impl/vfs-parts.service
 */

import { UserVfsSaveBaseline } from "@/internal/domain/manager/vfs/read-user-vfs-save-baseline.manager.js";
import { VfsEntryOps } from "@/internal/domain/component/vfs/vfs-entry-ops.js";
import { EntryNameValidator } from "@/internal/domain/component/vfs/validate-entry-name.js";
import type { VfsEntryNameValidation } from "@/internal/domain/component/vfs/validate-entry-name.js";
import { VfsErrorForUser } from "@/internal/domain/component/vfs/format-vfs-error-for-user.js";
import type { CoreMessageDescriptor } from "@/api/common/i18n/keys.js";
import type { VfsService } from "@/internal/domain/model/vfs/vfs-service.js";
import type { VfsPartsService } from "../port/vfs-parts.port.js";

export class DefaultVfsPartsService implements VfsPartsService {
    // nm-style: keep-public — R4 跨层唯一入口：UserVfsSaveBaseline 住 core internal，生产调用方在 desktop IPC 与 mobile user-vfs-turn 仓储经出口单例消费，薄门面保留。
    async readUserVfsSaveBaseline(vfs: VfsService, path: string) {
        return UserVfsSaveBaseline.read(vfs, path);
    }

    async createEntryFile(vfs: VfsService, path: string, content?: string): Promise<void> {
        return VfsEntryOps.createFile(vfs, path, content);
    }

    async createEntryDirectory(vfs: VfsService, dirPath: string): Promise<void> {
        return VfsEntryOps.createDirectory(vfs, dirPath);
    }

    async deleteEntry(vfs: VfsService, path: string, options?: { recursive?: boolean; cleanupRules?: boolean }): Promise<void> {
        return VfsEntryOps.deleteEntry(vfs, path, options);
    }

    // nm-style: keep-public — R4 跨层唯一入口：EntryNameValidator 住 core internal，生产调用方在 desktop shared logic 与 mobile 仓储镜像经出口单例消费，薄门面保留。
    validateEntryName(name: string): VfsEntryNameValidation {
        return EntryNameValidator.validate(name);
    }

    // nm-style: keep-public — R4 跨层唯一入口：VfsErrorForUser 住 core internal，生产调用方在 desktop shared logic 与 mobile format-error 经出口单例消费，薄门面保留。
    formatErrorForUser(error: unknown): CoreMessageDescriptor {
        return VfsErrorForUser.format(error);
    }
}

/** 无状态单例（双端 handler / renderer / 仓储共用同一零件本体），单例名零改动。 */
export const VfsParts: VfsPartsService = new DefaultVfsPartsService();
