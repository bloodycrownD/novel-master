/**
 * 测试用：造一条只含单个文本块的用户消息。
 *
 * @module test/helpers/user-message
 */

import { NovelMasterChatMessage } from "../../src/api/model/message/message.js";
import { TextBlocks } from "../../src/api/model/message/text-blocks.js";

export function userMessage(text: string): NovelMasterChatMessage {
    // chat_message.provider 列已删（协议快照移到 usage_record 账本行），消息实体不再有 provider 字段。
    return NovelMasterChatMessage.builder().id("u1").sessionId("s1").seq(1).role("user").content(TextBlocks.fromText(text)).createdAtMs(0).hidden(false).build();
}
