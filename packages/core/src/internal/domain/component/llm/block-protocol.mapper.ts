/**
 * 给内容块打上协议标记。流式期间预览进库的块和一步结束后的最终块都经这里：两边形状一致，只差块是否定型。
 *
 * @module domain/component/llm/block-protocol
 */

import type { LlmProtocolKind } from "@/api/model/llm/index.js";
import { RedactedThinkingBlock, TextBlock, ThinkingBlock, ToolUseBlock } from "@/api/model/message/content-block.js";
import type { ContentBlock, MessageContent } from "@/api/model/message/content-block.js";

export const BlockProtocolMapper = {
    tag(blocks: readonly ContentBlock[], protocol: LlmProtocolKind): MessageContent {
        return blocks.map((block) => {
            if (block.type === "text") return new TextBlock(block.text, { protocol });
            if (block.type === "thinking") return new ThinkingBlock(block.text, { protocol, signature: block.signature });
            if (block.type === "redacted_thinking") return new RedactedThinkingBlock(block.data, { protocol });
            if (block.type === "tool_use") return new ToolUseBlock(block.id, block.name, block.input, { protocol, signature: block.signature, invalidArguments: block.invalidArguments });
            return block;
        });
    },
} as const;
