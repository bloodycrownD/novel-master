/**
 * Web tokenizer 的消息计数件（node 驱动自 core 下搬）：把 OpenAI 风格消息拼成
 * Claude 风格提示词串再整串编码——对齐 SillyTavern `countWebTokenizerTokens` 口径。
 * 全仓只有 {@link WebTokenizerFamilyCounter} 一个消费方，随消费方住在驱动里
 * （core 里不再留「只有 node 用的函数」）。
 *
 * @module tokenizer-driver-node/impl/web-tokenizer-prompt
 */

import type { ChatTokenMessage } from "@novel-master/core/model/tokenizer";

/** Web tokenizer 计数：Claude 风格提示词串拼装 + 整串编码。 */
export const WebTokenizerPrompt = {
    /**
   * Counts tokens for chat-style messages via a web tokenizer：先把消息拼成
   * Claude 风格提示词串——system 裸拼、user/human → `Human:`、assistant →
   * `Assistant:`、未知 role 原样保留，无 Assistant 时补尾部引导词——再对整串
   * encode 取长度（ST `countWebTokenizerTokens` 同款两步）。
   */
    count(encode: (text: string) => { length: number }, messages: readonly ChatTokenMessage[]): number {
        const parts: string[] = [];
        for (const msg of messages) {
            const role = msg.role.toLowerCase();
            const content = msg.content ?? "";
            if (role === "system") {
                parts.push(content);
            } else if (role === "user" || role === "human") {
                parts.push(`\n\nHuman: ${content}`);
            } else if (role === "assistant") {
                parts.push(`\n\nAssistant: ${content}`);
            } else {
                parts.push(`\n\n${msg.role}: ${content}`);
            }
        }
        if (!parts.some((p) => p.includes("Assistant:"))) {
            parts.push("\n\nAssistant:");
        }
        return encode(parts.join("").trimStart()).length;
    },
} as const;
