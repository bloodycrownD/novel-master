/**
 * VFS / workplace 的 core 访问收口：带加工的四个口（deleteEntry 透传 recursive
 * 与 cleanupRules、createFile / createDirectory 收 throw 进 Result、refreshRuleSnapshot
 * 参数聚合）+ R4 规则族与下一态查询的 core workplaceOps 行包装（spec §3.2
 * vfsRepository 行 / R4）。core 服务对象经取值属性现取（核心行 vfs / conn / workplace /
 * workplaceOps），方法体现取，不持 runtime。
 */
import {CoreServices, type CoreRows} from '@novel-master/core/registry';
import {Result, type AppError} from '@novel-master/core/common';
import type {InclusionMode, SetDirRuleInput} from '@novel-master/core/model/workplace';
import type {MigrateRulesForRenameParams, MoveEntriesBatchParams, MoveEntriesBatchReport, VfsPort, WorkplaceRuleOpsSlice} from '../port/vfs.port';

/** vfsRepository 行的仓储类：依赖经取值属性现取（核心行与条目），仓储不自己取 runtime。 */
export class VfsRepository implements VfsPort {
    /** 单树 VFS 造实例函数（核心行 vfs，缓存的是「按需现造」函数）：deleteEntry / createFile / createDirectory 与 R4 编排每次调用现建实例（镜像 runtime.vfs()）。 */
    private get RevisionAwareVfsManagerCoreService(): CoreRows['vfs'] {
        return CoreServices.get('vfs');
    }

    /** 工作区服务（核心行 workplace，无参真行）：rootPath 是每个用到它的方法的首个参数，refreshRuleSnapshot 与 R4 规则族按调用上传根路径（镜像 runtime.workplace）。 */
    private get WorkplaceCoreService(): CoreRows['workplaceService'] {
        return CoreServices.get('workplaceService');
    }

    /** workplace 规则操作零件（核心常驻行 workplaceOps）：R4 规则族与下一态查询。 */
    private get WorkplaceOpsCoreService(): CoreRows['workplaceOpsService'] {
        return CoreServices.get('workplaceOpsService');
    }

    /** VFS 带依赖零件（核心常驻行 vfsParts）：entry 文件/目录新建。 */
    private get VfsPartsCoreService(): CoreRows['vfsService'] {
        return CoreServices.get('vfsService');
    }

    /**
     * VFS 删除；options.cleanupRules 传入时 workplace 规则清理与删除落在 core 同一
     * 事务（一起成功或一起失败，规则行与 VFS 行同一绝对路径坐标系，清理前缀即被删路径）。
     */
    // nm-style: keep-public — 仓储契约（port）成员，消费方经接口调用，单点调用是分层的代价
    async deleteEntry(path: string, options: {recursive?: boolean; cleanupRules?: boolean} = {}): Promise<Result<void, unknown>> {
        // 错误通道迁移四期：vfs.delete 失败沿 Result 接力，不再静默吞掉
        // （core 的 deleteVfsEntry 是 void 包装不检查返回值，这里必须自判）。
        const deleted = await this.RevisionAwareVfsManagerCoreService().delete(path, options);
        if (!deleted.ok) return Result.err(deleted.error);
        return Result.ok(undefined);
    }

    /** 新建文件：core 的 vfsParts.createEntryFile 失败靠 throw，这里 catch 收进 Result.err 成为真正的边界。 */
    // nm-style: keep-public — 仓储契约（port）成员，消费方经接口调用，单点调用是分层的代价
    async createFile(path: string, content = ''): Promise<Result<void, unknown>> {
        try {
            await this.VfsPartsCoreService.createEntryFile(path, content);
            return Result.ok(undefined);
        } catch (error) {
            return Result.err(error);
        }
    }

    /** 新建目录：同 createEntryFile，vfsParts 的 throw 在此收进 Result。 */
    // nm-style: keep-public — 仓储契约（port）成员，消费方经接口调用，单点调用是分层的代价
    async createDirectory(path: string): Promise<Result<void, unknown>> {
        try {
            await this.VfsPartsCoreService.createEntryDirectory(path);
            return Result.ok(undefined);
        } catch (error) {
            return Result.err(error);
        }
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
