/**
 * 发送门闩判定服务（`@novel-master/core/service/chat`）：impl 逐字转调
 * component/chat/composer/composer-send-policy.ts 本体（layer-exports-plan
 * §4-23）——判定规则不进出口面，服务承载协议边界。
 *
 * @module service/chat/impl/composer-send-intent.service
 */

import { ComposerSendPolicy } from "@/internal/domain/component/chat/composer/composer-send-policy.js";
import type { ComposerSendIntentService } from "../port/composer-send-intent.port.js";

export const DefaultComposerSendIntentService: ComposerSendIntentService = {
    evaluateSendIntent: (input) => ComposerSendPolicy.evaluate(input),
};
