/**
 * VFS / workplace 的 core 访问收口：带加工的四个口（deleteEntry 透传 recursive
 * 与 cleanupRules、createFile / createDirectory 收 throw 进 Result、refreshRuleSnapshot
 * 参数聚合）+ R4 规则族与下一态查询的 core WorkplaceOpsService 包装（spec §3.2
 * vfsRepo 行 / R4）。core 服务对象经 deps 懒解析（登记行 vfsRepo 注入），方法体
 * deps.X 现取，不持 runtime。
 */
import {VfsParts} from '@novel-master/core/service/vfs';
import {WorkplaceOpsService} from '@novel-master/core/service/workplace';
import {Result, type AppError} from '@novel-master/core/common';
import type {InclusionMode, SetDirRuleInput} from '@novel-master/core/model/workplace';
import type {MigrateRulesForRenameParams, MoveEntriesBatchParams, MoveEntriesBatchReport, VfsPort, VfsRepositoryDeps, WorkplaceRuleOpsSlice} from '../port/vfs.port';

// nm-style: keep-bare: 工厂+类型族(skill 5.3 例外)
/** vfsRepo 行的工厂：deps 由登记行注入（懒解析），仓储不自己取 runtime。 */
export function createVfsRepository(deps: VfsRepositoryDeps): VfsPort {
    return {
        /**
     * VFS 删除；options.cleanupRules 传入时 workplace 规则清理与删除落在 core 同一
     * 事务（一起成功或一起失败，规则行与 VFS 行同一绝对路径坐标系，清理前缀即被删路径）。
     */
        // nm-style: keep-public — 仓储契约（port）成员，消费方经接口调用，单点调用是分层的代价
        async deleteEntry(path: string, options: {recursive?: boolean; cleanupRules?: boolean} = {}): Promise<Result<void, unknown>> {
            // 错误通道迁移四期：vfs.delete 失败沿 Result 接力，不再静默吞掉
            // （core 的 deleteVfsEntry 是 void 包装不检查返回值，这里必须自判）。
            const deleted = await deps.vfs().delete(path, options);
            if (!deleted.ok) return Result.err(deleted.error);
            return Result.ok(undefined);
        },

        /** 新建文件：core 的 VfsParts.createEntryFile 失败靠 throw，这里 catch 收进 Result.err 成为真正的边界。 */
        // nm-style: keep-public — 仓储契约（port）成员，消费方经接口调用，单点调用是分层的代价
        async createFile(path: string, content = ''): Promise<Result<void, unknown>> {
            try {
                await VfsParts.createEntryFile(deps.vfs(), path, content);
                return Result.ok(undefined);
            } catch (error) {
                return Result.err(error);
            }
        },

        /** 新建目录：同 createEntryFile，VfsParts 的 throw 在此收进 Result。 */
        // nm-style: keep-public — 仓储契约（port）成员，消费方经接口调用，单点调用是分层的代价
        async createDirectory(path: string): Promise<Result<void, unknown>> {
            try {
                await VfsParts.createEntryDirectory(deps.vfs(), path);
                return Result.ok(undefined);
            } catch (error) {
                return Result.err(error);
            }
        },

        /** 规则保存后：refreshRuleSnapshot（RuleSnapshot.refresh 转调；evaluate→写 canon→clear file_cache）。conn 与 workplace(rootPath) 经 deps 现取（R4 定案：端上不再持 sessionKkv）。 */
        // nm-style: keep-public — 仓储契约（port）成员，消费方经接口调用，单点调用是分层的代价
        refreshRuleSnapshot(p: {readonly sessionId: string; readonly rootPath: string}): Promise<Result<void, AppError>> {
            return WorkplaceOpsService.refreshRuleSnapshot(p.sessionId, {
                conn: deps.conn,
                workplace: deps.workplace(p.rootPath),
            });
        },

        nextInclusionMode(current: InclusionMode): InclusionMode {
            return WorkplaceOpsService.nextInclusionMode(current);
        },

        cycleFileInclusion(p: {readonly workplace: WorkplaceRuleOpsSlice; readonly path: string; readonly currentMode: InclusionMode}): Promise<Result<InclusionMode, AppError>> {
            return WorkplaceOpsService.cycleFileInclusion(p);
        },

        toggleDirRuleEnabled(p: {readonly workplace: WorkplaceRuleOpsSlice; readonly dirPath: string; readonly currentlyEnabled: boolean}): Promise<Result<boolean, AppError>> {
            return WorkplaceOpsService.toggleDirRuleEnabled(p);
        },

        migrateRulesForRename(p: MigrateRulesForRenameParams): Promise<Result<void, AppError>> {
            return WorkplaceOpsService.migrateRulesForRename({...p, vfs: deps.vfs()});
        },

        setDefaultDirRule(p: {readonly workplace: WorkplaceRuleOpsSlice; readonly dirRule: SetDirRuleInput}): Promise<Result<void, AppError>> {
            return WorkplaceOpsService.setDefaultDirRule(p);
        },

        moveEntriesBatch(p: MoveEntriesBatchParams): Promise<MoveEntriesBatchReport> {
            return WorkplaceOpsService.moveEntriesBatch({...p, vfs: deps.vfs()});
        },
    };
}
