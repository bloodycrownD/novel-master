/**
 * 会话异步复制（原闭包工厂 createSessionCopyOps 补成类 SessionCopyOps，登记内部行 sessionCopyOps）。
 *
 * 异步复制分两段：`SessionManager.copy` 校验来源后落一个 `copying` 占位会话（记来源 id 与 `MAX(seq)`
 * 边界），界面即刻可显示占位；随后由 {@link SessionCopyOps.run} 在后台分批搬运这一个占位，
 * 不长时间占用数据库。应用中断留下的 `copying` 占位不续做。
 *
 * @remarks **不**复制 `session_kkv_entry`；新会话侧 kkv 为空，首次拼装重建。
 * agent_config_json 直接复制源会话原始 JSON。composer_draft_json 维持现状不复制。
 *
 * @module domain/manager/chat/session-copy-machine
 */

import { Random } from "@/api/common/util/random.js";
import type { Session } from "@/api/model/session/session.js";
import type { ChatMessageData } from "@/api/model/chat/message.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { ErrorGuards } from "@/api/common/errors/error-guards.js";
import { LogFactory } from "@/api/common/log/log-factory.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import { SqliteMessageRepository } from "@/internal/domain/repository/chat/impl/sqlite-message.repository.js";
import { SessionFiles } from "@/internal/domain/manager/message-checkpoint/list-session-files.manager.js";

const log = LogFactory.create("session.service");

/** 异步复制每批事务的消息条数：小事务不给写锁长占库（spec §总体方案 A）。 */
const COPY_BATCH_SIZE = 200;

export class SessionCopyOps extends BaseManager {
    protected readonly row = "sessionCopyOps";

    /** 会话行（仓储行）：取占位、复查来源与占位是否还在用。 */
    private get sessionRepository() { return this.container.get("sessionRepository"); }

    /** 会话运行状态行（仓储行）；清占位残留时一并清掉。 */
    private get sessionRunStateRepository() { return this.container.get("sessionRunStateRepository"); }

    /** 消息行（按来源、边界读出待搬运的消息）。 */
    private get messageRepository() { return this.container.get("repositoryManager").get(SqliteMessageRepository, this.container.get("yieldFn")); }

    /** 清单个会话的数据（messages / session-fs / kkv / VFS 前缀 / workplace 会话 scope）。 */
    private get sessionDataPurge() { return this.container.get("sessionDataPurge"); }

    /** 整树拷贝管理器；把来源会话的 workplace 子树拷给占位。 */
    private get vfsTreeManager() { return this.container.get("vfsTreeManager"); }

    /** 复制播种器；给占位准备版本头、分批写入消息。 */
    private get forkCopySeeder() { return this.container.get("forkCopySeeder"); }

    /**
     * 清单个会话的数据（**不含** chat_session 行）：messages / session-fs / kkv /
     * run_state / VFS 前缀 / workplace 会话 scope。行缺失时各项都是按 id 的空操作。必须在事务内调。
     */
    private async purgeSessionData(session: Session): Promise<Result<void, AppError>> {
        // 公共五步清收口在内部行 sessionDataPurge（项目 purge 连带清会话用同一份）。
        const cleared = await this.sessionDataPurge.clear(session.projectId, session.id);
        if (!cleared.ok) {
            return Result.err(cleared.error);
        }
        // 同事务清 run_state 行：留着孤儿 starting/running 行会在重启水合时生成幽灵 interrupted 单元。
        // 放在五步之后：五步所触仓储均不读 session_run_state，同事务内调换等价。
        const stateDeleted = await this.sessionRunStateRepository.deleteBySession(session.id);
        if (!stateDeleted.ok) {
            return Result.err(stateDeleted.error);
        }
        return Result.ok(undefined);
    }

    /** 来源在用 = 行存在且未标记删除。事务外实例走根连接、事务内实例走事务连接。 */
    private async sourceAlive(sourceId: string): Promise<Result<boolean, AppError>> {
        const found = await this.sessionRepository.queryById(sourceId, { deleted: false });
        if (!found.ok) {
            return Result.err(found.error);
        }
        return Result.ok(found.value != null);
    }

    /** 占位就绪 = 行存在且仍在 copying（未被标记删除/硬删）。 */
    private async placeholderCopying(placeholder: Session): Promise<Result<boolean, AppError>> {
        const found = await this.sessionRepository.queryById(placeholder.id, { deleted: false });
        if (!found.ok) {
            return Result.err(found.error);
        }
        return Result.ok(found.value != null && found.value.copyStatus === "copying");
    }

    /** 占位用不下去了（来源已删）：清残留；行还在则标记删除，不算复制失败。 */
    private async cancelPlaceholder(placeholder: Session): Promise<Result<void, AppError>> {
        const purged = await this.transactional(async (self) => self.purgeSessionData(placeholder));
        if (!purged.ok) {
            return Result.err(purged.error);
        }
        const existing = await this.sessionRepository.queryById(placeholder.id);
        if (existing.ok && existing.value != null) {
            return this.sessionRepository.updateByIds([placeholder.id], { deletedAtMs: Date.now() }, { deleted: false }).then((marked) => marked.map(() => undefined));
        }
        return existing.ok ? Result.ok(undefined) : Result.err(existing.error);
    }

    /** 复制失败：占位标 `failed`（不自动重试）并记日志；标记本身也失败只记日志。产生的版本与 blob 留待手动「数据清理」回收。 */
    private async markFailed(sessionId: string, error: AppError): Promise<void> {
        log.warn("会话异步复制失败（占位标记为 failed，不自动重试）", { sessionId, error });
        const marked = await this.sessionRepository.updateById(sessionId, { copyStatus: "failed" });
        if (!marked.ok) {
            log.warn("复制失败态标记也失败", { sessionId, error: marked.error });
        }
    }

    /**
     * 后台搬运一个刚落库的 `copying` 占位。来源或占位中途被删则取消并清残留；失败把占位标 `failed`
     * 并返回错误。每批事务内复查来源与占位——事务回调里不能用根连接（tdbc mutex 不可重入），
     * 复查一律走事务内实例。
     */
    async run(sessionId: string): Promise<Result<void, AppError>> {
        try {
            return await this.runPlaceholder(sessionId);
        } catch (error) {
            const failure = ErrorGuards.unwrapTxDomainError(error) ?? new AppError("INFRA_UNEXPECTED_ERROR", { detail: error instanceof Error ? error.message : String(error) }, { cause: error });
            await this.markFailed(sessionId, failure);
            return Result.err(failure);
        }
    }

    private async runPlaceholder(sessionId: string): Promise<Result<void, AppError>> {
        const found = await this.sessionRepository.queryById(sessionId, { deleted: false });
        if (found.ok && found.value != null && found.value.copyStatus === "copying") {
            const placeholder = found.value;
            if (placeholder.copySourceSessionId != null) {
                const copied = await this.copyPlaceholder(placeholder, placeholder.copySourceSessionId);
                if (copied.ok && copied.value) {
                    return Result.ok(undefined);
                }
                if (copied.ok) {
                    return this.cancelPlaceholder(placeholder);
                }
                return Result.err(copied.error);
            }
            return this.cancelPlaceholder(placeholder);
        }
        return found.ok ? Result.ok(undefined) : Result.err(found.error);
    }

    /**
     * 搬运占位。返回 false 表示来源或占位中途不在了（调用方取消占位）；失败时自己标 `failed`
     * 再交回错误。
     */
    private async copyPlaceholder(placeholder: Session, sourceId: string): Promise<Result<boolean, AppError>> {
        // 步骤 1：来源不在用 / 占位行已不在 copying → 取消占位。
        const sourceAlive = await this.sourceAlive(sourceId);
        if (!sourceAlive.ok) {
            await this.markFailed(placeholder.id, sourceAlive.error);
            return Result.err(sourceAlive.error);
        }
        if (sourceAlive.value) {
            const placeholderCopying = await this.placeholderCopying(placeholder);
            if (!placeholderCopying.ok) {
                await this.markFailed(placeholder.id, placeholderCopying.error);
                return Result.err(placeholderCopying.error);
            }
            return placeholderCopying.value ? this.copyReadyPlaceholder(placeholder, sourceId) : Result.ok(false);
        }
        return Result.ok(false);
    }

    /** 步骤 2 到 4：清占位残留、拷 VFS 树并准备版本头、按边界读出消息准备分批写入。 */
    private async copyReadyPlaceholder(placeholder: Session, sourceId: string): Promise<Result<boolean, AppError>> {
        // 步骤 2：清占位残留（一律按 id，行已不存在时是空操作）。
        const purged = await this.transactional(async (self) => self.purgeSessionData(placeholder));
        if (!purged.ok) {
            await this.markFailed(placeholder.id, purged.error);
            return Result.err(purged.error);
        }
        // 步骤 3：VFS 树复制 + revision + workplace scope，会话级一次性。
        const vfsPrepared = await this.transactional(async (self) => {
            // 统一路径模型：workplace 子树前缀复制（会话 meta/ 不复制、不进 record）。
            const vfsCopied = await self.vfsTreeManager.copy({ from: SessionFilesManager.workplaceRoot(placeholder.projectId, sourceId), to: SessionFilesManager.workplaceRoot(placeholder.projectId, placeholder.id) });
            if (!vfsCopied.ok) {
                return Result.err(vfsCopied.error);
            }
            return self.forkCopySeeder.prepareTarget({ projectId: placeholder.projectId, sourceSessionId: sourceId, targetSessionId: placeholder.id });
        });
        if (!vfsPrepared.ok) {
            await this.markFailed(placeholder.id, vfsPrepared.error);
            return Result.err(vfsPrepared.error);
        }
        // 步骤 4：边界内消息全量读在事务外，分批小事务写入。
        const sourceRead = await this.messageRepository.listBySessionUpToSeq(sourceId, placeholder.copySourceSeq ?? 0);
        if (sourceRead.kind === "completed") {
            return this.seedPlaceholder(
                placeholder,
                sourceId,
                sourceRead.value,
            );
        }
        if (sourceRead.kind === "failed") {
            await this.markFailed(placeholder.id, sourceRead.error);
            return Result.err(sourceRead.error);
        }
        return Result.ok(false);
    }

    /** 每批一个小事务写入，批内复查来源与占位；全部写完把占位转成普通会话。 */
    private async seedPlaceholder(placeholder: Session, sourceId: string, messages: readonly ChatMessageData[]): Promise<Result<boolean, AppError>> {
        for (let offset = 0; offset < messages.length; offset += COPY_BATCH_SIZE) {
            const batch = messages.slice(offset, offset + COPY_BATCH_SIZE).map((msg) => ({ ...msg, id: Random.uuid(), sessionId: placeholder.id }));
            const batchTx = await this.transactional(async (self) => {
                const alive = await self.sourceAlive(sourceId);
                const copying = alive.ok && alive.value ? await self.placeholderCopying(placeholder) : Result.ok(false);
                if (!copying.ok) {
                    return Result.err(copying.error);
                }
                if (!copying.value) {
                    // 复查发现来源/占位中途被删：写 err 整体回滚。
                    return Result.err(new AppError("INFRA_UNEXPECTED_ERROR", { detail: "copy cancelled: source or placeholder removed mid-copy" }));
                }
                const seeded = await self.forkCopySeeder.seedMessages({ projectId: placeholder.projectId, targetSessionId: placeholder.id, messages: batch });
                if (seeded.kind !== "completed") {
                    return Result.err(seeded.kind === "failed" ? seeded.error : new AppError("INFRA_UNEXPECTED_ERROR", { detail: "copy batch seed interrupted" }));
                }
                return Result.ok(undefined);
            });
            if (!batchTx.ok) {
                await this.markFailed(placeholder.id, batchTx.error);
                return Result.err(batchTx.error);
            }
        }
        // 步骤 5：复制完成，占位转普通会话。
        const finished = await this.sessionRepository.updateById(placeholder.id, { copyStatus: null });
        if (!finished.ok) {
            await this.markFailed(placeholder.id, finished.error);
            return Result.err(finished.error);
        }
        return Result.ok(true);
    }
}
