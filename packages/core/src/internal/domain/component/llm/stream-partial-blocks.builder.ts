/**
 * Abort-time partial blocks for streaming LLM adapters.
 *
 * On user cancel we keep thinking without promoting it into visible text.
 * Empty text blocks are omitted (content_json requires non-empty text strings).
 *
 * @module domain/component/llm/stream-partial-blocks.builder
 */

import { ContentBlock, TextBlock, ThinkingBlock, ToolUseBlock } from "@/api/model/message/content-block.js";
import { BlockEndStreamEvent, type LlmStreamEvent } from "@/api/model/llm/index.js";

type StreamPartialToolUse = {
    readonly id: string;
    readonly name: string;
    readonly input: Record<string, unknown>;
    /**
   * 不透明 round-trip 签名（Gemini `thought_signature` / Anthropic `signature`）。
   *
   * ⚠️ 正常收尾路径的 blocks **本来就带**这个字段；缺了它，同一份输入在「正常收尾」
   * 与「用户中断」两条路产出的块形状不同，回传时无签名的 thought/thinking 块会被 400。
   */
    readonly signature?: string;
};

type StreamPartialInput = {
    readonly text: string;
    readonly thinking: string;
    /**
   * thinking 文本级签名（取该流最后一个非空签名）。
   *
   * ⚠️ 该字段**仅由 gemini / anthropic 两个 partial 收尾函数**提供；openai 的调用点
   * （`openai-content-mapper.ts`）既不传 `toolUses` 也不传本字段——OpenAI 侧无签名概念。
   */
    readonly signature?: string;
    readonly toolUses?: readonly StreamPartialToolUse[];
};

export const StreamPartialBlocksBuilder = {
    /**
   * Build NM blocks from stream accumulators when the request was aborted.
   * Returns `[]` when nothing was streamed.
   */
    build(input: StreamPartialInput, onStream?: (event: LlmStreamEvent) => void): ContentBlock[] {
        const text = input.text;
        const thinking = input.thinking;
        const blocks: ContentBlock[] = [];
        // 守卫与正常路径对齐：上游两处建 thinking 块的判据都是「文本非空 **或** 签名非空」
        // （`anthropic-sse-parser` / `gemini-sse-parser` 的 finish 路径），
        // 而「只有签名、没有文本」正是 Claude 4+ 的常态形态——不拓宽守卫，partial 侧
        // 对这类块根本不 push，两条路就此不对称。
        // 块索引是它在结果里的位置（思考 0、正文 1、第 n 个工具调用 2+n，缺的空着）；传了 onStream 就把定型块逐个交给流。
        if (thinking.trim() !== "" || input.signature != null) {
            const block = new ThinkingBlock(thinking, { signature: input.signature });
            blocks.push(block);
            onStream?.(new BlockEndStreamEvent(0, block));
        }
        if (text.length > 0) {
            const block = new TextBlock(text);
            blocks.push(block);
            onStream?.(new BlockEndStreamEvent(1, block));
        }
        for (const [ordinal, tu] of (input.toolUses ?? []).entries()) {
            const block = new ToolUseBlock(tu);
            blocks.push(block);
            onStream?.(new BlockEndStreamEvent(2 + ordinal, block));
        }
        return blocks;
    },
} as const;
