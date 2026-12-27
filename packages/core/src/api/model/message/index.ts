/**
 * 消息数据契约出口（`@novel-master/core/model/message`）：消息行的数据类型、
 * 附件 zod schema、字面构造器与回滚相关的类型。带规则的消息零件走
 * `@novel-master/core/service/chat`（ChatPartsService），回滚与运行时读口走
 * `@novel-master/core/service/message`。
 *
 * @module api/model/message
 */

export { NovelMasterChatMessage } from "./message.js";
export type { MessageAttachment, MessageContent } from "./message.js";
export type { MessageExtra } from "./message-extra.js";
export type { MessageUsage } from "./message-usage.js";
export type { ContentBlock, ToolUseBlock, ToolResultBlock } from "./content-block.js";
export type { MessageQuery } from "./message-query.js";
export type { MessageChanges } from "./message-changes.js";
export { TextBlocks } from "./text-blocks.js";
export type { RollbackMode } from "./rollback-mode.js";
export type { SetMessageFloorResult } from "./message-floor.js";
export type { RollbackConfirmDescriptor, RollbackConfirmKind } from "./rollback-confirm.js";
