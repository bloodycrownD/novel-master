/**
 * 批注草稿的手机端服务出口：core 进程内有状态单例 chatAnnotateDraftStore 的
 * 同参薄委托。界面与 hooks 只调这里的方法，不直接 import 核心包的有状态单例
 * （mobile-boundary §3.4 #2）；方法面 = 现有消费点的实际调用并集
 * （FileMarkdownPreview：list/subscribe/add/remove/update，
 * useChatComposerController：has/subscribe/list/clear，
 * useChatTabMessageActions：add/clear）。行为、返回值与通知时机逐字不变。
 */
import {type AnnotateDraft} from '@novel-master/core/model/chat';
import {annotateDraftService} from '@novel-master/core/service/chat';

// 各成员都是单行同参委托（nm-style PASS_THROUGH 形态）：它们是 core 有状态单例对
// 界面/hooks 封口后的唯一通道（跨层唯一入口，nm-code-style §4.1 允许保留）。
export namespace AnnotateDraftService {
    /** 读本会话未发送批注草稿（快照）。 */
    export function list(sessionId: string | undefined): readonly AnnotateDraft[] {
        return annotateDraftService.list(sessionId);
    }

    /** 订阅草稿变化（回调收发生变化的会话 id），返回退订函数。 */
    export function subscribe(listener: (sessionId: string) => void): () => void {
        return annotateDraftService.subscribe(listener);
    }

    /** 本会话是否有未发送批注。 */
    export function has(sessionId: string | undefined): boolean {
        return annotateDraftService.has(sessionId);
    }

    /** 新增一条批注草稿。 */
    export function add(sessionId: string, draft: AnnotateDraft): void {
        annotateDraftService.add(sessionId, draft);
    }

    /** 更新一条批注说明（按 id）。 */
    export function update(sessionId: string, id: string, patch: Pick<AnnotateDraft, 'userAnnotation'> & Partial<Pick<AnnotateDraft, 'originalText'>>): void {
        annotateDraftService.update(sessionId, id, patch);
    }

    /** 删除一条批注草稿（按 id）。 */
    export function remove(sessionId: string, id: string): void {
        annotateDraftService.remove(sessionId, id);
    }

    /** append 成功后清空本会话批注。 */
    export function clear(sessionId: string | undefined): void {
        annotateDraftService.clear(sessionId);
    }
}
