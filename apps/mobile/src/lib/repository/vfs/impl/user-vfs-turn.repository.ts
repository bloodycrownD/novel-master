/**
 * userVfsTurnRepo 仓储实现：core userVfsTurn 会话操作与 vfsParts 保存基线的
 * 手机端包装层（spec §3.2 #13）。core 实例经取值属性现取（核心行 userVfsTurn /
 * vfs / vfsParts），方法体现取，不持 runtime。
 */
import {CoreServices, type CoreRows} from '@novel-master/core/registry';
import type {UserVfsTurnExecuteResult, UserVfsTurnService as CoreUserVfsTurnService} from '@novel-master/core/service/chat';
import type {UserVfsSaveOpParams} from '../port/user-vfs-turn.port';
import {type AppError, Result} from '@novel-master/core/common';
import type {UserVfsTurnRepo} from '../port/user-vfs-turn.port';

/** userVfsTurnRepo 行的仓储类：依赖经取值属性现取（核心行与条目），仓储不自己取 runtime。 */
export class UserVfsTurnRepository implements UserVfsTurnRepo {
    /** core userVfsTurn 会话操作端口实例（核心行 userVfsTurn；isUnifiedToolTurnEnabled 已随 §一表 31 进核心服务面，直接用 core 端口类型）。 */
    private get userVfsTurn(): CoreUserVfsTurnService {
        return CoreServices.get('userVfsTurn');
    }

    /** 单树 VFS 造实例函数（核心行 vfs，缓存的是「按需现造」函数）：readUserVfsSaveBaseline 的基线读取每次现建实例（镜像 runtime.vfs()）。 */
    private get vfs(): CoreRows['vfs'] {
        return CoreServices.get('vfs');
    }

    /** VFS 带依赖零件（核心常驻行 vfsParts）：保存基线读取。 */
    private get vfsParts(): CoreRows['vfsParts'] {
        return CoreServices.get('vfsParts');
    }

    async createFile(sessionId: string, path: string, content = ''): Promise<UserVfsTurnExecuteResult> {
        return this.userVfsTurn.createFile(sessionId, path, content);
    }

    async mkdir(sessionId: string, path: string): Promise<UserVfsTurnExecuteResult> {
        return this.userVfsTurn.mkdir(sessionId, path);
    }

    async rename(sessionId: string, from: string, to: string): Promise<UserVfsTurnExecuteResult> {
        return this.userVfsTurn.rename(sessionId, from, to);
    }

    async save(sessionId: string, p: UserVfsSaveOpParams): Promise<UserVfsTurnExecuteResult | null> {
        return this.userVfsTurn.save(sessionId, p);
    }

    async delete(sessionId: string, path: string, recursive?: boolean): Promise<UserVfsTurnExecuteResult> {
        return this.userVfsTurn.delete(sessionId, path, recursive);
    }

    /** R4 会话通道删除补偿编排（删后补 deleteRules）透传，错误通道如实接力。 */
    async deleteEntryWithRulesCleanup(params: {sessionId: string; path: string; recursive?: boolean}): Promise<Result<void, unknown>> {
        return this.userVfsTurn.deleteEntryWithRulesCleanup(params);
    }

    /** 会话缓存清场（R4/§3.2）透传；composer 状态条刷新等端上投影由调用方自理。 */
    async resetSessionCache(params: {sessionId: string}): Promise<Result<void, AppError>> {
        return this.userVfsTurn.resetSessionCache(params);
    }

    /** 会话写入通道开关读口（方案 #16）：core 服务面成员，逐字透传。 */
    isUnifiedToolTurnEnabled(): boolean {
        return this.userVfsTurn.isUnifiedToolTurnEnabled();
    }

    /** vfsParts 残余经仓储：基线读取的单树 VFS 由取值属性现建（镜像 runtime.vfs()）。 */
    async readUserVfsSaveBaseline(path: string): Promise<Result<string | null, AppError>> {
        return this.vfsParts.readUserVfsSaveBaseline(this.vfs(), path);
    }
}
