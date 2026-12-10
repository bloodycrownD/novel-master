/**
 * Composer 发送门闩入参/判定结果类型（公开类型层）。
 *
 * 判定本体 `ComposerSendPolicy.evaluate` 在
 * `internal/domain/component/chat/composer-send-policy`（零件层），经
 * `ChatAttachmentScanService.evaluateSendIntent` 暴露。
 *
 * @module api/model/chat/composer-send-intent
 */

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
