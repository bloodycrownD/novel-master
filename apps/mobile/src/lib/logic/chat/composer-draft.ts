/**
 * Chat composer drafts keyed by session。
 * 内存 Map 作 UI 缓存；`composer_draft_json`（text+tokenRanges，attach 恒空）为权威。
 */

import { type MessageAttachment } from '@novel-master/core/model/message'
import { ComposerDraftSchema, type ComposerDraftTokenRange } from '@novel-master/core/model/chat';
import {Result, AppError} from '@novel-master/core/common';
import type {Session} from '@novel-master/core/model/session';
import type {SessionService as CoreSessionPort} from '@novel-master/core/service/session';
import {AppLog} from '@/lib/utils/app-log';

/** annotate store 合并通道（spec §3.3 参数化）：本文件不直引核心单例，形参来源 = `Container.get('annotateDraft')`。 */
type AnnotateDraftChipStore = {
    /** 投影结果 ∪ annotate store chips（按 path 一只；core annotateDraftService.union 同参同返回）。 */
    union(projected: readonly MessageAttachment[], sessionId: string | undefined): MessageAttachment[];
};

type ChatComposerDraft = {
    readonly text: string;
    readonly attachments: readonly MessageAttachment[];
    /**
   * 确认胶囊区间（D1 持久化优先）：`undefined` = 旧草稿 / 带外写入，允许水化
   * 兜底扫描一次；`[]` = 确认无胶囊，禁止扫描。两者语义不同，不可用默认值抹平。
   */
    readonly tokenRanges?: readonly ComposerDraftTokenRange[];
};

const bySession = new Map<string, ChatComposerDraft>();

const EMPTY: ChatComposerDraft = {text: '', attachments: []};

type DraftListener = (sessionId: string) => void;
const listeners = new Set<DraftListener>();

/** fire-and-forget 落库失败的告警通道（手机端应用日志入口，scope 按功能）。 */
const composerDraftLog = AppLog.create('chat.composer-draft');

type ComposerDraftPersistence = {
    queryById(id: string): Promise<Result<Session | null, AppError>>;
    updateByParams(changes: Parameters<CoreSessionPort['updateByParams']>[0]): Promise<Result<Session, AppError>>;
};

/**
 * 会话草稿缓存与持久化收口：内存 Map 为 UI 读面，落库仅 text+tokenRanges。
 */
export const ChatComposerDraft = {
    /**
   * 组草稿对象：`tokenRanges` 为 undefined 时**不写自有键**（与 core parse 同口径，
   * 避免 `{text, attachments, tokenRanges: undefined}` 这类形状在断言与序列化处
   * 引入噪声）。区间数组拷一份，防止调用方后续可变。
   */
    buildDraft: (text: string, attachments: readonly MessageAttachment[], tokenRanges: readonly ComposerDraftTokenRange[] | undefined): ChatComposerDraft => {
        return tokenRanges !== undefined ? {text, attachments: [...attachments], tokenRanges: [...tokenRanges]} : {text, attachments: [...attachments]};
    },

    /** fire-and-forget 落库失败仅告警，不产生 unhandled rejection。 */
    warnPersistFailure: (error: unknown): void => {
        composerDraftLog.warn('persist draft failed', {error});
    },

    /** 订阅草稿变更（attachments 合并等）；返回取消订阅。 */
    // nm-style: keep-public — listeners Set 模块级共享状态：订阅/通知两端读写同一 Set，导出面外无法触达
    subscribe: (listener: DraftListener): () => void => {
        listeners.add(listener);
        return () => {
            listeners.delete(listener);
        };
    },

    notifyDraftListeners: (sessionId: string): void => {
        for (const listener of listeners) {
            listener(sessionId);
        }
    },

    readState: (sessionId: string | undefined): ChatComposerDraft => {
        if (sessionId == null || sessionId === '') {
            return EMPTY;
        }
        return bySession.get(sessionId) ?? EMPTY;
    },

    /** 仅持久 text+tokenRanges（状态条不进列；attach 恒空）。
   * 失败通道（错误通道迁移四期）：持久层 `Result` 失败沿返回值接力（hydrate 同款）——
   * 调用方 write / writeState fire-and-forget，
   * 失败走 warnPersistFailure 告警。
   */
    persistAttachTextDraft: async (sessions: ComposerDraftPersistence, sessionId: string, draft: ChatComposerDraft): Promise<Result<void, AppError>> => {
        // draft attach 恒空；仅持久正文（含 `@路径`）+ 确认胶囊区间。
        const json = ComposerDraftSchema.serializeJson({
            text: draft.text,
            attachments: [],
            // D1：undefined 原样透传（序列化侧不写字段），不臆造 `[]` 默认值。
            tokenRanges: draft.tokenRanges,
        });
        const saved = await sessions.updateByParams({id: sessionId, composerDraftJson: json});
        if (!saved.ok) return Result.err(saved.error);
        return Result.ok(undefined);
    },

    /**
   * 写入正文；保留已有 attachments（除非两侧皆空则删会话条目）。
   * 同步更新缓存；若传入 sessions 则异步落库 text+tokenRanges。
   *
   * 第 4 参 `tokenRanges`（D1 带外写入口）：**undefined 原样写 undefined**——
   * 不扫正文、不臆造 `[]`，让下一次水化走兜底扫描一次（旧草稿语义）。
   * 现有三参调用零改动。
   */
    // nm-style: keep-public — chat-composer-draft.test.ts / use-chat-composer-controller.test.tsx / rollback 测试直接断言，随族收口迁移
    write: (sessionId: string | undefined, text: string, sessions?: ComposerDraftPersistence, tokenRanges?: readonly ComposerDraftTokenRange[]): void => {
        if (sessionId == null || sessionId === '') {
            return;
        }
        const prev = bySession.get(sessionId);
        const attachments = prev?.attachments ?? [];
        if (!text && attachments.length === 0) {
            bySession.delete(sessionId);
            if (sessions != null) {
                const clearPromise = sessions.updateByParams({id: sessionId, composerDraftJson: null});
                const notifiedClearPromise = clearPromise.then(r => {
                    if (!r.ok) ChatComposerDraft.warnPersistFailure(r.error);
                });
                void notifiedClearPromise.catch(ChatComposerDraft.warnPersistFailure);
            }
            return;
        }
        const next = ChatComposerDraft.buildDraft(text, attachments, tokenRanges);
        bySession.set(sessionId, next);
        if (sessions != null) {
            const persistPromise = ChatComposerDraft.persistAttachTextDraft(sessions, sessionId, next);
            const notifiedPersistPromise = persistPromise.then(r => {
                if (!r.ok) ChatComposerDraft.warnPersistFailure(r.error);
            });
            void notifiedPersistPromise.catch(ChatComposerDraft.warnPersistFailure);
        }
    },

    /** 写入完整草稿 `{ text, attachments, tokenRanges? }`（缓存含状态条；落库仅 text+ranges）。 */
    writeState: (sessionId: string | undefined, draft: ChatComposerDraft, sessions?: ComposerDraftPersistence): void => {
        if (sessionId == null || sessionId === '') {
            return;
        }
        if (!draft.text && draft.attachments.length === 0) {
            bySession.delete(sessionId);
            if (sessions != null) {
                const clearPromise = sessions.updateByParams({id: sessionId, composerDraftJson: null});
                const notifiedClearPromise = clearPromise.then(r => {
                    if (!r.ok) ChatComposerDraft.warnPersistFailure(r.error);
                });
                void notifiedClearPromise.catch(ChatComposerDraft.warnPersistFailure);
            }
            return;
        }
        const next = ChatComposerDraft.buildDraft(draft.text, draft.attachments, draft.tokenRanges);
        bySession.set(sessionId, next);
        if (sessions != null) {
            const persistPromise = ChatComposerDraft.persistAttachTextDraft(sessions, sessionId, next);
            const notifiedPersistPromise = persistPromise.then(r => {
                if (!r.ok) ChatComposerDraft.warnPersistFailure(r.error);
            });
            void notifiedPersistPromise.catch(ChatComposerDraft.warnPersistFailure);
        }
    },

    /** 清空会话草稿（发送成功后）。 */
    // nm-style: keep-public — chat-composer-draft.test.ts / use-chat-composer-controller.test.tsx 等 4 个测试直接断言，随族收口迁移
    clear: (sessionId: string | undefined, sessions?: ComposerDraftPersistence): void => {
        if (sessionId == null || sessionId === '') {
            return;
        }
        bySession.delete(sessionId);
        if (sessions != null) {
            const clearPromise = sessions.updateByParams({id: sessionId, composerDraftJson: null});
            const notifiedClearPromise = clearPromise.then(r => {
                if (!r.ok) ChatComposerDraft.warnPersistFailure(r.error);
            });
            void notifiedClearPromise.catch(ChatComposerDraft.warnPersistFailure);
        }
    },

    /**
   * 从 DB 水化缓存（text+tokenRanges）；再与现有状态条合并进 UI 缓存。
   * 调用方随后应 `projectComposerStatusForSession` 整表替换状态条。
   *
   * 失败通道（错误通道迁移四期）：持久层 `Result` 失败沿返回值接力，调用方
   * （useChatComposerController 水化 effect）失败沿用内存缓存初值。
   *
   * tokenRanges 缺失/非法（core parse 已降级为 undefined）→ 缓存条目同样不带该键，
   * 由 controller 走「旧草稿兜底扫描一次」。
   */
    // nm-style: keep-public — chat-composer-draft.test.ts / use-chat-composer-controller.test.tsx 直接断言水化链，随族收口迁移
    hydrateFromDb: async (sessionId: string, sessions: ComposerDraftPersistence): Promise<Result<ChatComposerDraft, AppError>> => {
        const found = await sessions.queryById(sessionId);
        if (!found.ok) return Result.err(found.error);
        const parsed = ComposerDraftSchema.parseJson(found.value?.composerDraftJson ?? null);
        const prev = bySession.get(sessionId);
        const statusOnly = prev?.attachments.filter(a => a.source === 'workplace' || a.source === 'user_ops') ?? [];
        // 历史 draft attach chip 丢弃；文件引用只认正文 `@路径`
        const next = ChatComposerDraft.buildDraft(parsed.text, statusOnly, parsed.tokenRanges);
        if (!next.text && next.attachments.length === 0) {
            bySession.delete(sessionId);
            ChatComposerDraft.notifyDraftListeners(sessionId);
            return Result.ok(EMPTY);
        }
        bySession.set(sessionId, next);
        ChatComposerDraft.notifyDraftListeners(sessionId);
        return Result.ok(next);
    },

    /**
   * 投影结果整表替换状态条（workplace|user_ops），再 ∪ annotate store chips。
   * draft attach 恒空，不保留 existing attach；annotate 永不指望 Core replace 保留。
   *
   * **必须保留 `prev.tokenRanges`**（D1 P0-2）：controller 水化链是
   * hydrate → project → apply → syncFromDraft，这里丢字段会让 `[]`（确认无胶囊）
   * 退化为 undefined，手输 `$foo` 每次水化都被兜底扫描升格。
   */
    applyComposerStatusAttachmentsReplace: (payload: {readonly sessionId: string; readonly attachments: readonly MessageAttachment[]; readonly annotateDraft: AnnotateDraftChipStore}): void => {
        const {sessionId, attachments: statusProjected, annotateDraft} = payload;
        if (sessionId === '') {
            return;
        }
        const prev = bySession.get(sessionId) ?? EMPTY;
        const replaced = [...statusProjected];
        const merged = annotateDraft.union(replaced, sessionId);
        if (!prev.text && merged.length === 0) {
            bySession.delete(sessionId);
            ChatComposerDraft.notifyDraftListeners(sessionId);
            return;
        }
        bySession.set(sessionId, ChatComposerDraft.buildDraft(prev.text, merged, prev.tokenRanges));
        ChatComposerDraft.notifyDraftListeners(sessionId);
    },

    /**
   * 仅按 annotate store 重合并状态条（CRUD 后调用；不改 projected 半边）。
   */
    refreshComposerAnnotateChips: (sessionId: string, annotateDraft: AnnotateDraftChipStore): void => {
        if (sessionId === '') {
            return;
        }
        const prev = bySession.get(sessionId) ?? EMPTY;
        ChatComposerDraft.applyComposerStatusAttachmentsReplace({
            sessionId,
            attachments: prev.attachments.filter(a => a.action !== 'annotate'),
            annotateDraft,
        });
    },
} as const;
