/**
 * chat run 时段 runtime 读口（`@novel-master/core/service/chat`）：两端
 * runtime 装配的 sessions / messages 字段类型（layer-exports-plan §3.2
 * chat 行 H1 §4-33 的窄接口——原 SessionRuntimeSlice / MessageRuntimeSlice
 * 管理器别名的归位形态）。
 *
 * 值由登记表 sessions / messages 行交付的门面服务实例承担
 * （DefaultSessionRuntimeService / DefaultMessageRuntimeService，行体 `new`，
 * 类内持管理器实例）；实现类名留在 internal，应用只认本端口。
 *
 * @module api/service/chat/port/runtime-slice.port
 */

import type { LongTaskHooks } from "@/api/common/cancel/abort-scope.js";
import type { Outcome } from "@/api/common/errors/outcome.js";
import type { ChatMessageData, ChatMessageHeader } from "@/api/model/chat/message.js";
import type { Session } from "@/api/model/session/session.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { MessageService } from "./message.port.js";
import type { SessionService } from "../../session/port/session.port.js";

/**
 * run 时段会话读口：SessionService 端口面 ∪ agent 链建子会话的
 * 管理器独有方法（createSubSession）。
 */
export type SessionRuntimeService = SessionService & {
    /** 建子会话（agent 链 P0-3）。 */
    createSubSession(parentSessionId: string, projectId: string, title?: string | null): Promise<Result<Session, AppError>>;
};

/**
 * run 时段消息读口：MessageService 端口面 ∪ 压缩执行的两个管理器独有读法
 * （listMessageHeadersBySession / listBySessionFromSeq）∪ task 工具的末条
 * 按角色读法（listBySessionTailOfRole）。
 */
export type MessageRuntimeService = MessageService & {
    /** 压缩执行读全会话消息头。 */
    listMessageHeadersBySession(sessionId: string): Promise<Result<ChatMessageHeader[], AppError>>;
    /** 压缩执行按序读消息（片间让步经 hooks 透传）。 */
    listBySessionFromSeq(sessionId: string, fromSeq: number, hooks?: LongTaskHooks): Promise<Outcome<ChatMessageData[]>>;
    /** run 时段 task 工具读子会话末条指定角色消息（收尾摘要取 assistant）。 */
    listBySessionTailOfRole(sessionId: string, options: { role: string; limit: number }, hooks?: LongTaskHooks): Promise<Outcome<ChatMessageData[]>>;
    /** run 时段截断指定消息之后的历史（隐藏而非删除，range 失效保留）。 */
    truncateAfter(sessionId: string, afterMessageId: string | null): Promise<Result<void, AppError>>;
};
