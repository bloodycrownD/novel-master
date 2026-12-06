/**
 * 消息 checkpoint 与回滚服务的公开入口。
 *
 * @module public/message-checkpoint
 */

export { RollbackErrorGuards } from "../domain/component/message-checkpoint/rollback-error-guards.js";
export { MessageCheckpointFactory } from "../bootstrap/message-checkpoint/message-checkpoint-factory.js";
export type { MessageCheckpointService } from "../service/message-checkpoint/port/message-checkpoint.port.js";
export type {
    MessageRollbackService,
    RollbackOptions,
} from "../service/message-checkpoint/port/message-rollback.port.js";
