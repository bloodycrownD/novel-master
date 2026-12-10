/**
 * 会话提示词输入组装（实现）：组装编排（R7）已下沉核心
 * `PromptService.buildSessionPromptInput`——resolver/可见消息/workplace 组装/
 * prepare(S0)/llmInput 链与六处分段弃权点随编排迁核心管理器，弃权沿 null
 * （裁决 A：弃权是数据不是错误）。本类是 chip 读口封口后的一行转调壳，经
 * promptRepo 仓储行取核心服务（spec §3.2 #4）。端口与随迁类型见
 * `../port/session-prompt-input.port.ts`。
 */
import {type Result, type AppError} from '@novel-master/core/common';
import type {PromptService} from '@novel-master/core/service/prompt';
import type {SessionPromptInputBundle, SessionPromptInputService as SessionPromptInputServicePort, SessionPromptScope} from '../port/session-prompt-input.port';

/** SessionPromptInputService 的声明式依赖（成员名 = 登记表条目名 promptRepo，spec §3.2 #4）。 */
export interface SessionPromptInputServiceDeps {
    /** core 提示词服务的仓储行包装（R7 buildSessionPromptInput 编排单源；core 出口是单例值，类型取 typeof）。 */
    readonly promptRepo: typeof PromptService;
}

// nm-style: keep-public — 跨层唯一入口薄门面（§4.1）：登记行 sessionPromptInput
// 对手机端读口的唯一通道（组装编排已下沉核心，消费方只剩一行转调壳）。
export class SessionPromptInputService implements SessionPromptInputServicePort {
    constructor(private readonly deps: SessionPromptInputServiceDeps) {}

    // nm-style: keep-public — 跨层唯一入口薄门面（§4.1）：chip 读口经登记行
    // sessionPromptInput 触达的唯一通道（R7 缩壳后的一行转调），不按单点引用内联。
    async build(scope: SessionPromptScope): Promise<Result<SessionPromptInputBundle | null, AppError>> {
        return this.deps.promptRepo.buildSessionPromptInput({projectId: scope.projectId, sessionId: scope.sessionId});
    }
}
