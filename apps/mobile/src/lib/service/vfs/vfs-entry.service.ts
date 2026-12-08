/**
 * 文件条目的写操作编排：删除 / 改名 / 新建 / 批量移动（保护路径校验、自交与
 * 祖先拦截、规则迁移、批次末 composer 状态刷新）与 workplace 规则切换。会话域
 * userVfsTurn 分支经 UserVfsTurnManager。core 服务对象由调用方（hook / service）
 * 以参数注入，本模块不持 runtime。
 */
import {AppError, AppErrorOps, Result} from '@novel-master/core/common';
import {Path} from '@novel-master/core/common';
import {VfsParts, type VfsService} from '@novel-master/core/service/vfs';
import {type InclusionMode, type SetDirRuleInput} from '@novel-master/core/model/workplace';
import {type WorkplaceService} from '@novel-master/core/service/workplace';
import type {MobileNovelMasterRuntime} from '../../manager/runtime.port';
import {ToastMessage} from '@/lib/errors/toast-message';
import {coreT} from '@/lib/infra/i18n/core';
import {VfsInclusionCycle} from '../../logic/vfs/vfs-inclusion-cycle';
import {Repositories} from '@/lib/repository/repositories';
import {UserVfsTurnManager, type ExecuteSessionUserVfsOpOptions} from './user-vfs-turn.service';

/** {@link VfsEntryManager.deleteEntry} 的参数。 */
type DeleteEntryParams = {
    readonly runtime: MobileNovelMasterRuntime;
    readonly vfs: VfsService;
    readonly path: string;
    readonly recursive?: boolean;
    readonly useUserVfsTurn: boolean;
    /** 传入且 useUserVfsTurn 时走会话 userVfsTurn 删除通道；规则清理按它构造 workplace。 */
    readonly sessionId?: string;
    /** 所在浏览器子树的根（规则清理的 workplace 构造形参；缺省退化为 path 自身）。 */
    readonly rootPath?: string;
    /** toast 出口：规则清理失败（删除已成功、不能报删除失败）时提示，弹 toast 归 hook。 */
    readonly notify?: (message: string) => void;
};

/** {@link VfsEntryManager.renameEntry} 的参数。 */
type RenameEntryParams = {
    readonly runtime: MobileNovelMasterRuntime;
    readonly vfs: VfsService;
    readonly workplace?: WorkplaceService | null;
    readonly sessionId?: string;
    readonly useUserVfsTurn: boolean;
    readonly oldPath: string;
    readonly newPath: string;
    readonly isDir: boolean;
    readonly options?: ExecuteSessionUserVfsOpOptions;
    /** toast 出口：目录改名本体已成功、规则迁移失败时提示，不推翻改名。 */
    readonly notify?: (message: string) => void;
};

/** {@link VfsEntryManager.createFile} / {@link VfsEntryManager.createDirectory} 的参数。 */
type CreateEntryParams = {
    readonly runtime: MobileNovelMasterRuntime;
    readonly vfs: VfsService;
    readonly workplace?: WorkplaceService | null;
    readonly sessionId?: string;
    readonly useUserVfsTurn: boolean;
    readonly path: string;
    /** 新建目录时随建默认规则（workplace 在场才传；表单映射归 lib/logic/vfs/dir-rule-form）。 */
    readonly dirRule?: SetDirRuleInput;
};

/** {@link VfsEntryManager.moveBatch} 的参数。 */
export type MoveBatchParams = {
    readonly runtime: MobileNovelMasterRuntime;
    readonly vfs: VfsService;
    readonly workplace?: WorkplaceService | null;
    readonly sessionId?: string;
    readonly useUserVfsTurn: boolean;
    readonly paths: readonly string[];
    readonly targetDir: string;
    readonly kindByPath: ReadonlyMap<string, 'dir' | 'file'>;
    readonly dirPathSet: ReadonlySet<string>;
    readonly currentPath: string;
    readonly isProtectedPath?: (path: string) => string | null;
    /** toast 出口：manager 只产出文案，弹 toast 归 hook。 */
    readonly notify: (message: string) => void;
    /** 目录改名波及当前目录时回报重映射（源目录 → 新目录），界面态归 hook。 */
    readonly onDirRemapped?: (from: string, to: string) => void;
};

export namespace VfsEntryManager {
    /**
   * 删除。非会话通道把 cleanupRules 传进 core：规则清理与删除落在同一事务，清理
   * 失败整个事务回滚（删除失败 → 调用方既有失败提示，列表不变）。userVfsTurn 写入
   * 通道不经 VfsService.delete 事务，规则清理仍在删除后执行，改为检查 Result、
   * 失败提示（删除已生效，不能报删除失败）。
   */
    export async function deleteEntry(p: DeleteEntryParams): Promise<Result<void, unknown>> {
        const {runtime, vfs, path} = p;
        const recursive = p.recursive ?? true;
        const sessionId = p.sessionId;
        if (p.useUserVfsTurn && sessionId != null) {
            const deleted = await UserVfsTurnManager.executeSessionOp(runtime, sessionId, () => runtime.userVfsTurn.delete(sessionId, path, recursive));
            if (!deleted.ok) return deleted;
            const cleared = await runtime.workplace(p.rootPath ?? path).deleteRules(path);
            if (!cleared.ok) p.notify?.(ToastMessage.toast(coreT({key: "ui.common.op_failed"}), cleared.error));
            return Result.ok(undefined);
        }
        return Repositories.get().vfs.deleteEntry(vfs, path, {recursive, cleanupRules: true});
    }

    /**
   * 改名（文件或目录）。目录改名会迁移 worktree 规则（批量时由调用方以
   * `options.skipComposerStatusRefresh` 合并批次末投影）；迁移失败只提示不推翻
   * 改名（改名本体已成功），改名本身的失败沿 Result 接力，文案由调用方统一走
   * formatVfsForUser。
   */
    export async function renameEntry(p: RenameEntryParams): Promise<Result<void, unknown>> {
        const {runtime, vfs, workplace, sessionId, useUserVfsTurn, oldPath, newPath, isDir, options} = p;
        if (useUserVfsTurn && sessionId != null) {
            const renamed = await UserVfsTurnManager.sessionRenameFile({runtime, sessionId, oldPath, newPath, options});
            if (!renamed.ok) return renamed;
        } else {
            const renamed = await VfsParts.moveEntry(vfs, oldPath, newPath);
            if (!renamed.ok) return renamed;
        }
        if (isDir && workplace != null) {
            // 目录改名迁移 worktree 规则：一条 UPDATE 批量重命名规则路径（rename 而非 copy），
            // 不残留旧路径规则；对未配置规则的文件不产生新行（auto 即默认，展示等价）。
            const migrated = await workplace.renameRules(oldPath, newPath);
            if (!migrated.ok) p.notify?.(ToastMessage.toast(coreT({key: "ui.common.op_failed"}), migrated.error));
        }
        return Result.ok(undefined);
    }

    export async function createFile(p: CreateEntryParams): Promise<Result<void, unknown>> {
        const {runtime, vfs, sessionId, useUserVfsTurn, path} = p;
        if (useUserVfsTurn && sessionId != null) {
            return UserVfsTurnManager.sessionCreateFile(runtime, sessionId, path);
        }
        return Repositories.get().vfs.createFile(vfs, path);
    }

    /** 新建目录：workplace 在场时随建默认规则（Core merge 语义，表单由调用方映射）。 */
    export async function createDirectory(p: CreateEntryParams): Promise<Result<void, unknown>> {
        const {runtime, vfs, workplace, sessionId, useUserVfsTurn, path, dirRule} = p;
        if (useUserVfsTurn && sessionId != null) {
            const created = await UserVfsTurnManager.sessionCreateDirectory(runtime, sessionId, path);
            if (!created.ok) return created;
        } else {
            const created = await Repositories.get().vfs.createDirectory(vfs, path);
            if (!created.ok) return created;
        }
        if (workplace != null && dirRule != null) {
            // 规则写失败不拦截建目录（与既有行为一致：失败由列表刷新呈现）。
            await workplace.setDirRule(dirRule);
        }
        return Result.ok(undefined);
    }

    /** Cycle file inclusion auto → show → hide；规则写失败沿 Result 上行，由调用方提示。 */
    // nm-style: keep-public — vfs-file.manager 集成测试以行为断言（fake workplace），锁名
    export async function cycleFileInclusion(workplace: WorkplaceService, path: string, currentMode: InclusionMode): Promise<Result<InclusionMode, AppError>> {
        const next = VfsInclusionCycle.cycledFrom(currentMode);
        const saved = await workplace.setFileRule({path, inclusionMode: next});
        if (!saved.ok) return Result.err(saved.error);
        return Result.ok(next);
    }

    /** Toggle directory rule on/off; root directory cannot be disabled（根目录锁定守卫沿 Result.err 上行）. */
    // nm-style: keep-public — manager 层对外入口，单点是消费 hook 的正常形态
    export async function toggleDirRuleEnabled(workplace: WorkplaceService, dirPath: string, currentlyEnabled: boolean): Promise<Result<boolean, AppError>> {
        const nextEnabled = !currentlyEnabled;
        if (!nextEnabled && dirPath === workplace.rootPath) {
            return Result.err(new AppError('WORKPLACE_ROOT_RULE_LOCKED', {detail: coreT({key: 'ui.vfs.root_rule_locked'})}));
        }
        const ruled = await workplace.setDirRule({dirPath, ruleEnabled: nextEnabled});
        if (!ruled.ok) return Result.err(ruled.error);
        return Result.ok(nextEnabled);
    }

    /**
   * 批量移动：逐项保护路径校验、自交与祖先拦截、目录改名迁移规则并回报当前目录
   * 重映射；批量时跳过每次 op 后的 composer 投影，批次末统一刷一次。单项失败计
   * skipped 并 toast，不中断批次；汇总文案归 hook（reload 后统一出）。
   */
    // nm-style: keep-public — manager 层对外入口（批量移动编排），唯一消费者是 useVfsFileManager；内联会把编排塞进 hook 层破坏依赖方向
    export async function moveBatch(p: MoveBatchParams): Promise<{moved: number; skipped: number}> {
        const {runtime, vfs, workplace, sessionId, useUserVfsTurn, paths, targetDir, kindByPath, dirPathSet, currentPath, isProtectedPath, notify, onDirRemapped} = p;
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
                const renamed = await renameEntry({runtime, vfs, workplace, sessionId, useUserVfsTurn, oldPath: sourcePath, newPath, isDir, options: renameOpts, notify});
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
            await UserVfsTurnManager.refreshComposerStatus(sessionId);
        }
        return {moved, skipped};
    }
}
