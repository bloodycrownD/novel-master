/**
 * 文件条目的写操作编排实现：删除 / 改名 / 新建 / 批量移动（保护路径校验、自交与
 * 祖先拦截、规则迁移、批次末 composer 状态刷新）与 workplace 规则切换。会话域
 * userVfsTurn 分支经 userVfsTurnManager 行。core 服务对象经 deps 懒解析（登记行
 * vfsEntries 注入），workplace 按 workplaceRootPath 现建，本模块不持 runtime。
 * 端口面见 `../port/vfs-entry.port.ts`。
 */
import {AppError, AppErrorOps, Result} from '@novel-master/core/common';
import {Path} from '@novel-master/core/common';
import {VfsParts} from '@novel-master/core/service/vfs';
import {type InclusionMode} from '@novel-master/core/model/workplace';
import {ToastMessage} from '@/lib/errors/toast-message';
import {coreT} from '@/lib/utils/i18n/core';
import {VfsInclusionCycle} from '../../../logic/vfs/vfs-inclusion-cycle';
import type {CreateEntryParams, DeleteEntryParams, MoveBatchParams, RenameEntryParams, VfsEntryService, VfsEntryServiceDeps} from '../port/vfs-entry.port';

// nm-style: keep-bare: 工厂+类型族(skill 5.3 例外)
/** vfsEntries 行的工厂：deps 由登记行注入（懒解析），service 不自己取 runtime。 */
export function createVfsEntryManager(deps: VfsEntryServiceDeps): VfsEntryService {
    /**
     * 改名（文件或目录）。目录改名会迁移 worktree 规则（批量时由调用方以
     * `options.skipComposerStatusRefresh` 合并批次末投影）；迁移失败只提示不推翻
     * 改名（改名本体已成功），改名本身的失败沿 Result 接力，文案由调用方统一走
     * formatVfsForUser。
     */
    const renameEntry = async (p: RenameEntryParams): Promise<Result<void, unknown>> => {
        const {workplaceRootPath, sessionId, useUserVfsTurn, oldPath, newPath, isDir, options} = p;
        if (useUserVfsTurn && sessionId != null) {
            const renamed = await deps.userVfsTurnManager.sessionRenameFile({sessionId, oldPath, newPath, options});
            if (!renamed.ok) return renamed;
        } else {
            const renamed = await VfsParts.moveEntry(deps.vfs(), oldPath, newPath);
            if (!renamed.ok) return renamed;
        }
        if (isDir && workplaceRootPath != null) {
            // 目录改名迁移 worktree 规则：一条 UPDATE 批量重命名规则路径（rename 而非 copy），
            // 不残留旧路径规则；对未配置规则的文件不产生新行（auto 即默认，展示等价）。
            const migrated = await deps.workplace(workplaceRootPath).renameRules(oldPath, newPath);
            if (!migrated.ok) p.notify?.(ToastMessage.toast(coreT({key: "ui.common.op_failed"}), migrated.error));
        }
        return Result.ok(undefined);
    };

    return {
    /**
     * 删除。非会话通道把 cleanupRules 传进 core：规则清理与删除落在同一事务，清理
     * 失败整个事务回滚（删除失败 → 调用方既有失败提示，列表不变）。userVfsTurn 写入
     * 通道不经 VfsService.delete 事务，规则清理仍在删除后执行，改为检查 Result、
     * 失败提示（删除已生效，不能报删除失败）。
     */
    async deleteEntry(p: DeleteEntryParams): Promise<Result<void, unknown>> {
        const {path} = p;
        const recursive = p.recursive ?? true;
        const sessionId = p.sessionId;
        if (p.useUserVfsTurn && sessionId != null) {
            const deleted = await deps.userVfsTurnManager.executeSessionOp(sessionId, () => deps.userVfsTurn.delete(sessionId, path, recursive));
            if (!deleted.ok) return deleted;
            const cleared = await deps.workplace(p.workplaceRootPath ?? path).deleteRules(path);
            if (!cleared.ok) p.notify?.(ToastMessage.toast(coreT({key: "ui.common.op_failed"}), cleared.error));
            return Result.ok(undefined);
        }
        return deps.vfsRepo.deleteEntry(path, {recursive, cleanupRules: true});
    },

    renameEntry,

    async createFile(p: CreateEntryParams): Promise<Result<void, unknown>> {
        const {sessionId, useUserVfsTurn, path} = p;
        if (useUserVfsTurn && sessionId != null) {
            return deps.userVfsTurnManager.sessionCreateFile(sessionId, path);
        }
        return deps.vfsRepo.createFile(path);
    },

    /** 新建目录：workplace 在场时随建默认规则（Core merge 语义，表单由调用方映射）。 */
    async createDirectory(p: CreateEntryParams): Promise<Result<void, unknown>> {
        const {workplaceRootPath, sessionId, useUserVfsTurn, path, dirRule} = p;
        if (useUserVfsTurn && sessionId != null) {
            const created = await deps.userVfsTurnManager.sessionCreateDirectory(sessionId, path);
            if (!created.ok) return created;
        } else {
            const created = await deps.vfsRepo.createDirectory(path);
            if (!created.ok) return created;
        }
        if (workplaceRootPath != null && dirRule != null) {
            // 规则写失败不拦截建目录（与既有行为一致：失败由列表刷新呈现）。
            await deps.workplace(workplaceRootPath).setDirRule(dirRule);
        }
        return Result.ok(undefined);
    },

    /** Cycle file inclusion auto → show → hide；规则写失败沿 Result 上行，由调用方提示。 */
    // nm-style: keep-public — vfs-file.manager 集成测试以行为断言（fake workplace），锁名
    async cycleFileInclusion(workplaceRootPath: string, path: string, currentMode: InclusionMode): Promise<Result<InclusionMode, AppError>> {
        const next = VfsInclusionCycle.cycledFrom(currentMode);
        const saved = await deps.workplace(workplaceRootPath).setFileRule({path, inclusionMode: next});
        if (!saved.ok) return Result.err(saved.error);
        return Result.ok(next);
    },

    /** Toggle directory rule on/off; root directory cannot be disabled（根目录锁定守卫沿 Result.err 上行）. */
    // nm-style: keep-public — manager 层对外入口，单点是消费 hook 的正常形态
    async toggleDirRuleEnabled(workplaceRootPath: string, dirPath: string, currentlyEnabled: boolean): Promise<Result<boolean, AppError>> {
        const workplace = deps.workplace(workplaceRootPath);
        const nextEnabled = !currentlyEnabled;
        if (!nextEnabled && dirPath === workplace.rootPath) {
            return Result.err(new AppError('WORKPLACE_ROOT_RULE_LOCKED', {detail: coreT({key: 'ui.vfs.root_rule_locked'})}));
        }
        const ruled = await workplace.setDirRule({dirPath, ruleEnabled: nextEnabled});
        if (!ruled.ok) return Result.err(ruled.error);
        return Result.ok(nextEnabled);
    },

    /**
     * 批量移动：逐项保护路径校验、自交与祖先拦截、目录改名迁移规则并回报当前目录
     * 重映射；批量时跳过每次 op 后的 composer 投影，批次末统一刷一次。单项失败计
     * skipped 并 toast，不中断批次；汇总文案归 hook（reload 后统一出）。
     */
    // nm-style: keep-public — manager 层对外入口（批量移动编排），唯一消费者是 useVfsFileManager；内联会把编排塞进 hook 层破坏依赖方向
    async moveBatch(p: MoveBatchParams): Promise<{moved: number; skipped: number}> {
        const {workplaceRootPath, sessionId, useUserVfsTurn, paths, targetDir, kindByPath, dirPathSet, currentPath, isProtectedPath, notify, onDirRemapped} = p;
        let moved = 0;
        let skipped = 0;
        // WHY: 批量时跳过每次 op 后的 composer 投影；批次结束统一刷一次。
        // 投影收窄为仅 annotate；本开关仅合并批次末 notify。
        const renameOpts = useUserVfsTurn ? {skipComposerStatusRefresh: true as const} : undefined;
        const moveFailed = (err: unknown): void => {
            skipped += 1;
            if (AppErrorOps.is(err, 'VFS_ALREADY_EXISTS')) {
                notify(coreT({key: "ui.vfs.target_exists_skipped"}));
            } else {
                notify(ToastMessage.toast(coreT({key: "ui.common.move_failed"}), err));
            }
        };
        for (const sourcePath of paths) {
            // 自交与祖先拦截：目标等于源自身或落在源子树（核心层 Path.hasPrefix，前缀来自已有路径）。
            if (Path.hasPrefix(targetDir, sourcePath)) {
                notify(coreT({key: "ui.vfs.move_self_blocked"}));
                skipped += 1;
                continue;
            }
            // 移动目的地：目标目录 + 源 basename（核心层 Path.join，保留 basename 语义）。
            const destination = Path.join(targetDir, Path.basename(sourcePath));
            if (!destination.ok) {
                moveFailed(destination.error);
                continue;
            }
            const newPath = destination.value;
            if (newPath === sourcePath) {
                continue;
            }
            const kind = kindByPath.get(sourcePath);
            const isDir = kind === 'dir' || dirPathSet.has(sourcePath);
            const protectReason = isProtectedPath ? isProtectedPath(sourcePath) : null;
            if (protectReason != null) {
                notify(protectReason);
                skipped += 1;
                continue;
            }
            try {
                const renamed = await renameEntry({workplaceRootPath, sessionId, useUserVfsTurn, oldPath: sourcePath, newPath, isDir, options: renameOpts, notify});
                if (!renamed.ok) {
                    moveFailed(renamed.error);
                    continue;
                }
                if (isDir && (currentPath === sourcePath || currentPath.startsWith(`${sourcePath}/`))) {
                    onDirRemapped?.(sourcePath, newPath);
                }
                moved += 1;
            } catch (err) {
                moveFailed(err);
            }
        }
        if (useUserVfsTurn && moved > 0 && sessionId != null) {
            await deps.userVfsTurnManager.refreshComposerStatus(sessionId);
        }
        return {moved, skipped};
    },
    };
}
