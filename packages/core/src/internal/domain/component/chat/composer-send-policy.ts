/**
 * Composer 发送门闩 / 入参清洗策略（T-ATD* / T-CR3）。
 *
 * @module domain/component/chat/composer-send-policy
 */

import {AttachmentScanner} from "@/internal/domain/component/chat/attachment/attachment-scanner.js";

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

/** 发送门闩策略。 */
export const ComposerSendPolicy = {

    /**
     * nm-style: keep-public — 发送门闩判据（hasSendable 三通道：正文非空 / @路径与技能扫描计数 / 批注草稿；resume 放行与 sendDisabled 组合逻辑）由本方法承载；唯一生产调用方 api/service/chat 的 composer-scan.service（ChatAttachmentScanService.evaluateSendIntent，跨端转出口）只透传结果。
     */
    evaluate(input: ComposerSendIntentInput): ComposerSendIntent {
        const content = input.text.trim();
        const scannedCount = AttachmentScanner.scanAtPaths(input.text).length + AttachmentScanner.scanSkills(input.text).length;
        const hasSendable = content !== "" || scannedCount > 0 || input.hasAnnotateDrafts === true;
        const allowResumeWithoutInput = !hasSendable && input.canResumeWithoutInput;
        const hasModel = input.hasModel !== false;
        const running = input.running === true;
        const sendDisabled = !hasModel || (!running && !hasSendable && !input.canResumeWithoutInput);
        return {hasSendable, allowResumeWithoutInput, attachOnly: [], sendDisabled};
    },
} as const;

