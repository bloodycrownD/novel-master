/**
 * OpenAI chat 风格 token 计数纯函数（三端共用）。
 *
 * 把「每条消息 +perMessage、按字段 encode、name 调整、尾部 +3/+9」这套
 * 与 SillyTavern `/api/tokenizers/openai/count` 对齐的包装算法抽到 core，
 * 让 Node（tiktoken）/ RN（js-tiktoken）/ 测试各自注入 encode 实现，
 * 计数骨架不再各写一份、也不再各自硬编码 +3+3。
 *
 * @module domain/component/tokenizer/count-tokens
 */

import { TokenizerFamilyResolver } from "./resolve-tokenizer-family.js";

/**
 * 注入的编码器：把文本变成 token 数。
 * Node 传 tiktoken 的 `encoding.encode(text).length`，
 * RN 传 js-tiktoken 的 `enc.encode(text).length`，
 * 测试可传 mock。签名统一，三端互换。
 *
 * nm-style: keep-public — countTokens 公开签名
 */
export type ChatTokenEncoder = (text: string) => number;

/**
 * OpenAI chat 风格消息（role / content 必填，name 可选）。
 *
 * nm-style: keep-public — countTokens 公开签名
 */
export interface ChatTokenMessage {
    readonly role: string;
    readonly content: string;
    readonly name?: string;
}

export const ChatTokenCount = {
    /**
   * 按消息列表统计 token，套 OpenAI chat 包装（完整 ST 对齐）。
   *
   * 三端共用入口：调用方注入 {@link ChatTokenEncoder}，函数本身是纯函数、
   * 无副作用、不持有 encoding 资源。每条消息 +perMessage（0301: 4 / 否则 3），
   * encode role+content+name，name 额外 +tokensPerName（0301: -1 / 否则 1），
   * 尾部 +3（0301 再 +9）。`tiktokenModel` 用于判断 0301 额外开销，省略时恒按非 0301 处理。
   *
   * nm-style: keep-public — 三端共用入口（文档契约），签名类型随同 keep-public
   */
    count(encode: ChatTokenEncoder, messages: readonly ChatTokenMessage[], tiktokenModel?: string): number {
        const is0301 = tiktokenModel != null ? TokenizerFamilyResolver.isGpt0301TiktokenModel(tiktokenModel) : false;
        const tokensPerMessage = is0301 ? 4 : 3;
        const tokensPerName = is0301 ? -1 : 1;

        let numTokens = 0;
        for (const msg of messages) {
            numTokens += tokensPerMessage;
            numTokens += encode(msg.role);
            numTokens += encode(msg.content);
            if (msg.name != null) {
                numTokens += encode(msg.name);
                numTokens += tokensPerName;
            }
        }
        numTokens += 3;
        if (is0301) {
            numTokens += 9;
        }
        return numTokens;
    },
} as const;
