/**
 * userVfsTurnRepository 仓储实现：core userVfsTurn 会话操作与 vfs 保存基线的
 * 手机端包装层（spec §3.2 #13）。core 实例经取值属性现取（核心行 userVfsTurn /
 * vfs / vfs），方法体现取，不持 runtime。
 */
import {CoreServices, type CoreRows} from '@novel-master/core/registry';
import type {UserVfsTurnExecuteResult, UserVfsTurnService as CoreUserVfsTurnService} from '@novel-master/core/service/chat';
import type {UserVfsSaveOpParams} from '../port/user-vfs-turn.port';
import {type AppError, Result} from '@novel-master/core/common';
import type {UserVfsTurnRepositoryPort} from '../port/user-vfs-turn.port';

/** userVfsTurnRepository 行的仓储类：依赖经取值属性现取（核心行与条目），仓储不自己取 runtime。 */
export class UserVfsTurnRepository implements UserVfsTurnRepository {
    /** core userVfsTurn 会话操作端口实例（核心行 userVfsTurn；isUnifiedToolTurnEnabled 已随 §一表 31 进核心服务面，直接用 core 端口类型）。 */
    private get UserVfsTurnCoreService(): CoreUserVfsTurnService {
        return CoreServices.get('userVfsTurnService');
    }

    async createFile(sessionId: string, path: string, content = ''): Promise<UserVfsTurnExecuteResult> {
        return this.UserVfsTurnCoreService.createFile(sessionId, path, content);
    }

    async mkdir(sessionId: string, path: string): Promise<UserVfsTurnExecuteResult> {
        return this.UserVfsTurnCoreService.mkdir(sessionId, path);
    }

    async rename(sessionId: string, from: string, to: string): Promise<UserVfsTurnExecuteResult> {
        return this.UserVfsTurnCoreService.rename(sessionId, from, to);
    }

    /** 会话通道批量移动（core 合一 moveBatch）透传：一轮操作、一个事务，目标已有同名或源缺失的跳过。 */
    async moveBatch(sessionId: string, paths: readonly string[], targetDir: string): Promise<UserVfsTurnExecuteResult> {
        return this.UserVfsTurnCoreService.moveBatch(sessionId, paths, targetDir);
    }

    async save(sessionId: string, p: UserVfsSaveOpParams): Promise<UserVfsTurnExecuteResult | null> {
        return this.UserVfsTurnCoreService.save(sessionId, p);
    }

    async delete(sessionId: string, path: string, recursive?: boolean): Promise<UserVfsTurnExecuteResult> {
        return this.UserVfsTurnCoreService.delete(sessionId, path, recursive);
    }

    /** 会话缓存清场（R4/§3.2）透传；composer 状态条刷新等端上投影由调用方自理。 */
    async resetSessionCache(params: {sessionId: string}): Promise<Result<void, AppError>> {
        return this.UserVfsTurnCoreService.resetSessionCache(params);
    }

    /** 会话写入通道开关读口（方案 #16）：core 服务面成员，逐字透传。 */
    isUnifiedToolTurnEnabled(): boolean {
        return this.UserVfsTurnCoreService.isUnifiedToolTurnEnabled();
    }
}
