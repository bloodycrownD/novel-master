/**
 * 消息 checkpoint 与回滚服务出口（`@novel-master/core/service/message-checkpoint`）：
 * 回滚选项类型与 checkpoint 服务端口面（layer-exports-plan §3.2
 * message-checkpoint 行 svc）。RollbackErrorGuards 已归位（H1 §4-63）——
 * 三谓词经 MessageCheckpointFactory.create 产出的服务实例转调，零件本体
 * 不再从本出口转出。
 *
 * @module api/service/message-checkpoint
 */

export type { RollbackOptions } from "@/internal/domain/manager/message-checkpoint/message-rollback.manager.js";
export type { MessageCheckpointService } from "./port/message-checkpoint.port.js";
