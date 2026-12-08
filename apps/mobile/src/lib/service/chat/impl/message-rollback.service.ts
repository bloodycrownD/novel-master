/**
 * 会话消息回滚服务的手机端实现：runtime.sessionFs 的单行同参薄委托
 * （Core parity with CLI）。端口见 `../port/message-rollback.port.ts`。
 */
import type {MessageRollbackService as MessageRollbackServicePort} from '../port/message-rollback.port';

// nm-style: keep-public — useChatTabMessageActions 的唯一回滚通道（跨层唯一入口薄门面，§4.1）
export const MessageRollbackService: MessageRollbackServicePort = {
    rollback: (runtime, scope, messageId, options) => runtime.sessionFs.rollbackFilesToMessage(scope.sessionId, scope.projectId, messageId, options),
};
