/**
 * 消息管理器：消息 CRUD / 分叉 / 区间隐藏 / 置位 / 截断的编排宿主。
 *
 * 对外经 messageRuntimeService 门面（DefaultMessageRuntimeService）逐方法转调；
 * 内部消费方经本地结构化切片或直接注入本管理器。列表读由仓储出存储行，行解析
 * （每行一次 JSON.parse）在这里按片进行。
 *
 * @module domain/manager/message/message.manager
 */

import { Random } from "@/api/common/util/random.js";
import { NovelMasterChatMessage } from "@/api/model/message/message.js";

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { LogFactory } from "@/api/common/log/log-factory.js";
import { SESSION_KKV_DOMAIN_FILE_CACHE } from "@/api/model/session-kkv/session-kkv-domains.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import type { SetMessageFloorResult } from "@/api/model/message/message-floor.js";
import type { MessageQuery } from "@/api/model/message/message-query.js";
import type { MessageChanges } from "@/api/model/message/message-changes.js";

const log = LogFactory.create("message.manager");

/**
 * Message manager with monotonic `seq` and fork support.
 */
export class MessageManager extends BaseManager {
    protected readonly row = "messageManager";

    private get messageRepository() { return this.container.get("messageRepository"); }
    private get sessionRepository() { return this.container.get("sessionRepository"); }
    private get modelManager() { return this.container.get("modelManager"); }
    private get sessionKkv() { return this.container.get("sessionKkv"); }

    queryByParams(params: MessageQuery): Promise<Result<NovelMasterChatMessage[], AppError>> {
        return this.messageRepository.queryByParams(params);
    }

    queryById(id: string): Promise<Result<NovelMasterChatMessage | null, AppError>> {
        return this.messageRepository.queryById(id);
    }

    async append(sessionId: string, message: NovelMasterChatMessage): Promise<Result<NovelMasterChatMessage, AppError>> {
        const foundSession = await this.sessionRepository.queryById(sessionId);
        if (!foundSession.ok) {
            return Result.err(foundSession.error);
        }
        if (foundSession.value == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${sessionId}`, kind: "session", id: sessionId }));
        }
        const createdAtMs = Date.now();
        let vendorModelId: string | null = null;
        if (message.role === "assistant") {
            const model = await this.modelManager.queryBySession(sessionId);
            if (!model.ok) {
                return Result.err(model.error);
            }
            vendorModelId = model.value.vendorModelId;
        }
        // 序号在写事务内读最后一条再插入：事务拿到同一连接（SQLite 单写者），读到的序号不会被并发插队。
        // 事务内必须经回调给的实例取仓储（绑事务连接）：用事务外实例会去抢同一把锁而死锁（tdbc 驱动 mutex 语义），与 delete() 同款写法。
        const appended = await this.transactional(async (self) => {
            const last = await self.messageRepository.queryLastBySession(sessionId);
            if (!last.ok) {
                return Result.err(last.error);
            }
            // New messages are visible by default；管理器补齐的列无条件覆盖入参里的同名字段。
            const stored = NovelMasterChatMessage.builder()
                .id(Random.uuid())
                .sessionId(sessionId)
                .seq((last.value?.seq ?? 0) + 1)
                .role(message.role)
                .content(message.content)
                .modelName(vendorModelId)
                .createdAtMs(createdAtMs)
                .hidden(false)
                .attachments(message.attachments)
                .usage(message.usage)
                .extra(message.extra)
                // 新消息没带快照截断点，就沿用上一条的（工作区从那以后没变）。
                .snapshotVersion(message.snapshotVersion ?? last.value?.snapshotVersion ?? null)
                .build();
            const inserted = await self.messageRepository.insert(stored);
            if (!inserted.ok) {
                return Result.err(inserted.error);
            }
            const touched = await self.sessionRepository.updateById(sessionId, { updatedAtMs: createdAtMs });
            if (!touched.ok) {
                return Result.err(touched.error);
            }
            return Result.ok(stored);
        });
        if (!appended.ok) {
            return Result.err(appended.error);
        }
        return Result.ok(appended.value);
    }

    /** 删一条消息；消息不存在报 CHAT_NOT_FOUND。 */
    async delete(id: string): Promise<Result<void, AppError>> {
        const removed = await this.messageRepository.deleteByParams({ id });
        if (!removed.ok) {
            return Result.err(removed.error);
        }
        if (removed.value === 0) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `message not found: ${id}`, kind: "message", id, messageId: id }));
        }
        return Result.ok(undefined);
    }

    /** 删掉某个会话里从 fromSeq 起（含）往后的全部消息；返回删掉的行数。 */
    async deleteFrom(sessionId: string, fromSeq: number): Promise<Result<number, AppError>> {
        return this.messageRepository.deleteByParams({ sessionId, fromSeq });
    }

    /** 更新一条消息（给了的字段才改）；改到行之后刷新会话的更新时间。 */
    async updateByParams(sessionId: string, id: string, changes: MessageChanges): Promise<Result<boolean, AppError>> {
        const updated = await this.messageRepository.updateByParams(id, changes);
        if (!updated.ok) {
            return Result.err(updated.error);
        }
        if (updated.value) {
            const touched = await this.sessionRepository.updateById(sessionId, { updatedAtMs: Date.now() });
            if (!touched.ok) {
                return Result.err(touched.error);
            }
        }
        return Result.ok(updated.value);
    }


    async updateHiddenRange(sessionId: string, fromSeq: number, toSeq: number, hidden: boolean): Promise<Result<number, AppError>> {
        const updated = await this.messageRepository.updateHiddenBySeqRange(sessionId, { fromSeq, toSeq, hidden });
        if (!updated.ok) {
            return Result.err(updated.error);
        }
        return Result.ok(updated.value);
    }

    /** 置位楼层：锚点之前 hide、锚点起 show；两次隐藏更新放同一个数据库事务，提交后清该会话的 file_cache（缓存清不掉只记日志，不影响成功）。 */
    async setMessageFloor(sessionId: string, messageId: string): Promise<Result<SetMessageFloorResult, AppError>> {
        const anchorResult = await this.messageRepository.queryById(messageId);
        if (!anchorResult.ok) {
            return Result.err(anchorResult.error);
        }
        const anchor = anchorResult.value;
        // 锚点必须存在且归属本会话：queryById 全局按 id 查，跨会话 id 会拿他会话的 seq 对本会话执行 hide/show。
        if (anchor == null || anchor.sessionId !== sessionId) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `message not found: ${messageId}`, kind: "message", id: messageId, sessionId, messageId }));
        }
        if (anchor.role !== "user") {
            return Result.err(new AppError("CHAT_INVALID_ARGUMENT", { detail: `set-floor anchor role must be user, got: ${anchor.role}` }));
        }
        // 读路径不全量读（大会话连解压秒级）：MAX(seq) 取尾部一条（含 hidden，按 seq 最大）。
        const tailRead = await this.messageRepository.queryByParams({ sessionId, limit: 1, descending: true });
        if (!tailRead.ok) {
            return Result.err(tailRead.error);
        }
        const sessionMaxSeq = tailRead.value[0]?.seq ?? 0;
        const hidePrefix = anchor.seq > 1 ? { fromSeq: 1 as const, toSeq: anchor.seq - 1 } : null;
        const showSuffix = anchor.seq <= sessionMaxSeq ? { fromSeq: anchor.seq, toSeq: sessionMaxSeq } : null;
        // 两次隐藏更新放同一个数据库事务，不再走「协调写 + 每步反向补偿」：往下挪置位遇清缓存失败时，
        // 「显示后缀」的反向补偿会把后缀全部隐藏，整个会话一条可见消息都不剩；隐藏更新本身由事务兜住。
        const written = await this.transactional(async (self) => {
            let hiddenCount = 0;
            let shownCount = 0;
            if (hidePrefix != null) {
                const hidden = await self.updateHiddenRange(sessionId, hidePrefix.fromSeq, hidePrefix.toSeq, true);
                if (!hidden.ok) {
                    return Result.err(hidden.error);
                }
                hiddenCount = hidden.value;
            }
            if (showSuffix != null) {
                const shown = await self.updateHiddenRange(sessionId, showSuffix.fromSeq, showSuffix.toSeq, false);
                if (!shown.ok) {
                    return Result.err(shown.error);
                }
                shownCount = shown.value;
            }
            return Result.ok({ hiddenCount, shownCount });
        });
        if (!written.ok) {
            return Result.err(written.error);
        }
        const cleared = await this.sessionKkv.clearDomain(sessionId, SESSION_KKV_DOMAIN_FILE_CACHE);
        if (!cleared.ok) {
            log.warn("set-floor 提交后清 file_cache 失败（缓存多读一次盘，不影响置位结果）", { sessionId, detail: cleared.error.message });
        }
        return Result.ok(written.value);
    }
}
