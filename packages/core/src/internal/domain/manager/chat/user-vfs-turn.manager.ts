/**
 * 用户 VFS turn 管理器（R4 + §5.3）：executeOp 即时执行合成 tool 的编排
 * （磁盘写链路 + 失败回滚 restore）、会话操作（build op + executeOp 合一）、
 * 会话通道批量移动、删除、resetSessionCache 文件缓存清场——服务逐方法一行转调本管理器。
 *
 * @module domain/manager/chat/user-vfs-turn
 */

import { CoreContainer } from "@/api/registry/core-container.js";
import type { BuiltinToolContext } from "@/internal/domain/manager/tool/builtin-tool-context.manager.js";
import { BuiltinTools } from "@/internal/domain/manager/tool/register-builtin-tools.manager.js";
import { MutatingPaths } from "@/internal/domain/manager/tool/extract-mutating-paths.manager.js";
import { MutatingPathHeads, MutatingPathRestoreCompositeError } from "@/internal/domain/manager/chat/mutating-path-heads.manager.js";
import { OverflowSink } from "@/internal/domain/manager/tool/overflow-sink.manager.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { SessionRepository } from "@/internal/domain/repository/session/impl/session.repository.js";
import type { UserVfsTurnBatchMoveSummary, UserVfsTurnExecuteResult, UserVfsTurnOp } from "@/internal/domain/model/chat/user-vfs-turn-op.js";
import type { UserVfsSaveParams } from "@/api/model/vfs/vfs-save.js";
import { userVfsUnifiedToolTurnFlag } from "@/internal/infra/config/user-vfs-unified-tool-turn.js";
import { SESSION_KKV_DOMAIN_FILE_CACHE } from "@/api/model/session-kkv/session-kkv-domains.js";
import { SessionPromptCaches } from "@/internal/domain/manager/chat/clear-session-prompt-caches.manager.js";

/** 用户 VFS turn 管理器（编排 execute（写盘 + 失败回滚 restore）+ 会话通道补偿）。 */
function isBatchMoveOutput(output: unknown): output is UserVfsTurnBatchMoveSummary {
    if (typeof output !== "object" || output === null) {
        return false;
    }
    if (typeof (output as { moved?: unknown }).moved === "number") {
        return typeof (output as { skipped?: unknown }).skipped === "number" && Array.isArray((output as { movedPaths?: unknown }).movedPaths);
    }
    return false;
}

export class UserVfsTurnManager extends BaseManager {
    protected readonly row = "userVfsTurnManager";

    private get repos() { return CoreContainer.get("repositoryManager"); }

    /** 会话级 KKV（resetSessionCache 清场用）。 */
    private get sessionKkv() { return CoreContainer.get("sessionKkv"); }

    /** §一表 31 旗标快照的偏好读口（编排只消费 getUserVfsUnifiedToolTurn）。 */
    private get preferences() { return CoreContainer.get("persistentPreferences"); }

    private get userVfsTurnOps() { return CoreContainer.get("userVfsTurnOps"); }

    async executeOp(sessionId: string, op: UserVfsTurnOp): Promise<UserVfsTurnExecuteResult> {
        if (op.tools.length === 0) {
            return { ok: false, error: new AppError("CHAT_INVALID_ARGUMENT", { detail: "userVfsTurn.op.tools must not be empty" }) };
        }
        if (op.actionXml.trim() === "") {
            return { ok: false, error: new AppError("CHAT_INVALID_ARGUMENT", { detail: "userVfsTurn.op.actionXml must not be empty" }) };
        }

        const foundSession = await this.repos.get(SessionRepository).findById(sessionId);
        if (!foundSession.ok) {
            return { ok: false, error: foundSession.error };
        }
        if (foundSession.value == null) {
            return { ok: false, error: new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${sessionId}`, kind: "session", id: sessionId }) };
        }
        const session = foundSession.value;

        // 工具上下文装配（原装配面 resolveToolCtx 闭包内联）：核心内部链按 create-workplace-service 同一装配式内部直构管理器。
        const toolCtx: BuiltinToolContext = {
            // 统一路径模型：单树服务 + 全部绝对路径（行 vfsManager 直取实例）。
            vfs: CoreContainer.get("vfsManager"),
            projectId: session.projectId,
            sessionId,
            sessionKkv: this.sessionKkv,
            // A-14 path policy：用户 VFS turn 是用户界面编辑走工具链的通道，**有意不接** FilteringVfsService / allowedPaths（allowedPaths 保持 undefined、ctx.vfs 注入 raw 单树服务）——访问规则只约束智能体链路（runAgentTurn）。
            allowedPaths: undefined,
        };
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

        // 内置工具住全局唯一那张表（内部行 toolRegistry）：执行前确保内置 11 件在册；
        // 工具执行器取内部行 toolRunner，上下文调用时上传——本通道 ctx 不带 toolNames，
        // 按整表准入（改前探针表同口径）。
        BuiltinTools.ensure();
        const outcomes = await CoreContainer.get("toolRunner").runParallel(calls, toolCtx);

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
            // 补偿链挤出的无引用版本与 blob 残留留待手动「数据清理」回收。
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
        const first = outcomes[0];
        if (first?.ok === true && isBatchMoveOutput(first.output)) {
            const batchMove = { moved: first.output.moved, skipped: first.output.skipped, movedPaths: first.output.movedPaths };
            return { ok: true, batchMove };
        }
        return { ok: true };
    }

    // —— 会话操作（layer-exports-plan §4-93）：「build op + executeOp」合一，
    // 参数与原两步一致；op 构造（allocToolIds、attachmentPath、save mapping）逐位不变 ——

    async createFile(sessionId: string, path: string, content = ""): Promise<UserVfsTurnExecuteResult> {
        return this.executeOp(sessionId, this.userVfsTurnOps.buildCreateFile(path, content));
    }

    async mkdir(sessionId: string, path: string): Promise<UserVfsTurnExecuteResult> {
        return this.executeOp(sessionId, this.userVfsTurnOps.buildMkdir(path));
    }

    async rename(sessionId: string, from: string, to: string): Promise<UserVfsTurnExecuteResult> {
        return this.executeOp(sessionId, this.userVfsTurnOps.buildRename(from, to));
    }

    /** 批量移动：一次会话操作、一个 fs 工具调用、一个事务。 */
    async moveBatch(sessionId: string, paths: readonly string[], targetDir: string): Promise<UserVfsTurnExecuteResult> {
        return this.executeOp(sessionId, this.userVfsTurnOps.buildMoveBatch(paths, targetDir));
    }

    async save(sessionId: string, p: UserVfsSaveParams): Promise<UserVfsTurnExecuteResult | null> {
        // 保存前的磁盘内容由这里自己读：决定这次保存算「新文件」还是「改已有文件」，以及改了哪些行。
        const current = await CoreContainer.get("vfsManager").read(p.path);
        if (current.ok || current.error.key === "VFS_NOT_FOUND") {
            const baseline = current.ok ? current.value.content : null;
            const op = this.userVfsTurnOps.buildSave({ baseline, path: p.path, fileContentAtSave: p.fileContentAtSave, replaceAll: p.replaceAll });
            if (op != null) {
                const foundSession = await this.repos.get(SessionRepository).findById(sessionId);
                if (!foundSession.ok) {
                    return { ok: false, error: foundSession.error };
                }
                const session = foundSession.value;
                if (session != null) {
                    const saved = await this.transactional(async (self) => {
                        const vfs = self.container.get("vfsManager");
                        for (const tool of op.tools) {
                            const input = tool.input as { path?: unknown; content?: unknown; oldString?: unknown; newString?: unknown; options?: { replaceAll?: boolean } };
                            const path = String(input.path ?? "");
                            if (tool.name === "write") {
                                const written = await vfs.write(path, String(input.content ?? ""));
                                if (!written.ok) {
                                    return Result.err(written.error);
                                }
                                continue;
                            }
                            if (tool.name === "edit") {
                                const edited = await vfs.edit(path, String(input.oldString ?? ""), String(input.newString ?? ""), input.options);
                                if (!edited.ok) {
                                    return Result.err(edited.error);
                                }
                                continue;
                            }
                            return Result.err(new AppError("CHAT_INVALID_ARGUMENT", { detail: `unsupported save tool: ${tool.name}` }));
                        }
                        const recorded = await self.container.get("vfsVersionManager").record([p.path], "user", "valid");
                        if (!recorded.ok) {
                            return Result.err(recorded.error);
                        }
                        return Result.ok(undefined);
                    });
                    if (saved.ok) {
                        const writeTool = op.tools.find((tool) => tool.name === "write");
                        if (writeTool != null) {
                            const input = writeTool.input as { path?: string; content?: string };
                            const path = String(input.path ?? p.path);
                            const content = String(input.content ?? p.fileContentAtSave);
                            const sideCtx = { projectId: session.projectId, sessionId, vfs: CoreContainer.get("vfsManager"), sessionKkv: this.sessionKkv };
                            await OverflowSink.upsertFileCacheAfterWrite(sideCtx, path, content);
                        }
                        return { ok: true };
                    }
                    return { ok: false, error: saved.error };
                }
                return { ok: false, error: new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${sessionId}`, kind: "session", id: sessionId }) };
            }
            return null;
        }
        return { ok: false, error: current.error };
    }

    async delete(sessionId: string, path: string, recursive = true): Promise<UserVfsTurnExecuteResult> {
        return this.executeOp(sessionId, this.userVfsTurnOps.buildDelete(path, recursive));
    }

    /**
     * 会话缓存清场：清会话 file_cache 域（与手动压缩 trigger:'manual' 的清域口径同家）；
     * composer 状态条刷新留两端。
     */
    async resetSessionCache(params: { sessionId: string }): Promise<Result<void, AppError>> {
        const cleared = await this.sessionKkv.clearDomain(params.sessionId, SESSION_KKV_DOMAIN_FILE_CACHE);
        if (!cleared.ok) { return Result.err(cleared.error); }
        return Result.ok(undefined);
    }

    /**
     * 会话提示词缓存清场：file_cache 域 + 接口提示词占用记录 + 工具调用次数缓存。
     * SessionPromptCaches 内部整体尽力而为（吞错记日志），所以本方法恒返回成功。
     */
    async clearPromptCaches(sessionId: string): Promise<Result<void, AppError>> {
        await SessionPromptCaches.clear(sessionId);
        return Result.ok(undefined);
    }

    /**
   * §一表 31：装配期读偏好写旗标快照（旗标单例只经本服务触达，两端 runtime
   * 装配改调本成员——原装配面直摸单例的形态随桶导出撤除消失）。读偏好失败
   * 沿 `Result.err` 回传，装配段照原样短路（与旧 create-desktop-runtime 的
   * 「known 失败沿 Result 上行」同通道）。
   */
    async refreshUnifiedToolTurnFlag(): Promise<Result<void, AppError>> {
        const pref = await this.preferences.getUserVfsUnifiedToolTurn();
        if (!pref.ok) {
            return Result.err(pref.error);
        }
        userVfsUnifiedToolTurnFlag.refresh(pref.value);
        return Result.ok(undefined);
    }

    /** §一表 31：统一 tool turn 旗标读口（快照 / 环境变量 / 默认值优先级在旗标单例内）。 */
    // nm-style: keep-public — 桌面 IPC 与手机服务经 core 服务/仓储端口消费的跨层读口，旗标优先级在旗标单例内。
    isUnifiedToolTurnEnabled(): boolean {
        const enabled = userVfsUnifiedToolTurnFlag.isEnabled();
        return enabled;
    }
}
