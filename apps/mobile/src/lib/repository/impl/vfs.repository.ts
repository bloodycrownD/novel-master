/**
 * VFS / workplace 的 core 访问收口，只留带加工的四个口：deleteEntry（透传
 * recursive 与 cleanupRules）、createFile / createDirectory（core 的 VfsParts
 * 失败靠 throw，这里是把它们收进 Result 的错误边界）、refreshRuleSnapshot（参数
 * 聚合）。1:1 的纯转发已删，调用方直接用 core 服务对象。每个函数只收它封装的
 * 那几个 core 服务对象，不持 runtime。
 */
import {VfsParts, type VfsService} from '@novel-master/core/service/vfs';
import {WorkplaceOpsService, type WorkplaceService} from '@novel-master/core/service/workplace';
import {Result, type AppError} from '@novel-master/core/common';
import type {SessionKkvService} from '@novel-master/core/service/session-kkv';
import type {VfsPort} from '../port/vfs.port';

/** 规则快照刷新的参数：会话 KKV 与 scope 对应的 workplace。 */
type RefreshRuleSnapshotParams = {
    readonly sessionId: string;
    readonly sessionKkv: SessionKkvService;
    readonly workplace: WorkplaceService;
};

export const VfsRepository: VfsPort = {
    /**
   * VFS 删除；options.cleanupRules 传入时 workplace 规则清理与删除落在 core 同一
   * 事务（一起成功或一起失败，规则行与 VFS 行同一绝对路径坐标系，清理前缀即被删路径）。
   */
    // nm-style: keep-public — 仓储契约（port）成员，消费方经接口调用，单点调用是分层的代价
    async deleteEntry(vfs: VfsService, path: string, options: {recursive?: boolean; cleanupRules?: boolean} = {}): Promise<Result<void, unknown>> {
        // 错误通道迁移四期：vfs.delete 失败沿 Result 接力，不再静默吞掉
        // （core 的 deleteVfsEntry 是 void 包装不检查返回值，这里必须自判）。
        const deleted = await vfs.delete(path, options);
        if (!deleted.ok) return Result.err(deleted.error);
        return Result.ok(undefined);
    },

    /** 新建文件：core 的 VfsParts.createEntryFile 失败靠 throw，这里 catch 收进 Result.err 成为真正的边界。 */
    // nm-style: keep-public — 仓储契约（port）成员，消费方经接口调用，单点调用是分层的代价
    async createFile(vfs: VfsService, path: string, content = ''): Promise<Result<void, unknown>> {
        try {
            await VfsParts.createEntryFile(vfs, path, content);
            return Result.ok(undefined);
        } catch (error) {
            return Result.err(error);
        }
    },

    /** 新建目录：同 createEntryFile，VfsParts 的 throw 在此收进 Result。 */
    // nm-style: keep-public — 仓储契约（port）成员，消费方经接口调用，单点调用是分层的代价
    async createDirectory(vfs: VfsService, path: string): Promise<Result<void, unknown>> {
        try {
            await VfsParts.createEntryDirectory(vfs, path);
            return Result.ok(undefined);
        } catch (error) {
            return Result.err(error);
        }
    },

    /** 规则保存后：refreshRuleSnapshot（RuleSnapshot.refresh 转调；evaluate→写 canon→clear file_cache）。 */
    // nm-style: keep-public — 仓储契约（port）成员，消费方经接口调用，单点调用是分层的代价
    refreshRuleSnapshot(p: RefreshRuleSnapshotParams): Promise<Result<void, AppError>> {
        return WorkplaceOpsService.refreshRuleSnapshot(p.sessionId, {
            sessionKkv: p.sessionKkv,
            workplace: p.workplace,
        });
    }
}
