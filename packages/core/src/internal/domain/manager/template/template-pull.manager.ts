/**
 * Template pull orchestration (VFS replace + worktree replace).
 *
 * global → project 的模板拉取链已拆除；本服务仅保留
 * project → session 的初始化链（{@link initializeSessionWorkspace}）。
 *
 * @module domain/manager/template/template-pull
 */

import { SessionRepository } from "@/internal/domain/repository/session/impl/session.repository.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { SessionPromptCaches } from "@/internal/domain/manager/vfs/clear-session-prompt-caches.manager.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";

/**
 * Default template pull: replace session subtree from project template.
 */
export class TemplatePullManager extends BaseManager {
    protected readonly row = "templatePullManager";

    /** 依赖构造参数改取值属性（对象装配拍板②）：取仓储经内部行 repos（红线「管理器不碰连接」）；工作区事务由 sessionWorkspaceInit / sessionWorkspacePush 自持。 */
    private get repos() { return this.container.get("repositoryManager"); }

    /** nm-style: keep-public — TemplatePullService 端口方法；chat session.service 单点消费。 */
    async pullSessionTemplate(sessionId: string): Promise<Result<void, AppError>> {
        const sessions = this.repos.get(SessionRepository);
        const foundSession = await sessions.findById(sessionId);
        if (!foundSession.ok) {
            return Result.err(foundSession.error);
        }
        const session = foundSession.value;
        if (session == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${sessionId}`, kind: "session", id: sessionId }));
        }
        const initialized = await this.container.get("sessionWorkspaceInit").initialize(session.projectId, sessionId, { clearCheckpoints: true });
        if (!initialized.ok) {
            return Result.err(initialized.error);
        }
        // 模板拉取是 session scope 的整树覆盖（文件正文/路径树/规则快照全变），
        // 与角色卡 / ZIP 导入同族，必须对齐 prompt 缓存：rule_snapshot + file_cache
        // 两域清空 + 失效 prompt token cache + toolUseCount 哨兵。
        // 不清的话 file_cache 读口命中即无条件返回、不校验 mtime，agent 的
        // <workplace> 前缀会继续注入已被替换掉的旧正文。
        // pushSessionTemplate 不加：push 是会话 → 项目方向，会话侧文件树不变，
        // 自己的 file_cache 依然有效，清了只会让下一 step 无谓重算。
        await SessionPromptCaches.clear(sessionId);
        return Result.ok(undefined);
    }

    /** nm-style: keep-public — TemplatePullService 端口方法；chat session.service 单点消费。 */
    async pushSessionTemplate(sessionId: string): Promise<Result<void, AppError>> {
        // 推送与拉取同一套校验/事务/GC 骨架，只是方向对调（session → project）。
        const sessions = this.repos.get(SessionRepository);
        const foundSession = await sessions.findById(sessionId);
        if (!foundSession.ok) {
            return Result.err(foundSession.error);
        }
        const session = foundSession.value;
        if (session == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${sessionId}`, kind: "session", id: sessionId }));
        }
        const pushed = await this.container.get("sessionWorkspacePush").push(session.projectId, sessionId);
        if (!pushed.ok) {
            return Result.err(pushed.error);
        }
        return Result.ok(undefined);
    }
}
