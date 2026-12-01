/**
 * 文件浏览器的复用流程：reload 数据流（list + 目录规则 + 智能排序 + 孤儿过滤 +
 * 行映射）、删除 / 移动 / 改名 / 创建的编排（保护路径校验、自交与祖先拦截、
 * 规则迁移、批次末 composer 状态刷新）、workplace 规则切换。core 服务对象一律
 * 由调用方（hook / service）以参数注入，本模块不持 runtime。
 */
import {AppError, AppErrorOps, Result} from '@novel-master/core/errors';
import {UserVfsTurnOps, type PhysicalVfsService, type VfsScope, type VfsService} from '@novel-master/core/vfs';
import {DEFAULT_WORKPLACE_DIR_RULE, type InclusionMode, type SetDirRuleInput, type WorkplaceDirRule, type WorkplaceService, type WorkplaceListRow} from '@novel-master/core/workplace';
import {Path} from '@novel-master/core/common';
import type {MobileNovelMasterRuntime} from '@/runtime/types';
import {ToastMessage} from '@/lib/errors/toast-message';
import {coreT} from '@/i18n/core';
import {VfsRowMapper, type MappedVfsRow} from '../vfs/vfs-row-mapper';
import {VfsDirectChildrenOrder} from '../vfs/vfs-direct-children-order';
import {VfsMovePath} from '../vfs/vfs-move-path';
import {VfsRepository} from '../repository/vfs.repository';
import {UserVfsTurnManager, type ExecuteSessionUserVfsOpOptions} from './user-vfs-turn.manager';

/** reload 数据流的产出：当前目录的行与全量 worktree 行（菜单元数据用）。 */
export type VfsReloadOutput = {
    readonly rows: MappedVfsRow[];
    readonly worktreeRows: WorkplaceListRow[];
};

/** {@link VfsFileManager.reloadRows} 的参数：scope 对应的服务对象与目标目录。 */
type ReloadRowsParams = {
    readonly vfs: VfsService | PhysicalVfsService;
    /** 非工作区域（技能目录等）不传：列表退化为纯 VFS 排序。 */
    readonly workplace?: WorkplaceService | null;
    readonly smartSortRule?: MobileNovelMasterRuntime['smartSortRule'] | null;
    readonly path: string;
    /** 面包屑名字缓存：本次 list 的合成目录行（项目/会话名）逐段累积进去。 */
    readonly labelByPath: Map<string, string>;
};

/** {@link VfsFileManager.deleteEntry} 的参数。 */
type DeleteEntryParams = {
    readonly runtime: MobileNovelMasterRuntime;
    readonly scope: VfsScope;
    readonly vfs: VfsService;
    readonly path: string;
    readonly recursive?: boolean;
    readonly useUserVfsTurn: boolean;
    /** 传入且 useUserVfsTurn 时走会话 userVfsTurn 删除通道。 */
    readonly sessionId?: string;
};

/** {@link VfsFileManager.renameEntry} 的参数。 */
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
};

/** {@link VfsFileManager.createFile} / {@link VfsFileManager.createDirectory} 的参数。 */
type CreateEntryParams = {
    readonly runtime: MobileNovelMasterRuntime;
    readonly vfs: VfsService;
    readonly workplace?: WorkplaceService | null;
    readonly sessionId?: string;
    readonly useUserVfsTurn: boolean;
    readonly path: string;
    /** 新建目录时随建默认规则（workplace 在场才传；表单映射归 ui/dir-rule-form）。 */
    readonly dirRule?: SetDirRuleInput;
};

/** {@link VfsFileManager.moveBatch} 的参数。 */
export type MoveBatchParams = {
    readonly runtime: MobileNovelMasterRuntime;
    readonly scope: VfsScope;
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

/** 导入目标目录在确认文案里的写法：根路径说人话，其余带引号原样。 */
function importTargetLabel(path: string): string {
    return path === '/' ? coreT({key: "ui.vfs.target_root_quoted"}) : `「${path}」`;
}

export namespace VfsFileManager {
    /** ZIP 导入：覆盖目标目录下全部文件。 */
    // nm-style: keep-public — vfs-character-card-menu.test.ts 锁文案接线，测试锁名
    export function zipImportConfirmCopy(path: string): string {
        return coreT({key: "ui.vfs.import_overwrite_confirm", params: {target: importTargetLabel(path)}});
    }

    /** 角色卡导入：只覆盖目标目录下的同名角色卡文件（与 ZIP 文案语义不同）。 */
    // nm-style: keep-public — vfs-character-card-menu.test.ts 锁文案接线，测试锁名
    export function characterCardImportConfirmCopy(path: string): string {
        return coreT({key: "ui.vfs.import_card_confirm", params: {target: importTargetLabel(path)}});
    }

    /** 单文件导入的同名覆盖确认文案（数量来自 core 报的 conflicts 条数）。 */
    // nm-style: keep-public — vfs-character-card-menu.test.ts 锁文案接线，测试锁名
    export function singleFileImportConfirmCopy(conflictCount: number): string {
        return coreT({key: "ui.vfs.conflict_confirm", params: {count: conflictCount}});
    }

    /** 单文件导入成功 toast；非 UTF-8 跳过项非空时明示跳过数（spec D6）。 */
    // nm-style: keep-public — vfs-character-card-menu.test.ts 锁文案接线，测试锁名
    export function singleFileImportToast(skippedBinary: readonly string[]): string {
        return skippedBinary.length > 0 ? coreT({key: "ui.vfs.single_import_skipped", params: {count: skippedBinary.length}}) : coreT({key: "ui.vfs.single_import_done"});
    }

    /**
   * reload 数据流：list（权威源）+ 目录规则 + worktree 行 + 智能排序 + 孤儿过滤 +
   * 行映射。worktree 上有但 VFS 没有的路径是孤儿残留（如 rename 没清理掉的旧
   * 目录壳），不渲染给用户。已知失败与未知异常都收进 Result.err（错误通道迁移
   * 四期），toast 归 hook。
   */
    // nm-style: keep-public — reload 数据流（list + 目录规则 + worktree + 智能排序 + 孤儿过滤）的唯一编排点，单点是消费 hook 的正常形态
    export async function reloadRows(p: ReloadRowsParams): Promise<Result<VfsReloadOutput, unknown>> {
        const {vfs, workplace, smartSortRule, path, labelByPath} = p;
        try {
            const [listResult, allRowsResult, dirRuleResult] = await Promise.all([
                VfsRepository.list(vfs, path),
                workplace != null ? VfsRepository.buildListRows(workplace) : Promise.resolve(Result.ok([] as WorkplaceListRow[])),
                workplace != null ? VfsRepository.getDirRule(workplace, path) : Promise.resolve(null),
            ]);
            if (!listResult.ok) {
                return Result.err(listResult.error);
            }
            const listEntries = listResult.value;
            let dirRule: WorkplaceDirRule | undefined;
            if (dirRuleResult != null) {
                if (!dirRuleResult.ok) {
                    return Result.err(dirRuleResult.error);
                }
                dirRule = dirRuleResult.value;
            }
            const allRows = allRowsResult.ok ? allRowsResult.value : [];
            // 智能排序目录才拉预编译规则（懒加载；其它排序方式零额外查表）。
            const compiledRules = (dirRule?.sortField ?? DEFAULT_WORKPLACE_DIR_RULE.sortField) === 'smart' && smartSortRule != null ? await VfsRepository.listCompiledRules(smartSortRule) : undefined;
            if (compiledRules != null && !compiledRules.ok) {
                return Result.err(compiledRules.error);
            }
            const smartRules = compiledRules?.value;
            // 面包屑名字缓存：记录带 label 的合成目录行（项目/会话名）。
            for (const entry of listEntries) {
                if (entry.label != null) {
                    labelByPath.set(entry.path, entry.label);
                }
            }
            const metaByPath = new Map<string, WorkplaceListRow>();
            for (const row of allRows) {
                metaByPath.set(row.path, row);
            }

            const vfsPathSet = new Set(listEntries.map(e => e.path));
            const childPaths = new Set<string>();
            for (const row of allRows) {
                if (row.kind === 'dir' && VfsRowMapper.isDirectChild(path, row.path)) {
                    childPaths.add(row.path);
                }
            }
            const kindByPath = new Map<string, 'dir' | 'file'>();
            for (const entry of listEntries) {
                childPaths.add(entry.path);
                kindByPath.set(entry.path, entry.kind === 'directory' ? 'dir' : entry.kind);
            }

            const orderedPaths = VfsDirectChildrenOrder.orderedDirectChildPaths({
                parentPath: path,
                rows: allRows,
                extraPaths: [...childPaths],
                dirRule: dirRule ?? null,
                kindByPath,
                smartRules,
            }).filter(orderedPath => vfsPathSet.has(orderedPath));

            const mapped = orderedPaths.map(orderedPath => {
                const meta = metaByPath.get(orderedPath);
                if (meta) {
                    const count = meta.kind === 'dir' ? VfsRowMapper.countFilesInDir(allRows, orderedPath) : undefined;
                    return VfsRowMapper.mapWorktreeRow(meta, count);
                }
                const vfsEntry = listEntries.find((e) => e.path === orderedPath);
                if (vfsEntry) {
                    return VfsRowMapper.mapVfsListEntry(vfsEntry);
                }
                return VfsRowMapper.mapVfsListEntry({path: orderedPath, kind: 'file'});
            });
            // 无 workplace（非工作区域，如技能目录）：剥掉纳入状态/目录规则 tag 与
            // subtitle（跟随·全内容等是工作区语义，在此无意义）。
            const rows = workplace == null ? mapped.map(row => ({...row, subtitle: '', badge: null})) : mapped;
            return Result.ok({rows, worktreeRows: allRows});
        } catch (error) {
            return Result.err(error);
        }
    }

    /** worktree 行刷新（纳入状态切换后不整页 reload，只重映射可见行）。 */
    // nm-style: keep-public — manager 层对外入口，单点是消费 hook 的正常形态
    export async function fetchWorktreeRows(workplace: WorkplaceService | null | undefined): Promise<Result<WorkplaceListRow[], unknown>> {
        if (workplace == null) {
            return Result.ok([]);
        }
        const built = await VfsRepository.buildListRows(workplace);
        if (!built.ok) return Result.err(built.error);
        return Result.ok(built.value);
    }

    /** 工作区文件管理器删除：VFS 变更 + worktree 规则清理（与 Desktop handleVfsDelete 对齐）。 */
    export async function deleteEntry(p: DeleteEntryParams): Promise<Result<void, unknown>> {
        const {runtime, scope, vfs, path} = p;
        const recursive = p.recursive ?? true;
        if (p.useUserVfsTurn && p.sessionId != null) {
            const deleted = await UserVfsTurnManager.executeSessionOp(runtime, p.sessionId, UserVfsTurnOps.buildDelete(path, recursive));
            if (!deleted.ok) return deleted;
        } else {
            const deleted = await VfsRepository.deleteEntry(vfs, path, {recursive});
            if (!deleted.ok) return deleted;
        }
        await VfsRepository.deleteRulesUnderLogicalPrefix(runtime.workplace(scope), path);
        return Result.ok(undefined);
    }

    /**
   * 改名（文件或目录）。目录改名会迁移 worktree 规则（批量时由调用方以
   * `options.skipComposerStatusRefresh` 合并批次末投影）；失败沿 Result 接力，
   * 文案由调用方统一走 formatVfsForUser。
   */
    export async function renameEntry(p: RenameEntryParams): Promise<Result<void, unknown>> {
        const {runtime, vfs, workplace, sessionId, useUserVfsTurn, oldPath, newPath, isDir, options} = p;
        if (useUserVfsTurn && sessionId != null) {
            const renamed = await UserVfsTurnManager.sessionRenameFile({runtime, sessionId, oldPath, newPath, options});
            if (!renamed.ok) return renamed;
        } else {
            const renamed = await VfsRepository.rename(vfs, oldPath, newPath);
            if (!renamed.ok) return renamed;
        }
        if (isDir && workplace != null) {
            await migrateDirRename(workplace, oldPath, newPath);
        }
        return Result.ok(undefined);
    }

    export async function createFile(p: CreateEntryParams): Promise<Result<void, unknown>> {
        const {runtime, vfs, sessionId, useUserVfsTurn, path} = p;
        if (useUserVfsTurn && sessionId != null) {
            return UserVfsTurnManager.sessionCreateFile(runtime, sessionId, path);
        }
        return VfsRepository.createFile(vfs, path);
    }

    /** 新建目录：workplace 在场时随建默认规则（Core merge 语义，表单由调用方映射）。 */
    export async function createDirectory(p: CreateEntryParams): Promise<Result<void, unknown>> {
        const {runtime, vfs, workplace, sessionId, useUserVfsTurn, path, dirRule} = p;
        if (useUserVfsTurn && sessionId != null) {
            const created = await UserVfsTurnManager.sessionCreateDirectory(runtime, sessionId, path);
            if (!created.ok) return created;
        } else {
            const created = await VfsRepository.createDirectory(vfs, path);
            if (!created.ok) return created;
        }
        if (workplace != null && dirRule != null) {
            // 规则写失败不拦截建目录（与既有行为一致：失败由列表刷新呈现）。
            await VfsRepository.setDirRule(workplace, dirRule);
        }
        return Result.ok(undefined);
    }

    /** Cycle file inclusion auto → show → hide. */
    // nm-style: keep-public — vfs-file.manager 集成测试以行为断言（fake workplace），锁名
    export async function cycleFileInclusion(workplace: WorkplaceService, logicalPath: string, currentMode: InclusionMode): Promise<InclusionMode> {
        const INCLUSION_CYCLE: InclusionMode[] = ['auto', 'show', 'hide'];
        const next = INCLUSION_CYCLE[(INCLUSION_CYCLE.indexOf(currentMode) + 1) % INCLUSION_CYCLE.length];
        await VfsRepository.setFileRule(workplace, {logicalPath, inclusionMode: next});
        return next;
    }

    /** Set directory rule enabled; root cannot be disabled（守卫沿 Result.err 上行，五期）. */
    // nm-style: keep-public — manager 层对外入口（根目录锁定守卫 + 规则落库），单点是消费入口的正常形态
    export async function setDirRuleEnabled(workplace: WorkplaceService, logicalPath: string, enabled: boolean): Promise<Result<void, AppError>> {
        if (!enabled && logicalPath === VfsRepository.scopeRootPath(workplace.scope)) {
            return Result.err(new AppError('WORKPLACE_ROOT_RULE_LOCKED', {detail: '根目录规则不可关闭'}));
        }
        return VfsRepository.setDirRule(workplace, {
            logicalPath,
            ruleEnabled: enabled,
        });
    }

    /** Toggle directory rule on/off; root directory cannot be disabled. */
    // nm-style: keep-public — manager 层对外入口，单点是消费 hook 的正常形态
    export async function toggleDirRuleEnabled(workplace: WorkplaceService, logicalPath: string, currentlyEnabled: boolean): Promise<Result<boolean, AppError>> {
        const nextEnabled = !currentlyEnabled;
        const ruled = await setDirRuleEnabled(workplace, logicalPath, nextEnabled);
        if (!ruled.ok) return Result.err(ruled.error);
        return Result.ok(nextEnabled);
    }

    /**
   * Copy workplace dir/file rules from oldDir prefix onto newDir after a VFS rename.
   * 一条 SQL UPDATE 批量重命名规则路径（rename 而非 copy），不残留旧路径规则；
   * 对未配置规则的文件不产生新行（auto 即默认，展示等价）。
   */
    // nm-style: keep-public — manager 层对外入口（目录改名后的规则迁移），单点是消费 hook 的正常形态
    export async function migrateDirRename(workplace: WorkplaceService, oldDir: string, newDir: string): Promise<void> {
        await VfsRepository.renameRulesUnderLogicalPrefix(workplace, oldDir, newDir);
    }

    /** 规则变更后刷新会话规则快照并清空 file_cache（workplace 差集 suggest 已废止）。 */
    export async function refreshRuleSnapshot(p: {sessionId: string; sessionKkv: MobileNovelMasterRuntime['sessionKkv']; workplace: WorkplaceService}): Promise<Result<void, AppError>> {
        return VfsRepository.refreshRuleSnapshot(p);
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
            if (VfsMovePath.isSelfOrAncestorPath(sourcePath, targetDir)) {
                notify(coreT({key: "ui.vfs.move_self_blocked"}));
                skipped += 1;
                continue;
            }
            const newPath = VfsMovePath.resolveMoveDestination(sourcePath, targetDir);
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
                const renamed = await renameEntry({runtime, vfs, workplace, sessionId, useUserVfsTurn, oldPath: sourcePath, newPath, isDir, options: renameOpts});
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

    /** 目录改名波及当前目录时的新路径计算（纯路径映射，回写 currentPath 前用）。 */
    export function remapPathUnderDir(currentPath: string, fromDir: string, toDir: string): string {
        return Path.remapUnderDir(currentPath, fromDir, toDir);
    }
}
