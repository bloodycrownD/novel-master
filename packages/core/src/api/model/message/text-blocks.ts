/**
 * 只含一个文本块的消息正文。
 *
 * @module api/model/message/text-blocks
 */

import type { ContentBlock, MessageContent } from "./content-block.js";
import { TextBlock } from "@/api/model/message/content-block.js";

export class TextBlocks implements MessageContent {
    readonly blocks: readonly ContentBlock[];

    constructor(text: string) {
        this.blocks = [new TextBlock(text)];
    }
}
