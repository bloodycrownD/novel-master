/**
 * Prompt 组装服务 port（layer-exports-plan §3.2 chat 行 H1 §4-20）：可见消息
 * 组装的对外协议边界，impl 逐字转调 `PromptAssembler.prepare`——双读 seen
 * 集合、增量 XML、extraInfo 注入逻辑全在 manager 内不动。
 *
 * @module api/service/prompt/port/prompt-assemble.port
 */

import type { ChatMessageData } from "@/api/model/chat/message.js";
import type { PrepareUserMessagesForPromptRuntime } from "@/internal/domain/manager/chat/prompt-assembler.manager.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";

/** prepare 的已知失败（`PROMPT_INVALID_MACRO` 等）沿 `Result.err` 接力。 */
export type { PrepareUserMessagesForPromptRuntime };

/**
 * Prompt 组装服务（无状态纯转调；实例经登记表 promptAssemble 行取，模块级单例随对象装配删除）。
 */
export interface PromptAssembleService {
    /** 用户消息附件拼装入口：宏展开失败沿 `Result.err`，不再原样上抛。 */
    assemble(messages: readonly ChatMessageData[], runtime: PrepareUserMessagesForPromptRuntime): Promise<Result<ChatMessageData[], AppError>>;
}
