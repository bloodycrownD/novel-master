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

import { Random } from "@/api/common/util/random.js";
import type { Session } from "@/api/model/session/session.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { ErrorGuards } from "@/api/common/errors/error-guards.js";
import { LogFactory } from "@/api/common/log/log-factory.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import { SessionRepository } from "@/internal/domain/repository/session/impl/session.repository.js";
import { SqliteMessageRepository } from "@/internal/domain/repository/chat/impl/sqlite-message.repository.js";
import { SessionFiles } from "@/internal/domain/manager/message-checkpoint/list-session-files.manager.js";

const log = LogFactory.create("session.service");

/** 异步复制每批事务的消息条数：小事务不给写锁长占库（spec §总体方案 A）。 */
const COPY_BATCH_SIZE = 200;

/** 复制任务的取消哨兵：复查发现来源/占位中途被删时的取消标识。 */
class CopyCancelledError extends Error {
    constructor() {
        super("copy cancelled: source or placeholder removed mid-copy");
    }
}

/** 会话复制 ops（deps 绑定后的会话复制操作面收成类；单飞槽收实例闭包 §1.3.5）。 */
export class SessionCopyOps extends BaseManager {
    protected readonly row = "sessionCopyOps";

    /** resumeCopies 的单飞守卫槽：同一实例内并发调用共用同一轮续做（跨代/跨实例不互拦，§1.3.5）。 */
    private readonly resumeSlot = { inFlight: undefined as Promise<Result<void, AppError>> | undefined };


    /**
     * 清单个会话的数据（**不含** chat_session 行）：messages / session-fs / kkv /
     * run_state / VFS 前缀 / workplace 会话 scope。
     *
     * 行缺失时各项都是按 id 的空操作——异步复制重做（resumeCopies 步骤 2）靠它
     * 幂等清占位残留。必须在事务内调。
     */
    private async purgeSessionData(session: Session): Promise<Result<void, AppError>> {
        // 公共五步清收口在内部行 sessionDataPurge（项目 purge 连带清会话用同一份）。
        const cleared = await this.container.get("sessionDataPurge").clear(session.projectId, session.id);
        if (!cleared.ok) {
            return Result.err(cleared.error);
        }
        // 同事务清 run_state 行：留着孤儿 starting/running 行会在重启水合时生成幽灵 interrupted 单元。
        // 放在五步之后：五步所触仓储均不读 session_run_state，同事务内调换等价。
        const stateDeleted = await this.container.get("sessionRunStateRepository").deleteBySession(session.id);
        if (!stateDeleted.ok) {
            return Result.err(stateDeleted.error);
        }
        return Result.ok(undefined);
    }

    /** 复查谓词：来源在用 = 行存在且未标记删除。依赖经 this.container 取，事务外实例走根连接、事务内实例走事务连接。 */
    private async sourceAliveVia(sourceId: string): Promise<Result<boolean, AppError>> {
        if (sourceId == null) {
            return Result.ok(false);
        }
        const sessions = this.container.get("repositoryManager").get(SessionRepository);
        const foundResult = await sessions.findById(sourceId);
        if (!foundResult.ok) {
            return Result.err(foundResult.error);
        }
        if (foundResult.value != null) {
            const deletedResult = await sessions.isDeleted(sourceId);
            if (!deletedResult.ok) {
                return Result.err(deletedResult.error);
            }
            return Result.ok(!deletedResult.value);
        }
        return Result.ok(false);
    }

    /** 复查谓词：占位就绪 = 行存在且仍在 copying（未被标记删除/硬删）。 */
    private async placeholderCopyingVia(placeholder: Session): Promise<Result<boolean, AppError>> {
        const sessions = this.container.get("repositoryManager").get(SessionRepository);
        const found = await sessions.findById(placeholder.id);
        if (!found.ok) {
            return Result.err(found.error);
        }
        return Result.ok(found.value != null && found.value.copyStatus === "copying" && found.value.deletedAtMs == null);
    }

    /**
     * 续做全部 `copying` 占位（单飞）。每个占位跑六步复制任务（见内联任务体）；
     * 任一任务失败该占位标 `failed` 并继续下一个，整体返回首个错误（不自动重试
     * `failed`）。产生的版本与 blob 变动留待手动「数据清理」回收。
     */
    resume(): Promise<Result<void, AppError>> {
        if (this.resumeSlot.inFlight != null) {
            return this.resumeSlot.inFlight;
        }
        this.resumeSlot.inFlight = this.runResume().finally(() => { this.resumeSlot.inFlight = undefined; });
        return this.resumeSlot.inFlight;
    }

    // nm-style: keep-local — 单飞槽不变量：resume 必须先起任务把在途 Promise 存进槽、槽清空时机挂在任务收尾，async 体与槽读写不能并成一处。
    private async runResume(): Promise<Result<void, AppError>> {
        let firstError: AppError | undefined;
        const repos = this.container.get("repositoryManager");
        const sessions = repos.get(SessionRepository);
        const tasks = await sessions.listByCopyStatus("copying");
        if (!tasks.ok) {
            return Result.err(tasks.error);
        }
        placeholderLoop: for (const placeholder of tasks.value) {
            const sourceId = placeholder.copySourceSessionId;
            const boundarySeq = placeholder.copySourceSeq ?? 0;
            // 来源在用 = 行存在且未标记删除；占位就绪 = 行存在且仍在 copying（未被标记删除/硬删），
            // 谓词见类内 sourceAliveVia / placeholderCopyingVia（取件口参数化）。事务回调内
            // 禁止用根 conn（tdbc mutex 不可重入），复查一律走 tx 内取件口——事务外绑根连接、事务内绑 tx。
            /** 步骤 1 / 复查失败的共同收尾：清残留；行还在则标记删除（不算复制失败）。 */
            const cancelPlaceholder = async (): Promise<Result<void, AppError>> => {
                const purged = await this.transactional(async (self) => {
                    const cleared = await self.purgeSessionData(placeholder);
                    if (!cleared.ok) {
                        return Result.err(cleared.error);
                    }
                    return Result.ok(undefined);
                });
                if (!purged.ok) {
                    return Result.err(purged.error);
                }
                const existing = await sessions.findById(placeholder.id);
                if (!existing.ok) {
                    return Result.err(existing.error);
                }
                if (existing.value != null) {
                    const marked = await this.transactional(async (self) => {
                        const markedDeleted = await self.container.get("repositoryManager").get(SessionRepository).markDeleted([placeholder.id], Date.now());
                        if (!markedDeleted.ok) {
                            return Result.err(markedDeleted.error);
                        }
                        return Result.ok(undefined);
                    });
                    if (!marked.ok) {
                        return Result.err(marked.error);
                    }
                }
                return Result.ok(undefined);
            };
            const markFailed = async (error: AppError): Promise<void> => {
                firstError ??= error;
                log.warn("会话异步复制失败（占位标记为 failed，不自动重试）", { sessionId: placeholder.id, error });
                try {
                    const marked = await this.transactional(async (self) => {
                        const updated = await self.container.get("repositoryManager").get(SessionRepository).update(placeholder.id, { copyStatus: "failed" });
                        if (!updated.ok) {
                            return Result.err(updated.error);
                        }
                        return Result.ok(undefined);
                    });
                    if (!marked.ok) {
                        log.warn("复制失败态标记也失败（重启后 resumeCopies 重做）", { sessionId: placeholder.id, error: marked.error });
                    }
                } catch (markError) {
                    log.warn("复制失败态标记也失败（重启后 resumeCopies 重做）", { sessionId: placeholder.id, error: markError });
                }
            };
            try {
                // 步骤 1：来源不在用 / 占位行已不存在 → 清占位残留；行还在则标记删除，任务结束。
                if (sourceId == null) {
                    const cleaned = await cancelPlaceholder();
                    if (!cleaned.ok) {
                        await markFailed(cleaned.error);
                    }
                    continue;
                }
                const sourceAlive = await this.sourceAliveVia(sourceId);
                if (!sourceAlive.ok) {
                    await markFailed(sourceAlive.error);
                    continue;
                }
                if (!sourceAlive.value) {
                    const cleaned = await cancelPlaceholder();
                    if (!cleaned.ok) {
                        await markFailed(cleaned.error);
                    }
                    continue;
                }
                const placeholderCopying = await this.placeholderCopyingVia(placeholder);
                if (!placeholderCopying.ok) {
                    await markFailed(placeholderCopying.error);
                    continue;
                }
                if (!placeholderCopying.value) {
                    const cleaned = await cancelPlaceholder();
                    if (!cleaned.ok) {
                        await markFailed(cleaned.error);
                    }
                    continue;
                }

                // 步骤 2：清占位残留（幂等，重启续做不靠游标——清理一律按 id，行已不存在时是空操作）。
                const purged = await this.transactional(async (self) => {
                    const cleared = await self.purgeSessionData(placeholder);
                    if (!cleared.ok) {
                        return Result.err(cleared.error);
                    }
                    return Result.ok(undefined);
                });
                if (!purged.ok) {
                    await markFailed(purged.error);
                    continue;
                }

                // 步骤 3：VFS 树复制 + revision + workplace scope，会话级一次性。
                const vfsPrepared = await this.transactional(async (self) => {
                    // 统一路径模型：workplace 子树前缀复制（异步复制链；变更点 25：
                    // 会话 meta/ 不复制、不进 record）。
                    const vfsCopied = await self.container.get("vfsTreeManager").copy({ from: SessionFiles.workplaceRoot(placeholder.projectId, sourceId), to: SessionFiles.workplaceRoot(placeholder.projectId, placeholder.id) });
                    if (!vfsCopied.ok) {
                        return Result.err(vfsCopied.error);
                    }
                    const prepared = await self.container.get("forkCopySeeder").prepareTarget({ projectId: placeholder.projectId, sourceSessionId: sourceId, targetSessionId: placeholder.id });
                    if (!prepared.ok) {
                        return Result.err(prepared.error);
                    }
                    return Result.ok(undefined);
                });
                if (!vfsPrepared.ok) {
                    await markFailed(vfsPrepared.error);
                    continue;
                }

                // 步骤 4：边界内消息全量读在事务外（与旧 copy 的「读在事务外」形状一致），
                // 分批小事务写入；每批事务内用 tx 仓储复查，来源/占位中途被删则整体取消。
                const sourceRead = await repos.get(SqliteMessageRepository).listBySessionUpToSeq(sourceId, boundarySeq);
                if (sourceRead.kind === "failed") {
                    await markFailed(sourceRead.error);
                    continue;
                }
                if (sourceRead.kind !== "completed") {
                    const cleaned = await cancelPlaceholder();
                    if (!cleaned.ok) {
                        await markFailed(cleaned.error);
                    }
                    continue;
                }
                for (let offset = 0; offset < sourceRead.value.length; offset += COPY_BATCH_SIZE) {
                    const batch = sourceRead.value.slice(offset, offset + COPY_BATCH_SIZE).map((msg) => ({ ...msg, id: Random.uuid(), sessionId: placeholder.id }));
                    const batchTx = await this.transactional(async (self) => {
                        const alive = await self.sourceAliveVia(sourceId);
                        if (!alive.ok) {
                            return Result.err(alive.error);
                        }
                        if (alive.value) {
                            const copying = await self.placeholderCopyingVia(placeholder);
                            if (!copying.ok) {
                                return Result.err(copying.error);
                            }
                            if (copying.value) {
                                const seeded = await self.container.get("forkCopySeeder").seedMessages({ projectId: placeholder.projectId, targetSessionId: placeholder.id, messages: batch });
                                if (seeded.kind === "failed") {
                                    return Result.err(seeded.error);
                                }
                                // 取消哨兵：本链 seedMessages 未注入 hooks，中断分支不可达，命中即调用链被改动；
                                // 与旧形态同终端（写 failed 整体回滚，外层按占位标 failed 收口）。
                                if (seeded.kind !== "completed") {
                                    return Result.err(new AppError("INFRA_UNEXPECTED_ERROR", { detail: "copy batch seed interrupted" }));
                                }
                                return Result.ok(undefined);
                            }
                        }
                        // 复查发现来源/占位中途被删：写 err 整体回滚，终态同为占位标 failed。
                        const cancelled = new CopyCancelledError();
                        return Result.err(new AppError("INFRA_UNEXPECTED_ERROR", { detail: cancelled.message }, { cause: cancelled }));
                    });
                    if (!batchTx.ok) {
                        await markFailed(batchTx.error);
                        continue placeholderLoop;
                    }
                }

                // 步骤 5：复制完成，占位转普通会话。
                const finished = await this.transactional(async (self) => {
                    const updated = await self.container.get("repositoryManager").get(SessionRepository).update(placeholder.id, { copyStatus: null });
                    if (!updated.ok) {
                        return Result.err(updated.error);
                    }
                    return Result.ok(undefined);
                });
                if (!finished.ok) {
                    await markFailed(finished.error);
                    continue;
                }
            } catch (error) {
                const failure = ErrorGuards.unwrapTxDomainError(error) ?? new AppError("INFRA_UNEXPECTED_ERROR", { detail: error instanceof Error ? error.message : String(error) }, { cause: error });
                await markFailed(failure);
            }
        }
        return firstError == null ? Result.ok(undefined) : Result.err(firstError);
    }
}
