/**
 * 批注草稿服务的手机端实现：core 进程内有状态单例 chatAnnotateDraftStore 的
 * 同参薄委托。界面与 hooks 只调这里的方法，不直接 import 核心包的有状态单例
 * （mobile-boundary §3.4 #2）；方法面 = 现有消费点的实际调用并集
 * （FileMarkdownPreview：list/subscribe/add/remove/update，
 * useChatComposerController：has/subscribe/list/clear，
 * useChatTabMessageActions：add/clear）。行为、返回值与通知时机逐字不变。
 * 端口见 `../port/annotate-draft.port.ts`。
 */
import {annotateDraftService} from '@novel-master/core/service/chat';
import type {AnnotateDraftService as AnnotateDraftServicePort} from '../port/annotate-draft.port';

// 各成员都是单行同参委托（nm-style PASS_THROUGH 形态）：它们是 core 有状态单例对
// 界面/hooks 封口后的唯一通道（跨层唯一入口，nm-code-style §4.1 允许保留）。
// nm-style: keep-public — 跨层唯一入口薄门面（§4.1），不按单行转手删除
export const AnnotateDraftService: AnnotateDraftServicePort = {
    list: sessionId => annotateDraftService.list(sessionId),
    subscribe: listener => annotateDraftService.subscribe(listener),
    has: sessionId => annotateDraftService.has(sessionId),
    add: (sessionId, draft) => annotateDraftService.add(sessionId, draft),
    update: (sessionId, id, patch) => annotateDraftService.update(sessionId, id, patch),
    remove: (sessionId, id) => annotateDraftService.remove(sessionId, id),
    clear: sessionId => annotateDraftService.clear(sessionId),
};
