/**
 * 会话提示词输入组装（实现）：组装编排（R7）已下沉核心
 * `PromptService.buildSessionPromptInput`——resolver/可见消息/workplace 组装/
 * prepare(S0)/llmInput 链与六处分段弃权点随编排迁核心管理器，弃权沿 null
 * （裁决 A：弃权是数据不是错误）。本类是 chip 读口封口后的一行转调壳，经
 * promptRepository 仓储行取核心服务（spec §3.2 #4）。端口与随迁类型见
 * `../port/session-prompt-input.port.ts`。
 */
import type {SessionScope} from '@novel-master/core/model/session';
import {type Result, type AppError} from '@novel-master/core/common';
import {Container} from '@/lib/container';
import type {SessionPromptInputBundle, SessionPromptInputService as SessionPromptInputServicePort} from '../port/session-prompt-input.port';

// nm-style: keep-public — 跨层唯一入口薄门面（§4.1）：登记行 sessionPromptInput
// 对手机端读口的唯一通道（组装编排已下沉核心，消费方只剩一行转调壳）。
export class SessionPromptInputService implements SessionPromptInputServicePort {
    // core 提示词服务（登记行 promptRepository，R7 buildSessionPromptInput 编排单源）：取值属性，调用时才查登记表。
    private get promptRepository() {
        return Container.get('promptRepository');
    }

    // nm-style: keep-public — 跨层唯一入口薄门面（§4.1）：chip 读口经登记行
    // sessionPromptInput 触达的唯一通道（R7 缩壳后的一行转调），不按单点引用内联。
    async build(scope: SessionScope): Promise<Result<SessionPromptInputBundle | null, AppError>> {
        return this.promptRepository.buildSessionPromptInput({projectId: scope.projectId, sessionId: scope.sessionId});
    }
}
