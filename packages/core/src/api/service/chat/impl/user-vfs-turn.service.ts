/**
 * 用户 VFS：execute 即时执行合成 tool（磁盘写链路 + 失败回滚 restore）。
 * 服务规则整改 §5.3：编排体（executeOp + 会话操作 + resetSessionCache）迁
 * `internal/domain/manager/chat/user-vfs-turn.manager`，
 * 本服务逐方法一行转调。
 *
 * @module service/chat/impl/user-vfs-turn.service
 */

import { CoreContainer } from "@/api/registry/core-container.js";
import type { UserVfsTurnExecuteResult, UserVfsTurnOp } from "../port/user-vfs-turn.port.js";
import type { UserVfsSaveParams } from "@/api/model/vfs/vfs-save.js";
import type { Result } from "@/api/common/errors/result.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { UserVfsTurnService } from "../port/user-vfs-turn.port.js";

/**
 * 编排 execute（写盘 + 失败回滚 restore）——门面，编排权威在 UserVfsTurnManager。
 */
export class DefaultUserVfsTurnService implements UserVfsTurnService {
    private get manager() { return CoreContainer.get("userVfsTurnManager"); }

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

    async moveBatch(sessionId: string, paths: readonly string[], targetDir: string): Promise<UserVfsTurnExecuteResult> {
        return this.manager.moveBatch(sessionId, paths, targetDir);
    }

    async save(sessionId: string, p: UserVfsSaveParams): Promise<UserVfsTurnExecuteResult | null> {
        return this.manager.save(sessionId, p);
    }

    async delete(sessionId: string, path: string, recursive = true): Promise<UserVfsTurnExecuteResult> {
        return this.manager.delete(sessionId, path, recursive);
    }

    /** 会话 file_cache 清场。 */
    async resetSessionCache(params: { sessionId: string }): Promise<Result<void, AppError>> {
        return this.manager.resetSessionCache(params);
    }

    /** 会话提示词缓存清场（文件缓存 + 接口提示词占用 + 工具调用次数）。 */
    async clearPromptCaches(sessionId: string): Promise<Result<void, AppError>> {
        return this.manager.clearPromptCaches(sessionId);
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
