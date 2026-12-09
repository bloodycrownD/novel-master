/**
 * 用户 VFS：execute 即时执行合成 tool（磁盘写链路 + 失败回滚 restore；不再写 pending kkv）。
 *
 * @module service/chat/impl/user-vfs-turn.service
 */

import type { MessageRepository } from "@/internal/domain/repo/chat/port/message.port.js";
import type { SessionRepository } from "@/internal/domain/repo/chat/port/session.port.js";
import { Maintenance } from "@/internal/infra/task-scheduler/maintenance-registry.js";
import type { MessageCheckpointRepository } from "@/internal/domain/repo/message-checkpoint/port/message-checkpoint.port.js";
import type { VfsEntryRepository } from "@/internal/domain/repo/vfs/port/vfs-entry.port.js";
import type { VfsRevisionRepository } from "@/internal/domain/repo/vfs/port/vfs-revision.port.js";
import type { BuiltinToolContext } from "@/internal/domain/manager/tool/builtin-tool-context.manager.js";
import type { ToolRunner } from "@/internal/domain/manager/tool/tool-runner.manager.js";
import { MutatingPaths } from "@/internal/domain/manager/tool/extract-mutating-paths.manager.js";
import { MutatingPathHeads, MutatingPathRestoreCompositeError } from "@/internal/domain/manager/vfs/restore-mutating-path-heads.manager.js";
import { AppError } from "@/api/common/errors/app-error.js";
import type { AbortScope } from "@/api/model/abort/abort-scope.js";
import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import type { SessionKkvService } from "@/internal/domain/repo/session-kkv/port/session-kkv.port.js";
import type { MessageService } from "../port/message.port.js";
import type { UserVfsTurnExecuteResult, UserVfsTurnOp, UserVfsTurnService } from "../port/user-vfs-turn.port.js";
import { UserVfsTurnOps } from "@/internal/domain/manager/chat/build-user-vfs-turn-op.manager.js";
import type { UserVfsSaveOpParams } from "@/internal/domain/manager/chat/build-user-vfs-turn-op.manager.js";

/**
 * checkpoint 服务窄切片（签名照抄 message-checkpoint 域 MessageCheckpointService 全部
 * 六成员）：为的是不跨域直引别域 port（架构守卫规则①），同 agent-turn.port.ts 的
 * AgentTurnCheckpointOps 先例。本字段是历史依赖（checkpoint 已改挂带 user_ops 的
 * user append），成员零消费、保留以便工厂签名稳定。
 */
type UserVfsTurnCheckpointOps = {
    capture(sessionId: string, projectId: string, messageId: string): Promise<void>;
    backfillMissingBaselines(sessionId: string, projectId: string, scope?: AbortScope): Promise<void>;
    isRevisionBackfillRequired(error: unknown): boolean;
    readRevisionBackfillMissingPaths(error: unknown): readonly string[];
    isVfsDegradable(error: unknown): boolean;
    release(sessionId: string, messageId: string): Promise<void>;
};

/** {@link DefaultUserVfsTurnService} 依赖。 */
export interface UserVfsTurnServiceDeps {
    readonly conn: TdbcConnection;
    readonly sessions: SessionRepository;
    /**
   * 历史：曾写 `user_vfs_pending`；现仅保留以便工厂签名稳定 / truncate 清旧域。
   * execute / flush **不再**读写 pending 队列。
   */
    readonly sessionKkv: SessionKkvService;
    readonly messages: MessageService;
    /**
   * 历史：净 diff preview 曾读消息列表；preview* 已 stub，保留以便工厂签名稳定。
   * @deprecated
   */
    readonly chatMessages: MessageRepository;
    readonly checkpoints: MessageCheckpointRepository;
    readonly entries: VfsEntryRepository;
    readonly revisions: VfsRevisionRepository;
    readonly toolRunner: ToolRunner<BuiltinToolContext>;
    readonly resolveToolCtx: (sessionId: string, projectId: string) => BuiltinToolContext;
    /**
   * 历史依赖：checkpoint 已改挂带 user_ops 的 user append；保留以便工厂签名稳定。
   */
    readonly messageCheckpoint: UserVfsTurnCheckpointOps;
}

/**
 * 编排 execute（写盘 + 失败回滚 restore）。
 */
export class DefaultUserVfsTurnService implements UserVfsTurnService {
    constructor(private readonly deps: UserVfsTurnServiceDeps) {}

    async executeOp(sessionId: string, op: UserVfsTurnOp): Promise<UserVfsTurnExecuteResult> {
        if (op.tools.length === 0) {
            return { ok: false, error: new AppError("CHAT_INVALID_ARGUMENT", { detail: "userVfsTurn.op.tools must not be empty" }) };
        }
        if (op.actionXml.trim() === "") {
            return { ok: false, error: new AppError("CHAT_INVALID_ARGUMENT", { detail: "userVfsTurn.op.actionXml must not be empty" }) };
        }

        const session = await this.deps.sessions.findById(sessionId);
        if (session == null) {
            return { ok: false, error: new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${sessionId}`, kind: "session", id: sessionId }) };
        }

        const toolCtx = this.deps.resolveToolCtx(sessionId, session.projectId);
        const calls = op.tools.map((tool) => ({
            name: tool.name,
            input: tool.input,
        }));
        const mutatingPaths = MutatingPaths.collectFromCalls(calls);
        const captured = await MutatingPathHeads.captureSnapshots(toolCtx.vfs, mutatingPaths);
        if (!captured.ok) {
            return { ok: false, error: captured.error };
        }
        const headSnapshots = captured.value;

        const outcomes = await this.deps.toolRunner.runParallel(calls, toolCtx);

        const failed = outcomes.find((o) => !o.ok);
        if (failed != null) {
            const restoreErrors: unknown[] = [];
            for (let index = outcomes.length - 1; index >= 0; index -= 1) {
                const outcome = outcomes[index]!;
                if (!outcome.ok) {
                    continue;
                }
                const tool = op.tools[index]!;
                const paths = MutatingPaths.extract({
                    name: tool.name,
                    input: tool.input,
                });
                if (paths == null || paths.length === 0) {
                    continue;
                }
                const restored = await MutatingPathHeads.restore(toolCtx.vfs, headSnapshots, paths);
                if (!restored.ok) {
                    if (restored.error instanceof MutatingPathRestoreCompositeError) {
                        restoreErrors.push(...restored.error.causes);
                    } else {
                        restoreErrors.push(restored.error);
                    }
                }
            }
            // 补偿链提交后安排清理（§3.5 安排点①）：restore/hardDelete 挤出的无引用
            // 版本交 version-cleanup 现算回收，blob 残留交 blob-gc 兜底。
            Maintenance.schedule(this.deps.conn, "version-cleanup", "blob-gc");
            if (restoreErrors.length > 0) {
                return {
                    ok: false,
                    error: new MutatingPathRestoreCompositeError(restoreErrors),
                    partialFailure: true,
                };
            }
            return { ok: false, error: failed.error, partialFailure: true };
        }

        // 写盘已成功：不再记操作日志（user ops 拆除，E-core）。
        return { ok: true };
    }

    // —— 五个会话操作（layer-exports-plan §4-93）：实现内合一「build op + executeSessionOp」，
    // 参数与原两步一致；op 构造（allocToolIds、attachmentPath、save mapping）逐位不变 ——

    async createFile(sessionId: string, path: string, content = ""): Promise<UserVfsTurnExecuteResult> {
        return this.executeOp(sessionId, UserVfsTurnOps.buildCreateFile(path, content));
    }

    async mkdir(sessionId: string, path: string): Promise<UserVfsTurnExecuteResult> {
        return this.executeOp(sessionId, UserVfsTurnOps.buildMkdir(path));
    }

    async rename(sessionId: string, from: string, to: string): Promise<UserVfsTurnExecuteResult> {
        return this.executeOp(sessionId, UserVfsTurnOps.buildRename(from, to));
    }

    async save(sessionId: string, p: UserVfsSaveOpParams): Promise<UserVfsTurnExecuteResult | null> {
        const op = UserVfsTurnOps.buildSave(p);
        return op == null ? null : this.executeOp(sessionId, op);
    }

    async delete(sessionId: string, path: string, recursive = true): Promise<UserVfsTurnExecuteResult> {
        return this.executeOp(sessionId, UserVfsTurnOps.buildDelete(path, recursive));
    }
}
