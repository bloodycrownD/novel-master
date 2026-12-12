/**
 * 文件条目的写操作编排服务：删除 / 改名 / 新建 / 批量移动（保护路径校验、自交与
 * 祖先拦截、规则迁移、批次末 composer 状态刷新）与 workplace 规则切换。R4 七方法
 * 缩壳（spec R4 定名）：规则族逐方法一行转调 vfsRepo（core WorkplaceRuleOps 编排），
 * 会话通道经 userVfsTurnManager 行、补偿删除经 userVfsTurnRepo 行。会话通道适配器
 * 的 unknown→AppError 断言：core executeOp 失败通道运行时装的就是 AppError（与
 * executeSessionOp 现状透传一致）。端口面见 `../port/vfs-entry.port.ts`。
 */
import {AppError, Result} from '@novel-master/core/common';
import {type InclusionMode} from '@novel-master/core/model/workplace';
import {Services} from '@/lib/service/registry';
import type {SessionRenameChannel} from '@/lib/repository/vfs/port/vfs.port';
import {ToastMessage} from '@/lib/errors/toast-message';
import {coreT} from '@/lib/utils/i18n/core';
import type {CreateEntryParams, DeleteEntryParams, MoveBatchParams, RenameEntryParams, VfsEntryService} from '../port/vfs-entry.port';

export class VfsEntryManager implements VfsEntryService {
    private get workplace() { return Services.get('workplace'); }
    private get vfsRepo() { return Services.get('vfsRepo'); }
    private get userVfsTurnManager() { return Services.get('userVfsTurnManager'); }
    private get userVfsTurnRepo() { return Services.get('userVfsTurnRepo'); }

    /** 会话通道 rename 适配器：mobile 的 sessionRenameFile（unknown 错误通道）转 core SessionRenameChannel 形态。 */
    private sessionRenameChannel(): SessionRenameChannel {
        return async q => {
            const renamed = await this.userVfsTurnManager.sessionRenameFile({sessionId: q.sessionId, oldPath: q.oldPath, newPath: q.newPath, options: q.skipComposerStatusRefresh ? {skipComposerStatusRefresh: true} : undefined});
            return renamed.ok ? Result.ok(undefined) : Result.err(renamed.error as AppError);
        };
    }

    /**
   * 删除。非会话通道把 cleanupRules 传进 core：规则清理与删除落在同一事务，清理
   * 失败整个事务回滚（删除失败 → 调用方既有失败提示，列表不变）。userVfsTurn 写入
   * 通道经核心 deleteEntryWithRulesCleanup 补偿编排（删后补 deleteRules 一体），
   * 成功后补一次状态条投影。
   */
    async deleteEntry(p: DeleteEntryParams): Promise<Result<void, unknown>> {
        const {path} = p;
        const recursive = p.recursive ?? true;
        const sessionId = p.sessionId;
        if (p.useUserVfsTurn && sessionId != null) {
            const deleted = await this.userVfsTurnRepo.deleteEntryWithRulesCleanup({sessionId, path, recursive});
            if (deleted.ok) await this.userVfsTurnManager.refreshComposerStatus(sessionId);
            return deleted;
        }
        return this.vfsRepo.deleteEntry(path, {recursive, cleanupRules: true});
    }

    /**
   * 改名（文件或目录）。R4 migrateRulesForRename 一行转调：kind 判定 → 通道分派
   * 移动 → 目录迁移 worktree 规则（迁移失败沿 Result.err 回传不推翻改名）。
   */
    renameEntry(p: RenameEntryParams): Promise<Result<void, unknown>> {
        return this.vfsRepo.migrateRulesForRename({
            workplace: p.workplaceRootPath != null ? this.workplace(p.workplaceRootPath) : null,
            oldPath: p.oldPath,
            newPath: p.newPath,
            isDir: p.isDir,
            session: p.useUserVfsTurn && p.sessionId != null ? this.sessionRenameChannel() : undefined,
        });
    }

    async createFile(p: CreateEntryParams): Promise<Result<void, unknown>> {
        const {sessionId, useUserVfsTurn, path} = p;
        if (useUserVfsTurn && sessionId != null) {
            return this.userVfsTurnManager.sessionCreateFile(sessionId, path);
        }
        return this.vfsRepo.createFile(path);
    }

    /** 新建目录：workplace 在场时随建默认规则（Core merge 语义，表单由调用方映射）。 */
    async createDirectory(p: CreateEntryParams): Promise<Result<void, unknown>> {
        const {workplaceRootPath, sessionId, useUserVfsTurn, path, dirRule} = p;
        if (useUserVfsTurn && sessionId != null) {
            const created = await this.userVfsTurnManager.sessionCreateDirectory(sessionId, path);
            if (!created.ok) return created;
        } else {
            const created = await this.vfsRepo.createDirectory(path);
            if (!created.ok) return created;
        }
        if (workplaceRootPath != null && dirRule != null) {
            // 规则写失败不拦截建目录（与既有行为一致：失败由列表刷新呈现）。
            await this.vfsRepo.setDefaultDirRule({workplace: this.workplace(workplaceRootPath), dirRule});
        }
        return Result.ok(undefined);
    }

    /** Cycle file inclusion auto → show → hide；规则写失败沿 Result 上行，由调用方提示。 */
    // nm-style: keep-public — vfs-file.manager 集成测试以行为断言（fake workplace），锁名
    cycleFileInclusion(workplaceRootPath: string, path: string, currentMode: InclusionMode): Promise<Result<InclusionMode, AppError>> {
        return this.vfsRepo.cycleFileInclusion({workplace: this.workplace(workplaceRootPath), path, currentMode});
    }

    /** Toggle directory rule on/off; root directory cannot be disabled（根目录锁定守卫沿 Result.err 上行）. */
    // nm-style: keep-public — manager 层对外入口，单点是消费 hook 的正常形态
    toggleDirRuleEnabled(workplaceRootPath: string, dirPath: string, currentlyEnabled: boolean): Promise<Result<boolean, AppError>> {
        return this.vfsRepo.toggleDirRuleEnabled({workplace: this.workplace(workplaceRootPath), dirPath, currentlyEnabled});
    }

    /**
   * 批量移动：R4 moveEntriesBatch 一行转调（自交拦截、保护路径校验、目录改名迁移
   * 规则、会话通道批量恒并投影），结构化 failures 映射回既有 toast 文案；批次末
   * 投影一次。单项失败计 skipped 不中断批次；汇总文案归 hook（reload 后统一出）。
   */
    // nm-style: keep-public — manager 层对外入口（批量移动编排），唯一消费者是 useVfsFileManager；内联会把编排塞进 hook 层破坏依赖方向
    async moveBatch(p: MoveBatchParams): Promise<{moved: number; skipped: number}> {
        const report = await this.vfsRepo.moveEntriesBatch({
            workplace: p.workplaceRootPath != null ? this.workplace(p.workplaceRootPath) : null,
            paths: p.paths,
            targetDir: p.targetDir,
            kindByPath: p.kindByPath,
            dirPathSet: p.dirPathSet,
            currentPath: p.currentPath,
            isProtectedPath: p.isProtectedPath,
            onDirRemapped: p.onDirRemapped,
            session: p.useUserVfsTurn && p.sessionId != null ? this.sessionRenameChannel() : undefined,
        });
        for (const failure of report.failures) {
            if (failure.reason === 'self') p.notify(coreT({key: 'ui.vfs.move_self_blocked'}));
            else if (failure.reason === 'protected') p.notify(failure.message);
            else if (failure.reason === 'exists') p.notify(coreT({key: 'ui.vfs.target_exists_skipped'}));
            else p.notify(ToastMessage.toast(coreT({key: 'ui.common.move_failed'}), failure.error));
        }
        if (p.useUserVfsTurn && report.moved > 0 && p.sessionId != null) {
            await this.userVfsTurnManager.refreshComposerStatus(p.sessionId);
        }
        return {moved: report.moved, skipped: report.skipped};
    }
}
