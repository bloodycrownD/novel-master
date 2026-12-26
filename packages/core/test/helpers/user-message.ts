/**
 * 测试用：造一条只含单个文本块的用户消息。
 *
 * @module test/helpers/user-message
 */

import { NovelMasterChatMessage } from "../../src/api/model/message/message.js";
import { TextBlocks } from "../../src/api/model/message/text-blocks.js";

export function userMessage(text: string): NovelMasterChatMessage {
    return NovelMasterChatMessage.builder().id("u1").sessionId("s1").seq(1).role("user").content(TextBlocks.fromText(text)).provider(null).createdAtMs(0).hidden(false).build();
}
