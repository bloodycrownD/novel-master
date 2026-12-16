/**
 * VFS 规则操作在手机端的仓储：R4 规则族与下一态查询的 core workplaceOpsService 行包装，加 refreshRuleSnapshot 的参数聚合。
 * core 服务对象经取值属性现取，不持 runtime。文件树的读写不经过仓储，走 `api/vfs/vfs.service.ts`。
 */
import {CoreServices, type CoreRows} from '@novel-master/core/registry';
import type {Result, AppError} from '@novel-master/core/common';
import type {InclusionMode, SetDirRuleInput} from '@novel-master/core/model/workplace';
import type {MigrateRulesForRenameParams, MoveEntriesBatchParams, MoveEntriesBatchReport, VfsPort, WorkplaceRuleOpsSlice} from '../port/vfs.port';

/** vfsRepository 行的仓储类：依赖经取值属性现取，仓储不自己取 runtime。 */
export class VfsRepository implements VfsPort {
    /** 工作区服务（核心行 workplaceService）：rootPath 是每个用到它的方法的首个参数，refreshRuleSnapshot 与 R4 规则族按调用上传根路径（镜像 runtime.workplace）。 */
    private get WorkplaceCoreService(): CoreRows['workplaceService'] {
        return CoreServices.get('workplaceService');
    }

    /** workplace 规则操作（核心常驻行 workplaceOpsService）：R4 规则族与下一态查询。 */
    private get WorkplaceOpsCoreService(): CoreRows['workplaceOpsService'] {
        return CoreServices.get('workplaceOpsService');
    }

    /** 规则保存后：refreshRuleSnapshot（RuleSnapshot.refresh 转调；evaluate→写 canon→clear file_cache）。workplace 经取值属性现取（deps 不再收 conn——会话 KKV 住核心登记表内部行，对象装配拍板②），根路径随 deps 上传。 */
    // nm-style: keep-public — 仓储契约（port）成员，消费方经接口调用，单点调用是分层的代价
    refreshRuleSnapshot(p: {readonly sessionId: string; readonly rootPath: string}): Promise<Result<void, AppError>> {
        return this.WorkplaceOpsCoreService.refreshRuleSnapshot(p.sessionId, {
            workplace: this.WorkplaceCoreService,
            workplaceRootPath: p.rootPath,
        });
    }

    nextInclusionMode(current: InclusionMode): InclusionMode {
        return this.WorkplaceOpsCoreService.nextInclusionMode(current);
    }

    cycleFileInclusion(p: {readonly workplace: WorkplaceRuleOpsSlice; readonly path: string; readonly currentMode: InclusionMode}): Promise<Result<InclusionMode, AppError>> {
        return this.WorkplaceOpsCoreService.cycleFileInclusion(p);
    }

    toggleDirRuleEnabled(p: {readonly workplace: WorkplaceRuleOpsSlice; readonly rootPath: string; readonly dirPath: string; readonly currentlyEnabled: boolean}): Promise<Result<boolean, AppError>> {
        return this.WorkplaceOpsCoreService.toggleDirRuleEnabled(p);
    }

    migrateRulesForRename(p: MigrateRulesForRenameParams): Promise<Result<void, AppError>> {
        return this.WorkplaceOpsCoreService.migrateRulesForRename(p);
    }

    setDefaultDirRule(p: {readonly workplace: WorkplaceRuleOpsSlice; readonly rootPath: string; readonly dirRule: SetDirRuleInput}): Promise<Result<void, AppError>> {
        return this.WorkplaceOpsCoreService.setDefaultDirRule(p);
    }

    moveEntriesBatch(p: MoveEntriesBatchParams): Promise<MoveEntriesBatchReport> {
        return this.WorkplaceOpsCoreService.moveEntriesBatch(p);
    }
}
