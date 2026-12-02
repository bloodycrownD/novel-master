/**
 * VFS / workplace 的 core 访问收口，只留带加工的四个口：deleteEntry（透传
 * recursive 与 ruleScope）、createFile / createDirectory（core 的 VfsEntryOps
 * 失败靠 throw，这里是把它们收进 Result 的错误边界）、refreshRuleSnapshot（参数
 * 聚合）。1:1 的纯转发已删，调用方直接用 core 服务对象。每个函数只收它封装的
 * 那几个 core 服务对象，不持 runtime。
 */
import {VfsEntryOps, type VfsScope, type VfsService} from '@novel-master/core/vfs';
import {RuleSnapshot, type WorkplaceService} from '@novel-master/core/workplace';
import {Result, type AppError} from '@novel-master/core/errors';
import type {SessionKkvService} from '@novel-master/core/session-kkv';
import type {VfsPort} from '../port/vfs.port';

/** 规则快照刷新的参数：会话 KKV 与 scope 对应的 workplace。 */
type RefreshRuleSnapshotParams = {
    readonly sessionId: string;
    readonly sessionKkv: SessionKkvService;
    readonly workplace: WorkplaceService;
};

export const VfsRepository: VfsPort = {
    /**
   * VFS 删除；options.ruleScope 传入时 workplace 规则清理与删除落在 core 同一
   * 事务（一起成功或一起失败，session 域规则 key 按 ruleScope 取）。
   */
    // nm-style: keep-public — 仓储契约（port）成员，消费方经接口调用，单点调用是分层的代价
    async deleteEntry(vfs: VfsService, path: string, options: {recursive?: boolean; ruleScope?: VfsScope} = {}): Promise<Result<void, unknown>> {
        // 错误通道迁移四期：vfs.delete 失败沿 Result 接力，不再静默吞掉
        // （core 的 deleteVfsEntry 是 void 包装不检查返回值，这里必须自判）。
        const deleted = await vfs.delete(path, options);
        if (!deleted.ok) return Result.err(deleted.error);
        return Result.ok(undefined);
    },

    /** 新建文件：core 的 VfsEntryOps 失败靠 throw，这里 catch 收进 Result.err 成为真正的边界。 */
    // nm-style: keep-public — 仓储契约（port）成员，消费方经接口调用，单点调用是分层的代价
    async createFile(vfs: VfsService, path: string, content = ''): Promise<Result<void, unknown>> {
        try {
            await VfsEntryOps.createFile(vfs, path, content);
            return Result.ok(undefined);
        } catch (error) {
            return Result.err(error);
        }
    },

    /** 新建目录：同 createFile，VfsEntryOps 的 throw 在此收进 Result。 */
    // nm-style: keep-public — 仓储契约（port）成员，消费方经接口调用，单点调用是分层的代价
    async createDirectory(vfs: VfsService, path: string): Promise<Result<void, unknown>> {
        try {
            await VfsEntryOps.createDirectory(vfs, path);
            return Result.ok(undefined);
        } catch (error) {
            return Result.err(error);
        }
    },

    /** 规则保存后：RuleSnapshot.refresh（evaluate→写 canon→clear file_cache）。 */
    // nm-style: keep-public — 仓储契约（port）成员，消费方经接口调用，单点调用是分层的代价
    refreshRuleSnapshot(p: RefreshRuleSnapshotParams): Promise<Result<void, AppError>> {
        return RuleSnapshot.refresh(p.sessionId, {
            sessionKkv: p.sessionKkv,
            workplace: p.workplace,
        });
    }
}
