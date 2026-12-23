/**
 * 消息服务出口（`@novel-master/core/service/message`）：
 * 回滚选项类型、checkpoint 服务端口面，以及消息的运行时读口与 hide / show / 截断
 * 副作用端口面（layer-exports-plan §3.2 message 行 svc）。RollbackErrorGuards 已归位（H1 §4-63）——
 * 三谓词经 MessageCheckpointFactory.create 产出的服务实例转调，零件本体
 * 不再从本出口转出。
 *
 * @module api/service/message
 */

export type { RollbackOptions } from "@/internal/domain/manager/message/message-rollback.manager.js";
export type { MessageCheckpointService } from "./port/message-checkpoint.port.js";
// run 时段 runtime 读口（§5.2 切片门面）：messages 行的交付面类型，
// 由登记表 messageRuntimeService 行交付的门面服务实例承担。
export type { MessageRuntimeService } from "../chat/port/runtime-slice.port.js";
export type { MessageTranscriptEffectsService } from "./port/message-transcript-effects.port.js";
