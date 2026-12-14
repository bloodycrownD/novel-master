/**
 * Default VFS parts service（layer-exports-plan §3.2 vfs 行 H1 §4-94~99 + §一表 26/27）：
 * 新建文件 / 新建目录 / 删除直接走 {@link VfsPort}（原 VfsEntryOps 的转手壳随组件
 * 拆纯内联进本类，默认值与归一化保持原样）；条目名校验 / 错误文案成员转调收回
 * internal/domain/component/vfs 的零件本体（§一表 26/27 经本服务扩员暴露）；zip 路径 /
 * zip 归档纯零件为 R3 编排内部使用、不占端口成员。
 *
 * 单树 VFS 不收方法参数（服务只做编排：依赖经取件口取，方法签名只留调用时才
 * 知道的值）——类内经取值属性取登记表 `vfs` 行的现造函数（行体每次现造零参实例，
 * 与两端调用方原先传入的 `rt.vfs()` / `this.vfs()` 同源同行为）。
 *
 * 无状态服务（登记表 `vfsParts` 常驻行；行体 `() => new DefaultVfsPartsService()`，
 * 原出口单例 `VfsParts` 随「不许模块级导出实例」退役，消费方经 CoreServices.get("vfsParts")）。
 *
 * @module api/service/vfs/impl/vfs-parts.service
 */

import { UserVfsSaveBaseline } from "@/internal/domain/manager/vfs/read-user-vfs-save-baseline.manager.js";
import { EntryNameValidator } from "@/internal/domain/component/vfs/validate-entry-name.js";
import type { VfsEntryNameValidation } from "@/internal/domain/component/vfs/validate-entry-name.js";
import { VfsErrorForUser } from "@/internal/domain/component/vfs/format-vfs-error-for-user.js";
import type { CoreMessageDescriptor } from "@/api/common/i18n/keys.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import type { VfsPartsService } from "../port/vfs-parts.port.js";

export class DefaultVfsPartsService implements VfsPartsService {
    /** 单树 VFS 现造函数（登记表 `vfs` 行；行值即两端原 `rt.vfs()` 的同源）。 */
    private get vfs() { return CoreContainer.get("vfs"); }

    // nm-style: keep-public — R4 跨层唯一入口：UserVfsSaveBaseline 住 core internal，生产调用方在 desktop IPC 与 mobile user-vfs-turn 仓储经出口单例消费，薄门面保留。
    async readUserVfsSaveBaseline(path: string) {
        return UserVfsSaveBaseline.read(this.vfs(), path);
    }

    // nm-style: keep-public — R4 跨层唯一入口（原 VfsEntryOps.createFile 的 keep-public 理由随壳内联迁入）：双端文件管理器的共享原语，端口成员不可内联；desktop IPC 与 mobile 经 CoreServices.get("vfsParts") 字符串键消费，检测器按名计数不可见。
    async createEntryFile(path: string, content?: string): Promise<void> {
        await this.vfs().write(path, content ?? "");
    }

    // nm-style: keep-public — 同 createEntryFile：双端共享原语的端口成员，根路径归一化特殊口径（`/` 得空串）由本成员承载。
    async createEntryDirectory(dirPath: string): Promise<void> {
        // 不复用 Path.stripTrailingSlash：后者保留根 `/`，这里对 `/` 会得到空串——两端
        // 既有行为如此，改掉会让根级 mkdir 从「报错」变成「在根上操作」，保持原样。
        const normalized = dirPath.endsWith("/") ? dirPath.slice(0, -1) : dirPath;
        await this.vfs().mkdir(normalized);
    }

    async deleteEntry(path: string, options?: { recursive?: boolean; cleanupRules?: boolean }): Promise<void> {
        await this.vfs().delete(path, { recursive: options?.recursive ?? true, cleanupRules: options?.cleanupRules });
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
