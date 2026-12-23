/**
 * 消息正文编解码（MessageContentCodec）：parse 只做 JSON.parse 与根形状兜底，
 * 未知块类型原样透传。
 *
 * @module domain/component/message/message-content.codec
 */

import { Guards } from "@/api/common/util/guards.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { MessageContent } from "@/api/model/message/content-block.js";

export const MessageContentCodec = {
    /** JSON 文本 → 正文；非 JSON 或缺少 blocks 数组归 `CHAT_MESSAGE_CORRUPT`。 */
    parse(json: string): Result<MessageContent, AppError> {
        let parsed: unknown;
        try {
            parsed = JSON.parse(json);
        } catch {
            return Result.err(new AppError("CHAT_MESSAGE_CORRUPT", { detail: "content_json 不是合法 JSON", field: "content_json" }));
        }
        if (!Guards.isRecord(parsed) || !Array.isArray(parsed.blocks)) {
            return Result.err(new AppError("CHAT_MESSAGE_CORRUPT", { detail: "content_json 缺少 blocks 数组", field: "content_json" }));
        }
        return Result.ok(parsed as unknown as MessageContent);
    },

    /** 正文 → 存储 JSON 文本。 */
    stringify(content: MessageContent): string {
        return JSON.stringify(content);
    },
} as const;
