/**
 * VFS / workplace 的 core 访问收口：list、纯 VFS 写、目录规则读写、规则前缀删改、
 * 根路径解析、规则快照刷新、模板拉取/回推。每个函数只收它封装的那几个 core
 * 服务对象，不持 runtime。
 */
import {UserVfsSaveBaseline, VfsEntryOps, VfsMove, type PhysicalVfsService, type VfsListEntry, type VfsScope, type VfsService} from '@novel-master/core/vfs';
import {RuleSnapshot, WorkplaceScope, type InclusionMode, type SetDirRuleInput, type WorkplaceDirRule, type WorkplaceListRow, type WorkplaceService} from '@novel-master/core/workplace';
import type {SessionService} from '@novel-master/core/chat';
import type {SessionKkvService} from '@novel-master/core/session-kkv';
import {Result, type AppError} from '@novel-master/core/errors';
import type {CompiledSmartSortRule, SmartSortRuleService} from '@novel-master/core/smart-sort-rule';

/** 规则快照刷新的参数：会话 KKV 与 scope 对应的 workplace。 */
type RefreshRuleSnapshotParams = {
    readonly sessionId: string;
    readonly sessionKkv: SessionKkvService;
    readonly workplace: WorkplaceService;
};

export namespace VfsRepository {
    export async function list(vfs: VfsService | PhysicalVfsService, path: string): Promise<Result<VfsListEntry[], AppError>> {
        return vfs.list(path);
    }

    export async function createFile(vfs: VfsService, path: string, content = ''): Promise<Result<void, unknown>> {
        await VfsEntryOps.createFile(vfs, path, content);
        return Result.ok(undefined);
    }

    export async function createDirectory(vfs: VfsService, path: string): Promise<Result<void, unknown>> {
        await VfsEntryOps.createDirectory(vfs, path);
        return Result.ok(undefined);
    }

    /** 纯 VFS 改名/移动（文件与目录同走 `VfsMove.move`）。 */
    export async function rename(vfs: VfsService, oldPath: string, newPath: string): Promise<Result<void, unknown>> {
        return VfsMove.move(vfs, oldPath, newPath);
    }

    export async function deleteEntry(vfs: VfsService, path: string, options: {recursive?: boolean} = {}): Promise<Result<void, unknown>> {
        // 错误通道迁移四期：vfs.delete 失败沿 Result 接力，不再静默吞掉
        // （core 的 deleteVfsEntry 是 void 包装不检查返回值，这里必须自判）。
        const deleted = await vfs.delete(path, options);
        if (!deleted.ok) return Result.err(deleted.error);
        return Result.ok(undefined);
    }

    /** 外部漂移检测基线：userVfsTurn 保存链读锚点用。 */
    export function readSaveBaseline(vfs: VfsService, path: string): Promise<Result<string | null, unknown>> {
        return UserVfsSaveBaseline.read(vfs, path);
    }

    export function buildListRows(workplace: WorkplaceService): Promise<Result<WorkplaceListRow[], AppError>> {
        return workplace.buildListRows();
    }

    export function getDirRule(workplace: WorkplaceService, path: string): Promise<Result<WorkplaceDirRule | undefined, AppError>> {
        return workplace.getDirRule(path);
    }

    export function setDirRule(workplace: WorkplaceService, input: SetDirRuleInput): Promise<Result<void, AppError>> {
        return workplace.setDirRule(input);
    }

    export function setFileRule(workplace: WorkplaceService, input: {logicalPath: string; inclusionMode: InclusionMode}): Promise<Result<void, AppError>> {
        return workplace.setFileRule(input);
    }

    export function deleteRulesUnderLogicalPrefix(workplace: WorkplaceService, path: string): Promise<Result<void, AppError>> {
        return workplace.deleteRulesUnderLogicalPrefix(path);
    }

    export function renameRulesUnderLogicalPrefix(workplace: WorkplaceService, oldDir: string, newDir: string): Promise<Result<void, AppError>> {
        return workplace.renameRulesUnderLogicalPrefix(oldDir, newDir);
    }

    /** Scope root path for navigation (unified logical `/` for all domains). */
    export function scopeRootPath(scope: VfsScope): string {
        return WorkplaceScope.rootLogicalPath(scope);
    }

    /** 规则保存后：RuleSnapshot.refresh（evaluate→写 canon→clear file_cache）。 */
    export function refreshRuleSnapshot(p: RefreshRuleSnapshotParams): Promise<Result<void, AppError>> {
        return RuleSnapshot.refresh(p.sessionId, {
            sessionKkv: p.sessionKkv,
            workplace: p.workplace,
        });
    }

    /** 会话工作区整树拉取项目工作区（模板母本）；project 域 pull 已拆除。 */
    export function pullSessionTemplate(sessions: SessionService, sessionId: string): Promise<Result<void, AppError>> {
        return sessions.pullSessionTemplate(sessionId);
    }

    /** 会话工作区整树推回项目工作区（覆盖模板母本）。 */
    export function pushSessionTemplate(sessions: SessionService, sessionId: string): Promise<Result<void, AppError>> {
        return sessions.pushSessionTemplate(sessionId);
    }

    /** 智能排序目录才拉预编译规则（懒加载；其它排序方式零额外查表）。 */
    export function listCompiledRules(smartSortRule: SmartSortRuleService): Promise<Result<readonly CompiledSmartSortRule[], AppError>> {
        return smartSortRule.listCompiledRules();
    }
}
