/**
 * 会话异步复制状态机（session.service 的 copy / resumeCopies 收口；原
 * createSessionCopyOps 闭包工厂补成类 SessionCopyOps，登记内部行 sessionCopyOps
 * ——单飞槽是类自己的内存状态，行缓存保证一代内单飞、换代自然重置）。
 *
 * 异步复制：校验来源后落一个 `copying` 占位会话（记来源 id 与 `MAX(seq)` 边界），
 * **不复制任何数据**——界面即刻可显示占位，实际复制由 {@link SessionCopyOps.resume}
 * 后台分批完成，不再长时间占用数据库。
 *
 * @remarks **不**复制 `session_kkv_entry`；新会话侧 kkv 为空，首次拼装重建。
 * agent_config_json 直接复制源会话原始 JSON。composer_draft_json 维持现状不复制。
 *
 * @module domain/manager/chat/session-copy-machine
 */

import { Random } from "@/api/common/random.js";
import type { ChatSession } from "@/api/model/chat/session.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { ErrorGuards } from "@/api/common/errors/guards.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import type { TxRepositories } from "@/internal/infra/tdbc/ports/repository-manager.port.js";
import { Transactional } from "@/internal/infra/tdbc/transactional.js";
import { AbortError } from "@/internal/infra/abort/create-abort-error.js";
import { LogFactory } from "@/api/common/log/logger.js";
import { Maintenance } from "@/internal/infra/task-scheduler/maintenance-registry.js";
import { SqliteSessionRepository } from "@/internal/domain/repo/chat/impl/sqlite-session.repository.js";
import { SqliteMessageRepository } from "@/internal/domain/repo/chat/impl/sqlite-message.repository.js";
import { SqliteSessionRunStateRepository } from "@/internal/domain/repo/session-run-state/impl/sqlite-session-run-state.repository.js";
import { SessionFiles } from "@/internal/domain/manager/message-checkpoint/list-session-files.manager.js";
import { VfsTreeCopy } from "@/internal/domain/manager/vfs/vfs-tree-copy.manager.js";

const log = LogFactory.create("session.service");

/** 异步复制每批事务的消息条数：小事务不给写锁长占库（spec §总体方案 A）。 */
const COPY_BATCH_SIZE = 200;

/** 复制任务的取消哨兵：复查发现来源/占位中途被删时抛出；外层转清理收尾，不算失败。 */
class CopyCancelledError extends Error {
    constructor() {
        super("copy cancelled: source or placeholder removed mid-copy");
    }
}

/** 会话复制 ops（deps 绑定后的会话复制操作面收成类；单飞槽收实例闭包 §1.3.5）。 */
export class SessionCopyOps {
    /** resumeCopies 的单飞守卫槽：同一实例内并发调用共用同一轮续做（跨代/跨实例不互拦，§1.3.5）。 */
    private readonly resumeSlot = { inFlight: undefined as Promise<Result<void, AppError>> | undefined };

    private get repos() { return CoreContainer.get("repos"); }

    private get forkCopySeeder() { return CoreContainer.get("forkCopySeeder"); }

    /** 树拷贝（内部行 vfsTreeCopy，取件口参数化）。 */
    private get vfsTreeCopy(): VfsTreeCopy { return CoreContainer.get("vfsTreeCopy"); }

    /**
     * 清单个会话的数据（**不含** chat_session 行）：messages / session-fs / kkv /
     * run_state / VFS 前缀 / workplace 会话 scope。
     *
     * 行缺失时各项都是按 id 的空操作——异步复制重做（resumeCopies 步骤 2）靠它
     * 幂等清占位残留。必须在事务内调。
     */
    @Transactional
    private async purgeSessionData(tx: TxRepositories, session: ChatSession): Promise<void> {
        // 公共五步清收口在内部行 sessionDataPurge（项目 purge 连带清会话用同一份）。
        await CoreContainer.get("sessionDataPurge").clear(tx, session.projectId, session.id);
        // 同事务清 run_state 行：留着孤儿 starting/running 行会在重启水合时生成幽灵 interrupted 单元。
        // 放在五步之后：五步所触仓储均不读 session_run_state，同事务内调换等价。
        await tx.get(SqliteSessionRunStateRepository).deleteBySession(session.id);
    }

    /** 复查谓词（原闭包折回类内）：来源在用 = 行存在且未标记删除。取件口参数化——事务外传 repos 绑根连接、事务内传回调取件口。 */
    @Transactional
    private async sourceAliveVia(tx: TxRepositories, sourceId: string): Promise<boolean> {
        if (sourceId == null) return false;
        const sessions = tx.get(SqliteSessionRepository);
        return await sessions.findById(sourceId) != null && !(await sessions.isDeleted(sourceId));
    }

    /** 复查谓词（原闭包折回类内）：占位就绪 = 行存在且仍在 copying（未被标记删除/硬删）。 */
    @Transactional
    private async placeholderCopyingVia(tx: TxRepositories, placeholder: ChatSession): Promise<boolean> {
        const sessions = tx.get(SqliteSessionRepository);
        const found = await sessions.findById(placeholder.id);
        return found != null && found.copyStatus === "copying" && found.deletedAtMs == null;
    }

    /**
     * 续做全部 `copying` 占位（单飞）。每个占位跑六步复制任务（见内联任务体）；
     * 任一任务失败该占位标 `failed` 并继续下一个，整体返回首个错误（不自动重试
     * `failed`）。整轮结束（含清理分支）提交后安排维护任务（blob/file-cache GC、
     * version-cleanup 与 checkpoint-record-gc），与 purgeDeletedSoft 清完队列后的
     * 兜底安排同款。
     */
    resume(): Promise<Result<void, AppError>> {
        if (this.resumeSlot.inFlight != null) return this.resumeSlot.inFlight;
        this.resumeSlot.inFlight = this.runResume().finally(() => { this.resumeSlot.inFlight = undefined; });
        return this.resumeSlot.inFlight;
    }

    // nm-style: keep-local — 单飞槽不变量：resume 必须先起任务把在途 Promise 存进槽、槽清空时机挂在任务收尾，async 体与槽读写不能并成一处。
    private async runResume(): Promise<Result<void, AppError>> {
        let firstError: AppError | undefined;
        const repos = this.repos;
        const sessions = repos.get(SqliteSessionRepository);
        const tasks = await sessions.listByCopyStatus("copying");
        for (const placeholder of tasks) {
            const sourceId = placeholder.copySourceSessionId;
            const boundarySeq = placeholder.copySourceSeq ?? 0;
            // 来源在用 = 行存在且未标记删除；占位就绪 = 行存在且仍在 copying（未被标记删除/硬删），
            // 谓词见类内 sourceAliveVia / placeholderCopyingVia（取件口参数化）。事务回调内
            // 禁止用根 conn（tdbc mutex 不可重入），复查一律走 tx 内取件口——事务外绑根连接、事务内绑 tx。
            /** 步骤 1 / 复查失败的共同收尾：清残留；行还在则标记删除（不算复制失败）。 */
            const cancelPlaceholder = async (): Promise<void> => {
                const purged = await repos.execute(async (tx) => {
                    await this.purgeSessionData(tx, placeholder);
                    return { kind: "completed", value: undefined };
                });
                // nm-throw: keep — 清理失败沿 rejection 冒泡给 runResume 的 catch 统一分流（原 DB 失败冒泡同款）：failed 在事务 Outcome 边界原样转回异常，错误码不变。
                if (purged.kind === "failed") throw purged.error;
                if (await sessions.findById(placeholder.id) != null) {
                    const marked = await repos.execute(async (tx) => {
                        await tx.get(SqliteSessionRepository).markDeleted([placeholder.id], Date.now());
                        return { kind: "completed", value: undefined };
                    });
                    // nm-throw: keep — 标记删除失败同上冒泡给 runResume 的 catch。
                    if (marked.kind === "failed") throw marked.error;
                }
            };
            try {
                // 步骤 1：来源不在用 / 占位行已不存在 → 清占位残留；行还在则标记删除，任务结束。
                if (sourceId == null || !(await this.sourceAliveVia(repos, sourceId)) || !(await this.placeholderCopyingVia(repos, placeholder))) {
                    await cancelPlaceholder();
                    continue;
                }

                // 步骤 2：清占位残留（幂等，重启续做不靠游标——清理一律按 id，行已不存在时是空操作）。
                const purged = await repos.execute(async (tx) => {
                    await this.purgeSessionData(tx, placeholder);
                    return { kind: "completed", value: undefined };
                });
                // nm-throw: keep — 清理失败沿 rejection 冒泡给 runResume 的 catch（占位标 failed，原 DB 失败冒泡同款）：failed 在事务 Outcome 边界原样转回异常，错误码不变。
                if (purged.kind === "failed") throw purged.error;

                // 步骤 3：VFS 树复制 + revision + workplace scope，会话级一次性。
                const vfsPrepared = await repos.execute(async (tx) => {
                    // 统一路径模型：workplace 子树前缀复制（异步复制链；变更点 25：
                    // 会话 meta/ 不复制、不进 record）。回调内已知失败/中断写 Outcome
                    // 分支：execute 对非 completed 分支整体回滚并原样交还。
                    const vfsCopied = await this.vfsTreeCopy.copyTreeInTransaction(tx, { from: { pathPrefix: SessionFiles.workplaceRoot(placeholder.projectId, sourceId) }, to: { pathPrefix: SessionFiles.workplaceRoot(placeholder.projectId, placeholder.id) } });
                    if (vfsCopied.kind === "failed") return { kind: "failed", error: vfsCopied.error };
                    if (vfsCopied.kind !== "completed") return vfsCopied;
                    const prepared = await this.forkCopySeeder.prepareTarget(tx, { projectId: placeholder.projectId, sourceSessionId: sourceId, targetSessionId: placeholder.id });
                    if (!prepared.ok) return { kind: "failed", error: prepared.error };
                    return { kind: "completed", value: undefined };
                });
                // nm-throw: keep — 六步任务体以异常上报失败（runResume catch 统一分流收口）：failed 在事务 Outcome 边界原样转回异常，错误码不变。
                if (vfsPrepared.kind === "failed") throw vfsPrepared.error;
                // nm-throw: keep — 取消哨兵：copyTree 未注入 hooks，中断分支不可达，命中即调用链被改动；与旧形态同终端（AbortError 冒泡 → catch 按 generic failure 收口）。
                if (vfsPrepared.kind !== "completed") throw AbortError.create();

                // 步骤 4：边界内消息全量读在事务外（与旧 copy 的「读在事务外」形状一致），
                // 分批小事务写入；每批事务内用 tx 仓储复查，来源/占位中途被删则整体取消。
                const sourceRead = await repos.get(SqliteMessageRepository).listBySessionUpToSeq(sourceId, boundarySeq);
                // nm-throw: keep — 本项目复制链的失败通道约定：六步任务体以异常上报失败（读失败/事务回滚都是 throw），由本函数 catch 统一分流收口——非取消错误转占位 failed（resumeCopies 的既定语义：不自动重试）。
                if (sourceRead.kind === "failed") throw sourceRead.error;
                // nm-throw: keep — 来源在边界读后被删是复制取消信号：走 AbortError 取消通道由本函数 catch 分流清占位残留（不算复制失败、不标 failed），取消没有 Result 形态可表达。
                if (sourceRead.kind !== "completed") throw AbortError.create();
                for (let offset = 0; offset < sourceRead.value.length; offset += COPY_BATCH_SIZE) {
                    const batch = sourceRead.value.slice(offset, offset + COPY_BATCH_SIZE).map((msg) => ({ ...msg, id: Random.uuid(), sessionId: placeholder.id }));
                    const batchTx = await repos.execute(async (tx) => {
                        if (!(await this.sourceAliveVia(tx, sourceId)) || !(await this.placeholderCopyingVia(tx, placeholder))) {
                            // 复查发现来源/占位中途被删：写 failed 整体回滚（驱动事务边界
                            // 会把抛出物包成 TdbcError，外层 instanceof CopyCancelledError
                            // 与原形态一样判不中，终态同为占位标 failed）。
                            return { kind: "failed", error: new AppError("INFRA_UNEXPECTED_ERROR", { detail: "copy cancelled: source or placeholder removed mid-copy" }) };
                        }
                        const seeded = await this.forkCopySeeder.seedMessages(tx, { projectId: placeholder.projectId, targetSessionId: placeholder.id, messages: batch });
                        if (seeded.kind === "failed") return { kind: "failed", error: seeded.error };
                        // 取消哨兵：本链 seedMessages 未注入 hooks，中断分支不可达，命中即调用链被改动；
                        // 与旧形态同终端（写 failed 整体回滚，外层 catch 按占位标 failed 收口）。
                        if (seeded.kind !== "completed") return { kind: "failed", error: new AppError("INFRA_UNEXPECTED_ERROR", { detail: "copy batch seed interrupted" }) };
                        return { kind: "completed", value: undefined };
                    });
                    // nm-throw: keep — 批事务失败沿 rejection 冒泡给 runResume 的 catch（占位标 failed）：failed 在事务 Outcome 边界原样转回异常，错误码不变。
                    if (batchTx.kind === "failed") throw batchTx.error;
                }

                // 步骤 5：复制完成，占位转普通会话。
                const finished = await repos.execute(async (tx) => {
                    await tx.get(SqliteSessionRepository).clearCopyState(placeholder.id);
                    return { kind: "completed", value: undefined };
                });
                // nm-throw: keep — 完成态清理失败沿 rejection 冒泡给 runResume 的 catch（原 DB 失败冒泡同款）：failed 在事务 Outcome 边界原样转回异常，错误码不变。
                if (finished.kind === "failed") throw finished.error;
            } catch (error) {
                // 复查发现来源/占位中途被删：走步骤 1 的清理收尾，不算复制失败（不标 failed）。
                if (error instanceof CopyCancelledError) {
                    await cancelPlaceholder();
                    continue;
                }
                firstError ??= ErrorGuards.unwrapTxDomainError(error) ?? new AppError("INFRA_UNEXPECTED_ERROR", { detail: error instanceof Error ? error.message : String(error) }, { cause: error });
                log.warn("会话异步复制失败（占位标记为 failed，不自动重试）", { sessionId: placeholder.id, error });
                try {
                    const marked = await repos.execute(async (tx) => {
                        await tx.get(SqliteSessionRepository).setCopyStatus(placeholder.id, "failed");
                        return { kind: "completed", value: undefined };
                    });
                    // nm-throw: keep — 标记失败沿 rejection 冒泡给内层 catch 记日志（原 DB 失败冒泡同款）：failed 在事务 Outcome 边界原样转回异常。
                    if (marked.kind === "failed") throw marked.error;
                } catch (markError) {
                    log.warn("复制失败态标记也失败（重启后 resumeCopies 重做）", { sessionId: placeholder.id, error: markError });
                }
            }
        }
        // 整轮结束（含清理分支）提交后安排维护（安排点①：复制链 copyTree/seed
        // 与占位残留清理都产生了版本与 blob 变动；cancelPlaceholder 删锚点 →
        // record GC 一并安排）。
        Maintenance.schedule("blob-gc", "file-cache-gc", "version-cleanup", "checkpoint-record-gc");
        return firstError == null ? Result.ok(undefined) : Result.err(firstError);
    }
}
