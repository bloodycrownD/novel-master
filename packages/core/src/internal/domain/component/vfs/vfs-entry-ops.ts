/**
 * 文件管理器的基础 VFS 变更（create / delete），经 {@link VfsService} 组合。
 *
 * 双端（desktop main / mobile）的同名操作此前各有一份逐字实现；平台差异只在
 * 上层的对话框与 session 包装，基础动作本身无平台依赖。
 * 重命名不在此列——它就是 `VfsMove.move` 的别名，两端在各自的 service 模块里
 * re-export，不再多一层转手 wrapper。
 *
 * @module domain/component/vfs/vfs-entry-ops
 */

import { Path } from "@/api/common/path.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import type { VfsService } from "../../model/vfs/vfs-service.js";

export const VfsEntryOps = {
    /** 新建文件（默认空内容）。 */
    // nm-style: keep-public — 双端文件管理器的共享原语；每端各经自己的 service 模块转出给 UI，
    // 内联回单端会把刚收敛掉的双份实现重新拆开（本文件存在的唯一理由）。
    async createFile(vfs: VfsService, path: string, content = ""): Promise<void> {
        await vfs.write(path, content);
    },

    /**
   * 新建目录节点，先去掉尾斜杠。
   *
   * 不复用 `Path.stripTrailingSlash`：后者保留根 `/`，这里对 `/` 会得到空串——两端既有
   * 行为如此，改掉会让根级 mkdir 从「报错」变成「在根上操作」，保持原样。
   */
    // nm-style: keep-public — 同上：双端共享原语，经各端 service 模块转出给文件管理器。
    async createDirectory(vfs: VfsService, dirPath: string): Promise<void> {
        const normalized = dirPath.endsWith("/") ? dirPath.slice(0, -1) : dirPath;
        await vfs.mkdir(normalized);
    },

    /**
   * 删除文件或整棵目录树（默认递归）。
   *
   * `cleanupRules` 语义见 {@link VfsService.delete}：传 `true` 时 workplace 规则清理
   * （按被删路径前缀，同一绝对路径坐标系）与删除同事务。
   */
    // nm-style: keep-public — 同上：desktop handler 与 mobile 工作区删除共用同一基础动作。
    async deleteEntry(vfs: VfsService, path: string, options?: { recursive?: boolean; cleanupRules?: boolean }): Promise<void> {
        await vfs.delete(path, { recursive: options?.recursive ?? true, cleanupRules: options?.cleanupRules });
    },

    /**
   * rename 前探测旧路径条目类型（desktop vfs.ts 同名函数收进核心，R4）：目录改名
   * 后要迁移 workplace 规则，而迁移与否取决于旧路径是目录还是文件，必须在 rename
   * 真正执行前判定——执行后旧路径条目已消失，parent list 里查不到。
   * 旧路径查不到时返回 `undefined`（调用方按「非目录」处理，不迁移规则）。
   *
   * nm-style: keep-public — §一表 26 点名的核心收编件（desktop vfs.ts:107 原名迁移），
   * 独立承载「kind 必须在 rename 前探测」的时序契约；内联会把契约埋进编排体。
   */
    async findKindBeforeRename(vfs: VfsService, oldPath: string): Promise<Result<"directory" | "file" | undefined, AppError>> {
        const parentDir = Path.dirname(oldPath);
        if (!parentDir.ok) return Result.err(parentDir.error);
        const siblings = await vfs.list(parentDir.value);
        if (!siblings.ok) return Result.err(siblings.error);
        return Result.ok(siblings.value.find((e) => e.path === oldPath)?.kind);
    },
} as const;
