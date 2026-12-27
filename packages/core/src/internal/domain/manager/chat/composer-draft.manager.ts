/**
 * Composer 草稿管理器：草稿读写、批注 CRUD、chip 投影、回滚重置与订阅通知。
 *
 * 无草稿内存副本：只持有订阅者集合与按会话串行化的 Promise 队列，值每次直读
 * session kkv（`composerDraftRepository` 行）。队列只用于防止并发读改写互相覆盖
 * （打字连发 save 与批注 addAnnotate 交错导致 annotates 丢失），不是草稿缓存；
 * 链上一次失败不能卡死后续操作。
 *
 * 通知口径：只有批注增删改、清空草稿、回滚重置会广播（会话维度、不携带数据，
 * 界面收到后自己重新读）；只存文本不发信号——没有接收方，而且手机上每敲一个
 * 字都会存一次草稿。订阅者集合跨 install 换代保留（常驻内部行）。
 *
 * @module domain/manager/chat/composer-draft.manager
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { AnnotateDraft } from "@/api/model/chat/annotate-draft.schema.js";
import { AnnotateDraftSchema } from "@/api/model/chat/annotate-draft.schema.js";
import { type ComposerDraft, type ComposerDraftSaveInput } from "@/api/model/chat/composer-draft.schema.js";
import type { MessageAttachment } from "@/api/model/message/message-attachment.schema.js";
import type { NovelMasterChatMessage } from "@/api/model/message/message.js";
import { AttachmentXmlCodec } from "@/internal/domain/component/chat/attachment/attachment-xml-codec.js";
import { ChatMessageClassifier } from "@/internal/domain/component/message/chat-message.classifier.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";

/** 空草稿（kkv 缺行 / 全空时的读取结果）。 */
const EMPTY_DRAFT: ComposerDraft = { text: "", attachments: [], annotates: [] };

export class ComposerDraftManager extends BaseManager {
    protected readonly row = "composerDraftManager";

    private get composerDraftRepository() { return this.container.get("composerDraftRepository"); }

    /** 订阅者集合（会话维度变更信号；常驻行跨 install 换代保留）。 */
    private readonly listeners = new Set<(sessionId: string) => void>();
    /** 按会话串行化的写队列（防并发读改写互相覆盖；队列尾吞错，失败不卡后续）。 */
    private readonly queues = new Map<string, Promise<unknown>>();

    /** 把任务挂到该会话的队列尾；上一次失败不阻塞本次，队列空了顺手清 Map 项。 */
    private enqueue<T>(sessionId: string, task: () => Promise<T>): Promise<T> {
        const prev = this.queues.get(sessionId) ?? Promise.resolve();
        const run = prev.then(task, task);
        const tail = run.then(() => undefined, () => undefined);
        this.queues.set(sessionId, tail);
        void tail.then(() => {
            if (this.queues.get(sessionId) === tail) {
                this.queues.delete(sessionId);
            }
        });
        return run;
    }

    /** 广播会话维度的变更信号（不携带数据；界面收到后自己 get）。 */
    private notify(sessionId: string): void {
        for (const listener of this.listeners) {
            listener(sessionId);
        }
    }

    /** 读整份草稿；缺行 / 空 draft 返回空草稿。 */
    async get(sessionId: string): Promise<Result<ComposerDraft, AppError>> {
        return this.enqueue(sessionId, async () => {
            const found = await this.composerDraftRepository.query(sessionId);
            if (!found.ok) {
                return Result.err(found.error);
            }
            return Result.ok(found.value ?? { ...EMPTY_DRAFT, attachments: [], annotates: [] });
        });
    }

    /**
     * 保存正文/附件/确认区间，保留已有 annotates；写成功**不广播**（没有接收方，
     * 手机上每敲一个字都会存一次）。序列化为空（正文/附件/批注全空）时删键。
     */
    async save(sessionId: string, draft: ComposerDraftSaveInput): Promise<Result<void, AppError>> {
        return this.enqueue(sessionId, async () => {
            const current = await this.composerDraftRepository.query(sessionId);
            if (!current.ok) {
                return Result.err(current.error);
            }
            // tokenRanges 按入参原样（undefined 不写字段，[] 写空数组）；过滤非 attach 附件
            // 与坏区间是 serializeJson 的活，这里原样透传。
            return this.composerDraftRepository.save(sessionId, { text: draft.text, attachments: draft.attachments, tokenRanges: draft.tokenRanges, annotates: current.value?.annotates ?? [] });
        });
    }

    /** 追加一条批注（沿用旧 store 口径：允许同 path 多条、id 不去重）；写成功广播。 */
    async addAnnotate(sessionId: string, draft: AnnotateDraft): Promise<Result<void, AppError>> {
        return this.enqueue(sessionId, async () => {
            const current = await this.composerDraftRepository.query(sessionId);
            if (!current.ok) {
                return Result.err(current.error);
            }
            const saved = await this.composerDraftRepository.save(sessionId, { ...(current.value ?? { text: "", attachments: [] }), annotates: [...(current.value?.annotates ?? []), { ...draft }] });
            if (!saved.ok) {
                return Result.err(saved.error);
            }
            this.notify(sessionId);
            return Result.ok(undefined);
        });
    }

    /** 按 id 改批注的原文/说明；找不到 id 不写不广播。 */
    async updateAnnotate(sessionId: string, id: string, patch: Pick<AnnotateDraft, "userAnnotation"> & Partial<Pick<AnnotateDraft, "originalText">>): Promise<Result<void, AppError>> {
        return this.enqueue(sessionId, async () => {
            const current = await this.composerDraftRepository.query(sessionId);
            if (!current.ok) {
                return Result.err(current.error);
            }
            const annotates = current.value?.annotates ?? [];
            let changed = false;
            const next = annotates.map((d) => {
                if (d.id !== id) {
                    return d;
                }
                changed = true;
                return { ...d, originalText: patch.originalText ?? d.originalText, userAnnotation: patch.userAnnotation };
            });
            if (!changed) {
                return Result.ok(undefined);
            }
            const saved = await this.composerDraftRepository.save(sessionId, { ...(current.value ?? { text: "", attachments: [] }), annotates: next });
            if (!saved.ok) {
                return Result.err(saved.error);
            }
            this.notify(sessionId);
            return Result.ok(undefined);
        });
    }

    /** 按 id 删除批注；不存在不写不广播，删空也写（等价清行）并广播。 */
    async removeAnnotate(sessionId: string, id: string): Promise<Result<void, AppError>> {
        return this.enqueue(sessionId, async () => {
            const current = await this.composerDraftRepository.query(sessionId);
            if (!current.ok) {
                return Result.err(current.error);
            }
            const annotates = current.value?.annotates ?? [];
            const next = annotates.filter((d) => d.id !== id);
            if (next.length === annotates.length) {
                return Result.ok(undefined);
            }
            const saved = await this.composerDraftRepository.save(sessionId, { ...(current.value ?? { text: "", attachments: [] }), annotates: next });
            if (!saved.ok) {
                return Result.err(saved.error);
            }
            this.notify(sessionId);
            return Result.ok(undefined);
        });
    }

    /**
     * 按 path 投影 annotate 预览 chip（`source:user_ops` + `action:annotate`）。
     * 跳过历史消息批注伪 path（防御误写入），按 path 去重，每 path 一只。
     */
    async annotateChips(sessionId: string): Promise<Result<MessageAttachment[], AppError>> {
        const draft = await this.get(sessionId);
        if (!draft.ok) {
            return Result.err(draft.error);
        }
        const seen = new Set<string>();
        const chips: MessageAttachment[] = [];
        for (const d of draft.value.annotates) {
            if (AnnotateDraftSchema.isMessagePath(d.path) || seen.has(d.path)) {
                continue;
            }
            seen.add(d.path);
            chips.push({ name: d.path, source: "user_ops", type: "text", content: null, path: d.path, action: "annotate" });
        }
        return Result.ok(chips);
    }

    /** 清空整份草稿（发送成功 / 切换清空都走这里）并广播。 */
    async clear(sessionId: string): Promise<Result<void, AppError>> {
        return this.enqueue(sessionId, async () => {
            const cleared = await this.composerDraftRepository.clear(sessionId);
            if (!cleared.ok) {
                return Result.err(cleared.error);
            }
            this.notify(sessionId);
            return Result.ok(undefined);
        });
    }

    /**
     * 回滚后的草稿重置（旧「回滚 + 批注草稿处理」编排的收编落点）：
     * 消息符合撤销发送 → 把它的附件解析成批注追加回草稿（解出 0 条时草稿不动，
     * 与旧行为「纯文本 undo_send 不碰未发送批注」一致），保留现有正文/附件/区间；
     * 否则清空整份草稿。回滚失败时本方法不会被调用，草稿保持原样。
     */
    async resetAfterRollback(sessionId: string, message: NovelMasterChatMessage): Promise<Result<void, AppError>> {
        if (!ChatMessageClassifier.isUndoSendEligible(message)) {
            return this.clear(sessionId);
        }
        const drafts = AttachmentXmlCodec.decodeAnnotateDrafts(message.attachments);
        if (drafts.length === 0) {
            return Result.ok(undefined);
        }
        return this.enqueue(sessionId, async () => {
            const current = await this.composerDraftRepository.query(sessionId);
            if (!current.ok) {
                return Result.err(current.error);
            }
            const saved = await this.composerDraftRepository.save(sessionId, { ...(current.value ?? { text: "", attachments: [] }), annotates: [...(current.value?.annotates ?? []), ...drafts] });
            if (!saved.ok) {
                return Result.err(saved.error);
            }
            this.notify(sessionId);
            return Result.ok(undefined);
        });
    }

    /** 订阅草稿变更（sessionId 维度、不携带数据）；返回退订函数。 */
    subscribe(listener: (sessionId: string) => void): () => void {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    }
}
