/**
 * 文件条目写操作编排服务：删除 / 改名 / 新建 / 批量移动（保护路径校验、自交与祖先拦截、
 * 批次末 composer 状态刷新）。直接落盘走手机端文件树服务 `VfsService`，会话通道经
 * userVfsTurnManager 行；规则跟着条目走，不再迁移。端口面见 `../port/vfs-entry.port.ts`。
 */
import {AppErrorOps, Path, Result} from '@novel-master/core/common';
import {Container} from '@/lib/container';
import {ToastMessage} from '@/lib/errors/toast-message';
import {coreT} from '@/lib/utils/i18n/core';
import type {CreateEntryParams, DeleteEntryParams, MoveBatchParams, RenameEntryParams, VfsEntryService} from '../port/vfs-entry.port';

export class VfsEntryManager implements VfsEntryService {
    private get vfsService() { return Container.get('vfsService'); }
    private get userVfsTurnRepository() { return Container.get('userVfsTurnRepository'); }
    private get userVfsTurnManager() { return Container.get('userVfsTurnManager'); }

    /**
     * 删除。规则存在条目元信息上，随条目一起删除，失败整个操作失败（调用方既有失败提示，
     * 列表不变）。会话通道经核心的会话删除通道，成功后补一次状态条投影。
     */
    async deleteEntry(p: DeleteEntryParams): Promise<Result<void, unknown>> {
        const recursive = p.recursive ?? true;
        if (p.useUserVfsTurn && p.sessionId != null) {
            const deleted = await this.userVfsTurnRepository.delete(p.sessionId, p.path, recursive);
            if (!deleted.ok) {
                return Result.err(deleted.error);
            }
            await this.userVfsTurnManager.refreshComposerStatus(p.sessionId);
            return Result.ok(undefined);
        }
        return this.vfsService.rm(p.path, {recursive});
    }

    createFile(p: CreateEntryParams): Promise<Result<void, unknown>> {
        if (p.useUserVfsTurn && p.sessionId != null) {
            return this.userVfsTurnManager.sessionCreateFile(p.sessionId, p.path);
        }
        return this.vfsService.write(p.path, "");
    }

    /** 新建目录；未设规则时按条目默认规则（启用）读取，不需要再写一份默认规则。 */
    async createDirectory(p: CreateEntryParams): Promise<Result<void, unknown>> {
        if (p.useUserVfsTurn && p.sessionId != null) {
            return this.userVfsTurnManager.sessionCreateDirectory(p.sessionId, p.path);
        }
        return this.vfsService.mkdir(p.path);
    }

    /** 改名（文件或目录）：规则存在条目元信息上，随路径一起移动；会话通道走 userVfsTurnManager。 */
    renameEntry(p: RenameEntryParams): Promise<Result<void, unknown>> {
        if (p.useUserVfsTurn && p.sessionId != null) {
            return this.userVfsTurnManager.sessionRenameFile({sessionId: p.sessionId, oldPath: p.oldPath, newPath: p.newPath, options: p.options});
        }
        return this.vfsService.mv(p.oldPath, p.newPath);
    }

    /**
     * 批量移动：先过手机端自己的拦截（移进自己的子树、源和目标是同一条、受保护路径），
     * 之后两端都一次调批量移动——直接落盘走文件树服务的批量重载，会话通道走核心包
     * moveBatch（一轮操作、一个事务）。目录移动波及当前目录时按成功清单回报重映射；
     * 会话通道批量时跳过批次内的 composer 投影，批次末统一刷一次。
     */
    async moveBatch(p: MoveBatchParams): Promise<{moved: number; skipped: number}> {
        const movable: string[] = [];
        const targets = new Map<string, string>();
        let blocked = 0;
        for (const sourcePath of p.paths) {
            if (Path.hasPrefix(p.targetDir, sourcePath)) {
                p.notify(coreT({key: 'ui.vfs.move_self_blocked'}));
                blocked += 1;
                continue;
            }
            const destination = Path.join(p.targetDir, Path.basename(sourcePath));
            if (!destination.ok) {
                p.notify(ToastMessage.toast(coreT({key: 'ui.common.move_failed'}), destination.error));
                blocked += 1;
                continue;
            }
            const newPath = destination.value;
            const protectReason = newPath === sourcePath ? null : p.isProtectedPath?.(sourcePath) ?? null;
            if (newPath !== sourcePath && protectReason == null) {
                movable.push(sourcePath);
                targets.set(sourcePath, newPath);
                continue;
            }
            if (protectReason != null) {
                p.notify(protectReason);
            }
            blocked += 1;
        }
        const movedPaths: string[] = [];
        if (p.useUserVfsTurn && p.sessionId != null) {
            if (movable.length === 0) {
                return {moved: 0, skipped: blocked};
            }
            const moved = await this.userVfsTurnManager.sessionMoveBatch(p.sessionId, movable, p.targetDir);
            if (!moved.ok) {
                p.notify(ToastMessage.toast(coreT({key: 'ui.common.move_failed'}), moved.error));
            } else {
                const batchMove = moved.value;
                movedPaths.push(...batchMove.movedPaths);
                if (batchMove.skipped > 0) {
                    p.notify(coreT({key: 'ui.vfs.target_exists_skipped'}));
                }
            }
        } else {
            const batch = await this.vfsService.mv(movable, p.targetDir);
            if (batch.ok) {
                movedPaths.push(...batch.value.movedPaths);
                if (batch.value.skipped > 0) {
                    p.notify(coreT({key: 'ui.vfs.target_exists_skipped'}));
                }
            } else {
                p.notify(ToastMessage.toast(coreT({key: 'ui.common.move_failed'}), batch.error));
            }
        }
        for (const sourcePath of movedPaths) {
            const isDir = p.kindByPath.get(sourcePath) === 'dir' || p.dirPathSet.has(sourcePath);
            if (isDir && (p.currentPath === sourcePath || p.currentPath.startsWith(`${sourcePath}/`))) {
                p.onDirRemapped?.(sourcePath, targets.get(sourcePath)!);
            }
        }
        if (p.useUserVfsTurn && movedPaths.length > 0 && p.sessionId != null) {
            await this.userVfsTurnManager.refreshComposerStatus(p.sessionId);
        }
        return {moved: movedPaths.length, skipped: blocked + movable.length - movedPaths.length};
    }

}
