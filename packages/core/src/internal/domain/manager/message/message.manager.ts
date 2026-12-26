/**
 * 消息管理器：消息 CRUD / 分叉 / 区间隐藏 / 截断的编排宿主。
 *
 * 对外经 messageRuntimeService 门面（DefaultMessageRuntimeService）逐方法转调；
 * 内部消费方经本地结构化切片或直接注入本管理器。列表读由仓储出存储行，行解析
 * （每行一次 JSON.parse）在这里按片进行。
 *
 * @module domain/manager/message/message.manager
 */

import { Random } from "@/api/common/util/random.js";
import type { MessageContent } from "@/api/model/message/content-block.js";
import { NovelMasterChatMessage, type StoredNovelMasterChatMessage } from "@/api/model/message/message.js";
import type { MessageExtra } from "@/api/model/message/message-extra.js";
import { ChatMessageClassifier } from "@/internal/domain/component/message/chat-message.classifier.js";
import type { Session } from "@/api/model/session/session.js";

import { SESSION_KKV_DOMAIN_USAGE_STATS, USAGE_STATS_TOOL_USE_COUNT_KEY } from "@/api/model/session-kkv/session-kkv-domains.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import type { MessageUsage } from "@/api/model/message/message-usage.js";
import { SessionApiPromptTokenEntry } from "@/internal/domain/repository/tokenizer/impl/session-api-prompt-token-store.repository.js";
import { LogFactory } from "@/api/common/log/log-factory.js";
import type { MessageQuery } from "@/api/model/message/message-query.js";
import type { MessageChanges } from "@/internal/domain/repository/message/port/message.port.js";

const log = LogFactory.create("chat.message");

/** {@link MessageManager.complete} 的收口列：给了才写。 */
export type MessageCompleteChanges = {
    content?: MessageContent;
    usage?: MessageUsage;
    extra?: MessageExtra;
};

/** 助手消息从会话解析出的协议与厂商模型 id。 */
type AssistantModelSnapshot = {
    readonly provider: string;
    readonly modelName: string;
};

/**
 * Message manager with monotonic `seq` and fork support.
 */
export class MessageManager extends BaseManager {
    protected readonly row = "messageManager";

    private get messageRepository() { return this.container.get("messageRepository"); }
    private get sessionRepository() { return this.container.get("sessionRepository"); }
    private get messageCheckpointRepository() { return this.container.get("messageCheckpointRepository"); }
    private get messageDeletionChain() { return this.container.get("messageDeletionChain"); }
    private get messageForkOps() { return this.container.get("messageForkOps"); }
    private get truncateTailManager() { return this.container.get("truncateTailManager"); }
    private get sessionKkv() { return this.container.get("sessionKkv"); }
    private get agentRunShared() { return this.container.get("agentRunShared"); }
    // nm-style: keep-public — 依赖取值属性按 nm-tmp-rule 3.11 统一写法，单点使用也照写。
    private get modelRepository() { return this.container.get("modelRepository"); }
    // nm-style: keep-public — 依赖取值属性按 nm-tmp-rule 3.11 统一写法，单点使用也照写。
    private get providerManager() { return this.container.get("providerManager"); }

    /**
     * 助手消息的来源快照：按会话 agentConfig 解析定义（项目层优先、其次全局层），
     * 再走 run 的模型解析链（智能体 pin 优先、其次会话 modelId；工作区默认模型不参与），
     * 最后取已保存模型的协议（provider 列）与 vendorModelId（model_name 列）。
     * 解析不到（未配模型 / 旧会话无 agentConfig 等）返回 null，由调用方落空列。
     */
    private async resolveAssistantModelSnapshot(session: Session): Promise<AssistantModelSnapshot | null> {
        const definition = await this.agentRunShared.resolveDefinitionForSession(session.projectId, session.id);
        // nm-style: keep-branch — 解析链多步任一步失败都回落 null（不阻断消息落库），保持从上往下读。
        if (!definition.ok) {
            return null;
        }
        const modelId = await this.agentRunShared.resolveApplicationModelIdForRun(definition.value.definition, session.id);
        // nm-style: keep-branch — 解析链多步任一步失败都回落 null（不阻断消息落库），保持从上往下读。
        if (!modelId.ok) {
            return null;
        }
        const savedModel = await this.modelRepository.queryById({ id: modelId.value.savedModelId });
        // nm-style: keep-branch — 解析链多步任一步失败都回落 null（不阻断消息落库），保持从上往下读。
        if (!savedModel.ok || savedModel.value == null) {
            return null;
        }
        const provider = await this.providerManager.queryById(savedModel.value.providerId);
        // nm-style: keep-branch — 解析链多步任一步失败都回落 null（不阻断消息落库），保持从上往下读。
        if (!provider.ok || provider.value == null) {
            return null;
        }
        return { provider: provider.value.protocol, modelName: savedModel.value.vendorModelId };
    }

    /**
     * 失效该会话的 API prompt 占用（进程内热层 + session KKV 行双删）。
     *
     * 走内部行 sessionKkv（无状态、只是仓储包装），与 message-transcript-effects /
     * run-compaction 的失效口径一致。所有调用点
     * 都在 `conn.transaction` 块外，KKV 删除已 await（失败只吞 warn，不冒泡）。
     */
    private async invalidatePromptTokens(sessionId: string): Promise<void> {
        await SessionApiPromptTokenEntry.invalidate(this.sessionKkv, sessionId);
    }

    /**
     * 失效该会话的工具调用数缓存（usage_stats.toolUseCount，纯加速数据：
     * 失败只影响下次读数现算，best-effort 不冒泡）。
     *
     * 失效口径（见 session-kkv-domains 的 usage_stats 域注释）：新增含
     * tool_use 的消息 / 编辑 / 删除 / 回滚截断。可见性变化（updateHiddenRange）
     * 不失效——计数含 hidden 行，可见性变化不改计数。纯文本追加不失效（不触发无谓重算）。
     *
     * 失效写法是**哨兵空串**而非 delete：读口
     * 「现算回填」与失效存在竞态——SELECT 快照与回填 set 之间隔数百毫秒
     * 解压循环，delete 先落、陈旧 set 后写会让失效被覆盖且不自愈；哨兵让
     * 读口回填前能复核「原值是否仍等于 miss 时所见」，不等即放弃回填。
     */
    private async invalidateToolUseCount(sessionId: string): Promise<void> {
        try {
            const saved = await this.sessionKkv.set(sessionId, SESSION_KKV_DOMAIN_USAGE_STATS, USAGE_STATS_TOOL_USE_COUNT_KEY, "");
            if (!saved.ok) {
                log.warn(`工具调用数缓存失效失败（下次读数将现算）：${saved.error instanceof Error ? saved.error.message : String(saved.error)}`);
            }
        } catch (error) {
            log.warn(`工具调用数缓存失效失败（下次读数将现算）：${error instanceof Error ? error.message : String(error)}`);
        }
    }

    queryByParams(params: MessageQuery): Promise<Result<StoredNovelMasterChatMessage[], AppError>> {
        return this.messageRepository.queryByParams(params);
    }

    queryById(id: string): Promise<Result<StoredNovelMasterChatMessage | null, AppError>> {
        return this.messageRepository.queryById(id);
    }

    async append(sessionId: string, message: NovelMasterChatMessage): Promise<Result<StoredNovelMasterChatMessage, AppError>> {
        const foundSession = await this.sessionRepository.queryById(sessionId);
        if (!foundSession.ok) {
            return Result.err(foundSession.error);
        }
        if (foundSession.value == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${sessionId}`, kind: "session", id: sessionId }));
        }
        const maxSeq = await this.messageRepository.maxSeqBySession(sessionId);
        if (!maxSeq.ok) {
            return Result.err(maxSeq.error);
        }
        const seq = maxSeq.value + 1;
        const createdAtMs = Date.now();
        const snapshot = message.role === "assistant" ? await this.resolveAssistantModelSnapshot(foundSession.value) : null;
        // New messages are visible by default；管理器补齐的列无条件覆盖入参里的同名字段。
        const stored = NovelMasterChatMessage.builder().id(Random.uuid()).sessionId(sessionId).seq(seq).role(message.role).content(message.content).provider(snapshot?.provider ?? null).modelName(snapshot?.modelName ?? null).createdAtMs(createdAtMs).hidden(false)
            .attachments(message.attachments?.length ? message.attachments : undefined).usage(message.usage).extra(message.extra).build() as StoredNovelMasterChatMessage;
        // 事务内必须经回调给的实例取仓储（绑事务连接）：在事务持有连接互斥锁期间
        // 用事务外实例会去抢同一把锁而死锁（tdbc 驱动 mutex 语义），与 delete() 同款写法。
        const appended = await this.transactional(async (self) => {
            const inserted = await self.messageRepository.insert(stored);
            if (!inserted.ok) {
                return Result.err(inserted.error);
            }
            const touched = await self.sessionRepository.updateById(sessionId, { updatedAtMs: createdAtMs });
            if (!touched.ok) {
                return Result.err(touched.error);
            }
            return Result.ok(undefined);
        });
        if (!appended.ok) { return Result.err(appended.error); }
        // 消息「增」不再失效 API 占用（统计优先口径）：
        // 纯追加由读口的「基线 + anchorSeq 之后追加消息的增量估算」覆盖（metric
        // 同款），失效反而会让 run 起步的压缩评估与 chip 首帧跌回估算档（评估
        // 已 preferEstimate 廉价即回，真正多付的是 UI 刷新路径的后台精确计数）。
        // 删除/改写/隐藏类路径（delete/updateContent/updateHiddenRange/
        // truncateAfter）的失效保留——增量表达不了内容消失。
        // 工具调用数缓存：仅含 tool_use 块的追加失效（run 的工具步在此失效、
        // 纯文本追加不动缓存——避免 run 内每步无谓重算）。
        const hasToolUse = ChatMessageClassifier.toolUseCount(stored) > 0;
        if (stored.role === "assistant" && hasToolUse) {
            await this.invalidateToolUseCount(sessionId);
        }
        return Result.ok(stored);
    }

    /**
     * 流式 assistant 插行：和 {@link append} 同款前置校验、解析、发号与 id，
     * 事务内只 insert + touch 会话 updated_at_ms。
     */
    async begin(sessionId: string, message: NovelMasterChatMessage): Promise<Result<StoredNovelMasterChatMessage, AppError>> {
        const foundSession = await this.sessionRepository.queryById(sessionId);
        if (!foundSession.ok) {
            return Result.err(foundSession.error);
        }
        if (foundSession.value == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${sessionId}`, kind: "session", id: sessionId }));
        }
        const maxSeq = await this.messageRepository.maxSeqBySession(sessionId);
        if (!maxSeq.ok) {
            return Result.err(maxSeq.error);
        }
        const createdAtMs = Date.now();
        const snapshot = message.role === "assistant" ? await this.resolveAssistantModelSnapshot(foundSession.value) : null;
        const stored = NovelMasterChatMessage.builder().id(Random.uuid()).sessionId(sessionId).seq(maxSeq.value + 1).role(message.role).content(message.content).provider(snapshot?.provider ?? null).modelName(snapshot?.modelName ?? null).createdAtMs(createdAtMs).hidden(false)
            .attachments(message.attachments?.length ? message.attachments : undefined).usage(message.usage).extra(message.extra).build() as StoredNovelMasterChatMessage;
        const inserted = await this.transactional(async (self) => {
            const result = await self.messageRepository.insert(stored);
            if (!result.ok) {
                return Result.err(result.error);
            }
            const touched = await self.sessionRepository.updateById(sessionId, { updatedAtMs: createdAtMs });
            if (!touched.ok) {
                return Result.err(touched.error);
            }
            return Result.ok(undefined);
        });
        if (!inserted.ok) {
            return Result.err(inserted.error);
        }
        return Result.ok(stored);
    }

    /** 一步步收口：写最终内容 / 用量 / 来源，返回是否改到行；助手行同步管理员从会话算出的来源快照。 */
    async complete(messageId: string, changes: MessageCompleteChanges): Promise<Result<boolean, AppError>> {
        const found = await this.messageRepository.queryById(messageId);
        if (!found.ok) {
            return Result.err(found.error);
        }
        const existingBefore = found.value;
        // nm-style: keep-branch — 行不存在直接返回 false；存在时收口主体较长，保持在主线外短路。
        if (existingBefore == null) {
            return Result.ok(false);
        }
        let snapshot: AssistantModelSnapshot | null = null;
        if (existingBefore.role === "assistant") {
            const foundSession = await this.sessionRepository.queryById(existingBefore.sessionId);
            if (!foundSession.ok) {
                return Result.err(foundSession.error);
            }
            if (foundSession.value != null) {
                snapshot = await this.resolveAssistantModelSnapshot(foundSession.value);
            }
        }
        let invalidatedSessionId: string | null = null;
        let shouldInvalidateToolUseCount = false;
        const completed = await this.transactional(async (self) => {
            const foundInTx = await self.messageRepository.queryById(messageId);
            if (!foundInTx.ok) {
                return Result.err(foundInTx.error);
            }
            const existing = foundInTx.value;
            if (existing != null) {
                const row: MessageChanges = {
                    ...(changes.content !== undefined ? { content: changes.content } : {}),
                    ...(changes.usage !== undefined ? { usage: changes.usage } : {}),
                    ...(changes.extra !== undefined ? { extra: changes.extra } : {}),
                    ...(existing.role === "assistant" ? { provider: snapshot?.provider ?? null, modelName: snapshot?.modelName ?? null } : {}),
                };
                const updated = await self.messageRepository.updateByParams(messageId, row);
                if (!updated.ok) {
                    return Result.err(updated.error);
                }
                if (!updated.value) {
                    return Result.ok(false);
                }
                const merged = NovelMasterChatMessage.builder().merge(existing).content(changes.content).usage(changes.usage).extra(changes.extra).build();
                const touched = await self.sessionRepository.updateById(existing.sessionId, { updatedAtMs: Date.now() });
                if (!touched.ok) {
                    return Result.err(touched.error);
                }
                invalidatedSessionId = existing.sessionId;
                shouldInvalidateToolUseCount = existing.role === "assistant" && ChatMessageClassifier.toolUseCount(merged) > 0;
                return Result.ok(true);
            }
            return Result.ok(false);
        });
        if (!completed.ok) {
            return Result.err(completed.error);
        }
        if (completed.value && invalidatedSessionId != null && shouldInvalidateToolUseCount) {
            await this.invalidateToolUseCount(invalidatedSessionId);
        }
        return Result.ok(completed.value);
    }

    /** 流式过程中的内容更新：直接转仓储，不失效缓存（半截内容不是改写历史）。 */
    updateByParams(id: string, changes: MessageChanges): Promise<Result<boolean, AppError>> {
        return this.messageRepository.updateByParams(id, changes);
    }

    async delete(id: string): Promise<Result<void, AppError>> {
        const foundMessage = await this.messageRepository.queryById(id);
        if (!foundMessage.ok) {
            return Result.err(foundMessage.error);
        }
        const message = foundMessage.value;
        if (message == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `message not found: ${id}`, kind: "message", id, messageId: id }));
        }

        const foundSession = await this.sessionRepository.queryById(message.sessionId);
        if (!foundSession.ok) {
            return Result.err(foundSession.error);
        }
        const session = foundSession.value;
        if (session == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${message.sessionId}`, kind: "session", id: message.sessionId }));
        }

        const deleted = await this.transactional(async (self) => self.messageDeletionChain.delete({ sessionId: message.sessionId, messageId: id }));
        if (!deleted.ok) { return deleted; }
        await this.invalidatePromptTokens(message.sessionId);
        await this.invalidateToolUseCount(message.sessionId);
        return Result.ok(undefined);
    }

    async updateContent(messageId: string, content: MessageContent): Promise<Result<StoredNovelMasterChatMessage, AppError>> {
        // 序列化与压缩编码下沉到 repository（port 签名为 MessageContent 对象）；
        // 单条 UPDATE 自身原子，没改到行即消息不存在。
        const updated = await this.messageRepository.updateByParams(messageId, { content });
        if (!updated.ok) {
            return Result.err(updated.error);
        }
        if (!updated.value) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `message not found: ${messageId}`, kind: "message", id: messageId, messageId }));
        }
        const updatedMessage = await this.queryById(messageId);
        if (!updatedMessage.ok) { return Result.err(updatedMessage.error); }
        if (updatedMessage.value == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `message not found: ${messageId}`, kind: "message", id: messageId, messageId }));
        }
        await this.invalidatePromptTokens(updatedMessage.value.sessionId);
        await this.invalidateToolUseCount(updatedMessage.value.sessionId);
        return Result.ok(updatedMessage.value);
    }

    fork(sessionId: string, upToMessageId: string): Promise<Result<Session, AppError>> {
        return this.messageForkOps.fork({ sessionId, upToMessageId });
    }

    async updateHiddenRange(sessionId: string, fromSeq: number, toSeq: number, hidden: boolean): Promise<Result<number, AppError>> {
        const foundSession = await this.sessionRepository.queryById(sessionId);
        if (!foundSession.ok) {
            return Result.err(foundSession.error);
        }
        if (foundSession.value == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${sessionId}`, kind: "session", id: sessionId }));
        }
        const updated = await this.messageRepository.updateHiddenBySeqRange(sessionId, { fromSeq, toSeq, hidden, prevHidden: !hidden });
        if (!updated.ok) {
            return Result.err(updated.error);
        }
        if (updated.value > 0) {
            await this.invalidatePromptTokens(sessionId);
        }
        return Result.ok(updated.value);
    }

    async truncateAfter(sessionId: string, afterMessageId: string | null): Promise<Result<void, AppError>> {
        const foundSession = await this.sessionRepository.queryById(sessionId);
        if (!foundSession.ok) {
            return Result.err(foundSession.error);
        }
        if (foundSession.value == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${sessionId}`, kind: "session", id: sessionId }));
        }

        if (afterMessageId == null) {
            // anchor 为 null → 清空整 session。读留在写事务内：读到编号集合之后新 append 的
            // 消息会被 deleteByParams 删掉、但它的 checkpoint 不在集合里 ⇒ 孤儿 checkpoint。
            // 产出的编号就是要删的写集合，按「产出写集合的读必须留在事务内」处理。
            const cleared = await this.transactional(async (self) => {
                const listed = await self.messageRepository.queryByParams({ sessionId });
                if (!listed.ok) {
                    return Result.err(listed.error);
                }
                const ids = listed.value.map((message) => message.id);
                if (ids.length > 0) {
                    const checkpointsDeleted = await self.messageCheckpointRepository.deleteByParams({ sessionId, messageIds: ids });
                    if (!checkpointsDeleted.ok) {
                        return Result.err(checkpointsDeleted.error);
                    }
                }
                const deleted = await self.messageRepository.deleteByParams({ sessionId });
                if (!deleted.ok) {
                    return Result.err(deleted.error);
                }
                return Result.ok(undefined);
            });
            if (!cleared.ok) { return cleared; }
            await this.invalidatePromptTokens(sessionId);
            await this.invalidateToolUseCount(sessionId);
            return Result.ok(undefined);
        }

        const foundAnchor = await this.messageRepository.queryById(afterMessageId);
        if (!foundAnchor.ok) {
            return Result.err(foundAnchor.error);
        }
        const anchor = foundAnchor.value;
        if (anchor == null || anchor.sessionId !== sessionId) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `message not found: ${afterMessageId}`, kind: "message", id: afterMessageId, sessionId, messageId: afterMessageId }));
        }

        // tail 截断核心与回滚 / 批量删共用 `TruncateTailManager.truncate`：删除链、backfill
        // 游标、Composer 状态条域的清理只有一份实现（读也一并留在事务内，产出写集合）。
        // 版本行回收交删锚点链提交后的清理安排，截断本身不做。
        const truncated = await this.transactional(async (self) => {
            const truncation = await self.truncateTailManager.truncate({ sessionId, afterSeq: anchor.seq });
            if (!truncation.ok) {
                return Result.err(truncation.error);
            }
            return Result.ok(undefined);
        });
        if (!truncated.ok) { return truncated; }
        await this.invalidatePromptTokens(sessionId);
        await this.invalidateToolUseCount(sessionId);
        return Result.ok(undefined);
    }
}
