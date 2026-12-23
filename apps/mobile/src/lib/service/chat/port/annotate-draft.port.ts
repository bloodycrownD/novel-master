/**
 * 批注草稿服务的手机端端口：core 进程内有状态单例 chatAnnotateDraftStore 的
 * 同参薄委托接口。界面与 hooks 只调这里的方法，不直接 import 核心包的有状态
 * 单例（mobile-boundary §3.4 #2）。实现住 `../impl/annotate-draft.service.ts`。
 */
import { type MessageAttachment } from '@novel-master/core/model/message'
import { type AnnotateDraft } from '@novel-master/core/model/chat';

export interface AnnotateDraftService {
    /** 读本会话未发送批注草稿（快照）。 */
    list(sessionId: string | undefined): readonly AnnotateDraft[];
    /** 订阅草稿变化（回调收发生变化的会话 id），返回退订函数。 */
    subscribe(listener: (sessionId: string) => void): () => void;
    /** 本会话是否有未发送批注。 */
    has(sessionId: string | undefined): boolean;
    /** 投影结果 ∪ annotate store chips（按 path 一只；composer-draft 状态条合并通道，spec §3.3 参数化）。 */
    union(projected: readonly MessageAttachment[], sessionId: string | undefined): MessageAttachment[];
    /** 新增一条批注草稿。 */
    add(sessionId: string, draft: AnnotateDraft): void;
    /** 更新一条批注说明（按 id）。 */
    update(sessionId: string, id: string, patch: Pick<AnnotateDraft, 'userAnnotation'> & Partial<Pick<AnnotateDraft, 'originalText'>>): void;
    /** 删除一条批注草稿（按 id）。 */
    remove(sessionId: string, id: string): void;
    /** append 成功后清空本会话批注。 */
    clear(sessionId: string | undefined): void;
}
