/**
 * 批注草稿服务的手机端实现：core ComposerDraftService 对界面/hooks 封口后的
 * 唯一通道（跨层唯一入口薄门面，nm-code-style §4.1）。状态真源在核心（session kkv
 * 的 composer 域，无内存副本），本类实例无状态，逐方法转调 annotateDraftRepository
 * 仓储行。端口见 `../port/annotate-draft.port.ts`。
 */
import {Container} from '@/lib/container';
import type {AnnotateDraftService as AnnotateDraftServicePort} from '../port/annotate-draft.port';

// nm-style: keep-public — 跨层唯一入口薄门面（§4.1），不按单行转手删除
export class AnnotateDraftService implements AnnotateDraftServicePort {
    // 批注草稿仓储（登记行 annotateDraftRepository，核心触点通道）：取值属性，调用时才查登记表。
    private get annotateDraftRepository() {
        return Container.get('annotateDraftRepository');
    }

    async list(sessionId: string | undefined): ReturnType<AnnotateDraftServicePort['list']> {
        return this.annotateDraftRepository.list(sessionId);
    }

    async has(sessionId: string | undefined): ReturnType<AnnotateDraftServicePort['has']> {
        return this.annotateDraftRepository.has(sessionId);
    }

    async chips(sessionId: string | undefined): ReturnType<AnnotateDraftServicePort['chips']> {
        return this.annotateDraftRepository.chips(sessionId);
    }

    async add(sessionId: string, draft: Parameters<AnnotateDraftServicePort['add']>[1]): ReturnType<AnnotateDraftServicePort['add']> {
        return this.annotateDraftRepository.add(sessionId, draft);
    }

    async update(sessionId: string, id: string, patch: Parameters<AnnotateDraftServicePort['update']>[2]): ReturnType<AnnotateDraftServicePort['update']> {
        return this.annotateDraftRepository.update(sessionId, id, patch);
    }

    async remove(sessionId: string, id: string): ReturnType<AnnotateDraftServicePort['remove']> {
        return this.annotateDraftRepository.remove(sessionId, id);
    }

    async clear(sessionId: string | undefined): ReturnType<AnnotateDraftServicePort['clear']> {
        return this.annotateDraftRepository.clear(sessionId);
    }

    subscribe(listener: Parameters<AnnotateDraftServicePort['subscribe']>[0]): ReturnType<AnnotateDraftServicePort['subscribe']> {
        return this.annotateDraftRepository.subscribe(listener);
    }
}
