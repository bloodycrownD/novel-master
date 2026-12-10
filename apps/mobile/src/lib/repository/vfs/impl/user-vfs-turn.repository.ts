/**
 * userVfsTurnRepo 仓储实现：core userVfsTurn 会话操作与 VfsParts 保存基线的
 * 手机端包装层（spec §3.2 #13）。core 实例经 deps 懒解析（登记行 userVfsTurnRepo
 * 注入），方法体 deps.X 现取，不持 runtime。
 */
import {VfsParts} from '@novel-master/core/service/vfs';
import type {UserVfsTurnExecuteResult} from '@novel-master/core/service/chat';
import type {UserVfsSaveOpParams} from '../port/user-vfs-turn.port';
import {type AppError, Result} from '@novel-master/core/common';
import type {UserVfsTurnRepo, UserVfsTurnRepositoryDeps} from '../port/user-vfs-turn.port';

// nm-style: keep-bare: 工厂+类型族(skill 5.3 例外)
/** userVfsTurnRepo 行的工厂：deps 由登记行注入（懒解析），仓储不自己取 runtime。 */
export function createUserVfsTurnRepository(deps: UserVfsTurnRepositoryDeps): UserVfsTurnRepo {
    return {
        async createFile(sessionId: string, path: string, content = ''): Promise<UserVfsTurnExecuteResult> {
            return deps.userVfsTurn.createFile(sessionId, path, content);
        },

        async mkdir(sessionId: string, path: string): Promise<UserVfsTurnExecuteResult> {
            return deps.userVfsTurn.mkdir(sessionId, path);
        },

        async rename(sessionId: string, from: string, to: string): Promise<UserVfsTurnExecuteResult> {
            return deps.userVfsTurn.rename(sessionId, from, to);
        },

        async save(sessionId: string, p: UserVfsSaveOpParams): Promise<UserVfsTurnExecuteResult | null> {
            return deps.userVfsTurn.save(sessionId, p);
        },

        async delete(sessionId: string, path: string, recursive?: boolean): Promise<UserVfsTurnExecuteResult> {
            return deps.userVfsTurn.delete(sessionId, path, recursive);
        },

        /** R4 会话通道删除补偿编排（删后补 deleteRules）透传，错误通道如实接力。 */
        async deleteEntryWithRulesCleanup(params: {sessionId: string; path: string; recursive?: boolean}): Promise<Result<void, unknown>> {
            return deps.userVfsTurn.deleteEntryWithRulesCleanup(params);
        },

        /** 会话缓存清场（R4/§3.2）透传；composer 状态条刷新等端上投影由调用方自理。 */
        async resetSessionCache(params: {sessionId: string}): Promise<Result<void, AppError>> {
            return deps.userVfsTurn.resetSessionCache(params);
        },

        /** 会话写入通道开关读口（方案 #16）：core 服务面成员，逐字透传。 */
        isUnifiedToolTurnEnabled(): boolean {
            return deps.userVfsTurn.isUnifiedToolTurnEnabled();
        },

        /** VfsParts 残余经仓储：基线读取的单树 VFS 由 deps 现建（镜像 runtime.vfs()）。 */
        async readUserVfsSaveBaseline(path: string): Promise<Result<string | null, AppError>> {
            return VfsParts.readUserVfsSaveBaseline(deps.vfs(), path);
        },
    };
}
