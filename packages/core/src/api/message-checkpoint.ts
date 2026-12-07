/**
 * 消息 checkpoint 与回滚服务的公开入口。
 *
 * @module api/message-checkpoint
 */

export { RollbackErrorGuards } from "../internal/domain/component/message-checkpoint/rollback-error-guards.js";
export { MessageCheckpointFactory } from "../internal/bootstrap/message-checkpoint/message-checkpoint-factory.js";
export type { MessageCheckpointService } from "./service/message-checkpoint/port.js";
export type { RollbackOptions } from "./service/message-checkpoint/port.js";
