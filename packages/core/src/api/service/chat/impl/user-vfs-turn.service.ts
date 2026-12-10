/**
 * 用户 VFS：execute 即时执行合成 tool（磁盘写链路 + 失败回滚 restore）。
 * 服务规则整改 §5.3：编排体（executeOp + 五个会话操作 + R4 会话通道补偿 +
 * resetSessionCache）迁 `internal/domain/manager/chat/user-vfs-turn.manager`，
 * 本服务逐方法一行转调。
 *
 * @module service/chat/impl/user-vfs-turn.service
 */

import { UserVfsTurnManager } from "@/internal/domain/manager/chat/user-vfs-turn.manager.js";
import type { UserVfsTurnManagerDeps } from "@/internal/domain/manager/chat/user-vfs-turn.manager.js";
import type { UserVfsTurnExecuteResult, UserVfsTurnOp } from "../port/user-vfs-turn.port.js";
import type { UserVfsSaveOpParams } from "@/internal/domain/manager/chat/build-user-vfs-turn-op.manager.js";
import type { Result } from "@/api/common/errors/either.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { UserVfsTurnService } from "../port/user-vfs-turn.port.js";

/**
 * 编排 execute（写盘 + 失败回滚 restore）——门面，编排权威在 UserVfsTurnManager。
 */
export class DefaultUserVfsTurnService implements UserVfsTurnService {
    private readonly manager: UserVfsTurnManager;

    constructor(deps: UserVfsTurnManagerDeps) {
        this.manager = new UserVfsTurnManager(deps);
    }

    async executeOp(sessionId: string, op: UserVfsTurnOp): Promise<UserVfsTurnExecuteResult> {
        return this.manager.executeOp(sessionId, op);
    }

    async createFile(sessionId: string, path: string, content = ""): Promise<UserVfsTurnExecuteResult> {
        return this.manager.createFile(sessionId, path, content);
    }

    async mkdir(sessionId: string, path: string): Promise<UserVfsTurnExecuteResult> {
        return this.manager.mkdir(sessionId, path);
    }

    async rename(sessionId: string, from: string, to: string): Promise<UserVfsTurnExecuteResult> {
        return this.manager.rename(sessionId, from, to);
    }

    async save(sessionId: string, p: UserVfsSaveOpParams): Promise<UserVfsTurnExecuteResult | null> {
        return this.manager.save(sessionId, p);
    }

    async delete(sessionId: string, path: string, recursive = true): Promise<UserVfsTurnExecuteResult> {
        return this.manager.delete(sessionId, path, recursive);
    }

    /** R4 会话通道删除补偿编排：删后补 deleteRules，失败沿 Result 回传。 */
    async deleteEntryWithRulesCleanup(params: { sessionId: string; path: string; recursive?: boolean }): Promise<Result<void, unknown>> {
        return this.manager.deleteEntryWithRulesCleanup(params);
    }

    /** R4/§3.2 会话缓存清场：清会话规则快照 / 文件缓存域。 */
    async resetSessionCache(params: { sessionId: string }): Promise<Result<void, AppError>> {
        return this.manager.resetSessionCache(params);
    }

    /** §一表 31：装配期读偏好写旗标快照（旗标单例只经本服务触达）。 */
    async refreshUnifiedToolTurnFlag(): Promise<Result<void, AppError>> {
        return this.manager.refreshUnifiedToolTurnFlag();
    }

    /** §一表 31：统一 tool turn 旗标读口。 */
    isUnifiedToolTurnEnabled(): boolean {
        return this.manager.isUnifiedToolTurnEnabled();
    }
}
