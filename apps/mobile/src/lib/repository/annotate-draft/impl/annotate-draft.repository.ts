/**
 * annotateDraftRepository 仓储实现（同层依赖整改：原「core annotateDraft 行直通」落成
 * 真仓储类，行名不变）：core 常驻行实例经取值属性现取，逐成员一行转调，仓储
 * 不持单例。进程级单例语义（草稿与监听器跨 install 换代保留）由核心行缓存承载。
 *
 * @module lib/repository/annotate-draft/impl/annotate-draft.repository
 */
import {CoreServices, type CoreRows} from '@novel-master/core/registry';
import type { MessageAttachment } from '@novel-master/core/model/message'
import type { AnnotateDraft } from '@novel-master/core/model/chat';
import type {AnnotateDraftRepositoryPort} from '../port/annotate-draft.port';

/** annotateDraftRepository 行的仓储类：依赖经取值属性现取（核心常驻行 annotateDraft）。 */
export class AnnotateDraftRepository implements AnnotateDraftRepository {
    /** core 批注草稿服务（核心常驻行 annotateDraft）。 */
    private get annotateDraftCoreService(): CoreRows['annotateDraftService'] {
        return CoreServices.get('annotateDraftService');
    }

    /** 订阅草稿变化（sessionId 维度）；返回取消订阅函数。 */
    subscribe(listener: (sessionId: string) => void): () => void {
        return this.annotateDraftCoreService.subscribe(listener);
    }

    /** 读本会话未发送批注草稿（快照）。 */
    list(sessionId: string | undefined): readonly AnnotateDraft[] {
        return this.annotateDraftCoreService.list(sessionId);
    }

    /** 本会话是否有未发送批注。 */
    has(sessionId: string | undefined): boolean {
        return this.annotateDraftCoreService.has(sessionId);
    }

    /** 按 path 聚合一只 annotate 预览 chip（`source:user_ops` + `action:annotate`）。 */
    chips(sessionId: string | undefined): MessageAttachment[] {
        return this.annotateDraftCoreService.chips(sessionId);
    }

    /** 投影结果 ∪ annotate store chips（按 path 一只）。 */
    union(projected: readonly MessageAttachment[], sessionId: string | undefined): MessageAttachment[] {
        return this.annotateDraftCoreService.union(projected, sessionId);
    }

    /** 新增一条批注草稿。 */
    add(sessionId: string, draft: AnnotateDraft): void {
        this.annotateDraftCoreService.add(sessionId, draft);
    }

    /** 更新一条批注说明（按 id）。 */
    update(sessionId: string, id: string, patch: Pick<AnnotateDraft, 'userAnnotation'> & Partial<Pick<AnnotateDraft, 'originalText'>>): void {
        this.annotateDraftCoreService.update(sessionId, id, patch);
    }

    /** 删除一条批注草稿。 */
    remove(sessionId: string, id: string): void {
        this.annotateDraftCoreService.remove(sessionId, id);
    }

    /** append 成功后清空本会话批注。 */
    clear(sessionId: string | undefined): void {
        this.annotateDraftCoreService.clear(sessionId);
    }

    /** 测试用：清空全部会话批注（既有 store 公开成员，随服务面忠实迁移）。 */
    resetForTests(): void {
        this.annotateDraftCoreService.resetForTests();
    }
}
