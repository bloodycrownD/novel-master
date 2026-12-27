/**
 * 核心 ComposerDraftService 端口的内存替身（手机端测试用）：镜像核心
 * ComposerDraftManager 的对外语义——get 每次直读、save 保留 annotates 且不广播、
 * 批注增删改与 clear 广播、chips 按 path 去重并过滤 `__message__:` 伪 path、
 * 空草稿不落行。持久化本体（session kkv 读写）由核心测试覆盖，手机端测试只用它
 * 当注入点；`resetAfterRollback` 的恢复语义同样归核心测试，这里实现为清空。
 *
 * @module test-utils/memory-composer-draft
 */
import {Result} from '@novel-master/core/common';
import type {AppError} from '@novel-master/core/common';
import type {AnnotateDraft, ComposerDraft, ComposerDraftSaveInput} from '@novel-master/core/model/chat';
import type {MessageAttachment} from '@novel-master/core/model/message';
import type {ComposerDraftService} from '@novel-master/core/service/chat';

/** 内存替身实例：附带 drafts 表供用例直接断言落库内容。 */
export type MemoryComposerDraftService = ComposerDraftService & {readonly drafts: Map<string, ComposerDraft>};

export function createMemoryComposerDraftService(): MemoryComposerDraftService {
    const drafts = new Map<string, ComposerDraft>();
    const listeners = new Set<(sessionId: string) => void>();
    const empty = (): ComposerDraft => ({text: '', attachments: [], annotates: []});
    const broadcast = (sessionId: string): void => {
        for (const listener of listeners) listener(sessionId);
    };

    return {
        drafts,
        async get(sessionId: string) {
            return Result.ok<ComposerDraft, AppError>(drafts.get(sessionId) ?? empty());
        },
        async save(sessionId: string, draft: ComposerDraftSaveInput) {
            const annotates = (drafts.get(sessionId) ?? empty()).annotates;
            const attachments = draft.attachments.filter(item => item.source === 'attach');
            if (draft.text === '' && attachments.length === 0 && annotates.length === 0) {
                drafts.delete(sessionId);
                return Result.ok(undefined);
            }
            drafts.set(sessionId, {text: draft.text, attachments, annotates, ...(draft.tokenRanges !== undefined ? {tokenRanges: [...draft.tokenRanges]} : {})});
            return Result.ok(undefined);
        },
        async addAnnotate(sessionId: string, draft: AnnotateDraft) {
            const current = drafts.get(sessionId) ?? empty();
            drafts.set(sessionId, {...current, annotates: [...current.annotates, draft]});
            broadcast(sessionId);
            return Result.ok(undefined);
        },
        async updateAnnotate(sessionId: string, id: string, patch: {userAnnotation: string; originalText?: string}) {
            const current = drafts.get(sessionId);
            if (current != null) {
                drafts.set(sessionId, {...current, annotates: current.annotates.map(a => (a.id === id ? {...a, userAnnotation: patch.userAnnotation, ...(patch.originalText !== undefined ? {originalText: patch.originalText} : {})} : a))});
                broadcast(sessionId);
            }
            return Result.ok(undefined);
        },
        async removeAnnotate(sessionId: string, id: string) {
            const current = drafts.get(sessionId) ?? empty();
            drafts.set(sessionId, {...current, annotates: current.annotates.filter(a => a.id !== id)});
            broadcast(sessionId);
            return Result.ok(undefined);
        },
        async annotateChips(sessionId: string) {
            const chips: MessageAttachment[] = [];
            const seen = new Set<string>();
            for (const a of (drafts.get(sessionId) ?? empty()).annotates) {
                if (a.path.startsWith('__message__:') || seen.has(a.path)) continue;
                seen.add(a.path);
                chips.push({name: a.path, source: 'user_ops', type: 'text', content: null, path: a.path, action: 'annotate'});
            }
            return Result.ok<MessageAttachment[], AppError>(chips);
        },
        async clear(sessionId: string) {
            drafts.delete(sessionId);
            broadcast(sessionId);
            return Result.ok(undefined);
        },
        async resetAfterRollback(sessionId: string) {
            drafts.delete(sessionId);
            broadcast(sessionId);
            return Result.ok(undefined);
        },
        subscribe(listener: (sessionId: string) => void) {
            listeners.add(listener);
            return () => {
                listeners.delete(listener);
            };
        },
    };
}
