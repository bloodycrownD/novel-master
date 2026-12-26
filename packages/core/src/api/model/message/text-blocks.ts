/**
 * 只含一个文本块的消息正文。
 *
 * @module api/model/message/text-blocks
 */

import type { MessageContent } from "./content-block.js";
import { TextBlock } from "@/api/model/message/content-block.js";

export const TextBlocks = {
    /** 一段文本就是一个正文。 */
    fromText(text: string): MessageContent {
        return [new TextBlock(text)];
    },
} as const;
