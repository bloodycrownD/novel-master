/**
 * 批注草稿服务的手机端实现：core 进程内有状态单例（红线 R7：进程级单例语义
 * 不变，跨 runtime 换代保留、bySession/listeners 唯一）的薄委托壳。状态真源
 * 全在 core 单例，本类实例无状态——单例语义由 core 单例承载；核心能力经
 * annotateDraftRepo 仓储行取件（spec §3.2 #1），不再直引 core 单例值。界面与
 * hooks 只调这里的方法，不直接 import 核心包的有状态单例（mobile-boundary
 * §3.4 #2）；方法面 = 现有消费点的实际调用并集
 * （FileMarkdownPreview：list/subscribe/add/remove/update，
 * useChatComposerController：has/subscribe/list/clear + union（经 composer-draft
 * chip store 形参，spec §3.3），useChatTabMessageActions：add/clear/union（同前））。
 * 行为、返回值与通知时机逐字不变。
 * 端口见 `../port/annotate-draft.port.ts`。
 */
import type {AnnotateDraftService as CoreAnnotateDraftService} from '@novel-master/core/service/chat';
import type {AnnotateDraftService as AnnotateDraftServicePort} from '../port/annotate-draft.port';

/** AnnotateDraftService 的声明式依赖（成员名 = 登记表条目名 annotateDraftRepo，spec §2.2/§3.2 #1）。 */
export interface AnnotateDraftServiceDeps {
    /** core 有状态单例的仓储行包装（状态真源；本类实例无状态，红线 R7 单例语义不变）。 */
    readonly annotateDraftRepo: CoreAnnotateDraftService;
}

// 各成员都是单行同参委托（nm-style PASS_THROUGH 形态）：它们是 core 有状态单例对
// 界面/hooks 封口后的唯一通道（跨层唯一入口，nm-code-style §4.1 允许保留）。
// nm-style: keep-public — 跨层唯一入口薄门面（§4.1），不按单行转手删除
export class AnnotateDraftService implements AnnotateDraftServicePort {
    constructor(private readonly deps: AnnotateDraftServiceDeps) {}

    readonly list: AnnotateDraftServicePort['list'] = sessionId => this.deps.annotateDraftRepo.list(sessionId);
    readonly subscribe: AnnotateDraftServicePort['subscribe'] = listener => this.deps.annotateDraftRepo.subscribe(listener);
    readonly has: AnnotateDraftServicePort['has'] = sessionId => this.deps.annotateDraftRepo.has(sessionId);
    readonly union: AnnotateDraftServicePort['union'] = (projected, sessionId) => this.deps.annotateDraftRepo.union(projected, sessionId);
    readonly add: AnnotateDraftServicePort['add'] = (sessionId, draft) => this.deps.annotateDraftRepo.add(sessionId, draft);
    readonly update: AnnotateDraftServicePort['update'] = (sessionId, id, patch) => this.deps.annotateDraftRepo.update(sessionId, id, patch);
    readonly remove: AnnotateDraftServicePort['remove'] = (sessionId, id) => this.deps.annotateDraftRepo.remove(sessionId, id);
    readonly clear: AnnotateDraftServicePort['clear'] = sessionId => this.deps.annotateDraftRepo.clear(sessionId);
}
