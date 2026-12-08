/**
 * 发送门闩判定端口（`@novel-master/core/service/chat`）：composer 发送意图
 * 判定的应用消费面（layer-exports-plan §4-23）。判定本体在
 * component/chat/composer/composer-send-policy.ts，impl 逐字转调——门闩判定
 * 与 `attachOnly: readonly []` 返回形态不变。
 *
 * @module service/chat/port/composer-send-intent
 */

import type { ComposerSendIntentInput, ComposerSendIntent } from "@/internal/domain/component/chat/composer/composer-send-policy.js";

export type { ComposerSendIntentInput, ComposerSendIntent };

/** 发送门闩服务（与零件本体同签名）。 */
export type ComposerSendIntentService = {
    evaluateSendIntent(input: ComposerSendIntentInput): ComposerSendIntent;
};
