/**
 * 用户 VFS turn 管理器（R4 + §5.3）：executeOp 即时执行合成 tool 的编排
 * （磁盘写链路 + 失败回滚 restore）、五个会话操作（build op + executeOp 合一）、
 * 会话通道删除的「删后补 deleteRules」补偿编排、resetSessionCache 会话缓存
 * 清场——服务逐方法一行转调本管理器。
 *
 * @module domain/manager/chat/user-vfs-turn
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
import { Result } from "@/api/common/errors/either.js";
import type { AbortScope } from "@/api/model/abort/abort-scope.js";
import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import type { WorkplaceService } from "@/internal/domain/model/workplace/workplace.js";
import { VfsRoots } from "@/api/model/vfs/vfs-roots.js";
import type { SessionKkvService } from "@/internal/domain/repo/session-kkv/port/session-kkv.port.js";
import type { ChatMessageData } from "@/api/model/chat/message.js";
import type { UserVfsTurnExecuteResult, UserVfsTurnOp } from "@/internal/domain/model/chat/user-vfs-turn-op.js";
import { UserVfsTurnOps } from "@/internal/domain/manager/chat/build-user-vfs-turn-op.manager.js";
import type { UserVfsSaveOpParams } from "@/internal/domain/manager/chat/build-user-vfs-turn-op.manager.js";
import { userVfsUnifiedToolTurnFlag } from "@/internal/infra/config/user-vfs-unified-tool-turn.js";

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

/** {@link UserVfsTurnManager} 依赖（与原服务依赖同形状；装配点注入）。 */
export interface UserVfsTurnManagerDeps {
    readonly conn: TdbcConnection;
    readonly sessions: SessionRepository;
    /**
   * 历史：曾写 `user_vfs_pending`；现仅保留以便工厂签名稳定 / truncate 清旧域。
   * execute / flush **不再**读写 pending 队列。
   */
    readonly sessionKkv: SessionKkvService;
    /** 消息读口窄切片（历史依赖，编排体零消费；保留以便工厂签名稳定）。 */
    readonly messages: {
        get(id: string): Promise<Result<ChatMessageData, AppError>>;
    };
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
    /** R4 补偿编排的会话 workplace 通道（窄切片：编排只消费 deleteRules；工厂按 sessionWorkplace 现建门面）。 */
    readonly workplaceAt: (root: string) => Pick<WorkplaceService, "deleteRules">;
    /**
   * 历史依赖：checkpoint 已改挂带 user_ops 的 user append；保留以便工厂签名稳定。
   */
    readonly messageCheckpoint: UserVfsTurnCheckpointOps;
    /** §一表 31 旗标快照的偏好读口（窄切片：编排只消费 getUserVfsUnifiedToolTurn；工厂按 conn 现建）。 */
    readonly preferences: {
        getUserVfsUnifiedToolTurn(): Promise<Result<boolean, AppError>>;
    };
}

/** 用户 VFS turn 管理器（编排 execute（写盘 + 失败回滚 restore）+ 会话通道补偿）。 */
export class UserVfsTurnManager {
    constructor(private readonly deps: UserVfsTurnManagerDeps) {}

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

    // —— 五个会话操作（layer-exports-plan §4-93）：「build op + executeOp」合一，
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

    /**
   * R4 会话通道删除补偿编排（desktop vfs.ts remove 与 mobile vfs-entry.deleteEntry
   * 的合并单源）：userVfsTurn 写入通道不经 VfsService.delete 的事务，规则清理在
   * 删除后执行——删后补 deleteRules，失败沿 `Result.err` 回传（删除已生效，
   * 两端各自决定报错 / 仅提示，错误文案映射保留在端上）。错误通道如实透传
   * executeOp 的 unknown 形态（与原两端返回一致）。
   */
    async deleteEntryWithRulesCleanup(params: { sessionId: string; path: string; recursive?: boolean }): Promise<Result<void, unknown>> {
        const deleted = await this.delete(params.sessionId, params.path, params.recursive ?? true);
        if (!deleted.ok) return Result.err(deleted.error);
        const session = await this.deps.sessions.findById(params.sessionId);
        if (session == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${params.sessionId}`, kind: "session", id: params.sessionId }));
        }
        // 会话 workplace 与工厂装配同源（sessionWorkplace 根现建门面，deleteRules 通道）。
        const workplace = this.deps.workplaceAt(VfsRoots.sessionWorkplace(session.projectId, params.sessionId));
        const cleaned = await workplace.deleteRules(params.path);
        if (!cleaned.ok) return Result.err(cleaned.error);
        return Result.ok(undefined);
    }

    /**
   * R4/§3.2 会话缓存清场：清会话规则快照 / 文件缓存域（sessionKkv 整会话清，
   * 与手动压缩 trigger:'manual' 的清域口径同家）；composer 状态条刷新留两端。
   */
    async resetSessionCache(params: { sessionId: string }): Promise<Result<void, AppError>> {
        await this.deps.sessionKkv.clearSession(params.sessionId);
        return Result.ok(undefined);
    }

    /**
   * §一表 31：装配期读偏好写旗标快照（旗标单例只经本服务触达，两端 runtime
   * 装配改调本成员——原装配面直摸单例的形态随桶导出撤除消失）。读偏好失败
   * 沿 `Result.err` 回传，装配段照原样短路（与旧 create-desktop-runtime 的
   * 「known 失败沿 Result 上行」同通道）。
   */
    async refreshUnifiedToolTurnFlag(): Promise<Result<void, AppError>> {
        const pref = await this.deps.preferences.getUserVfsUnifiedToolTurn();
        if (!pref.ok) return Result.err(pref.error);
        userVfsUnifiedToolTurnFlag.refresh(pref.value);
        return Result.ok(undefined);
    }

    /** §一表 31：统一 tool turn 旗标读口（快照 / 环境变量 / 默认值优先级在旗标单例内）。 */
    isUnifiedToolTurnEnabled(): boolean {
        return userVfsUnifiedToolTurnFlag.isEnabled();
    }
}
