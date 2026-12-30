/**
 * Composer 发送门闩入参/判定结果类型（公开类型层）。
 *
 * 判定本体 `ComposerSendPolicy.evaluate` 在
 * `internal/domain/component/chat/composer-send-policy`（零件层），经
 * `ChatAttachmentScanService.evaluateSendIntent` 暴露。
 *
 * @module api/model/chat/composer-send-intent
 */

import type { ComposerDraftTokenRange } from "./composer-draft.schema.js";
import type { MessageAttachment } from "@/api/model/message/message-attachment.schema.js";

export type ComposerSendIntentInput = {
    text: string;
    canResumeWithoutInput: boolean;
    hasAnnotateDrafts?: boolean;
    hasModel?: boolean;
    running?: boolean;
};

export type ComposerSendIntent = {
    hasSendable: boolean;
    allowResumeWithoutInput: boolean;
    attachOnly: readonly [];
    sendDisabled: boolean;
};

/** 发送链区间扫描产物（空区间时为固定空对象，调用方可直接判空）。 */
export type ComposerSendScanOutcome = {
    readonly attachments: readonly MessageAttachment[];
    readonly excludedScanRanges: readonly ComposerDraftTokenRange[];
};
