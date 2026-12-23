/**
 * Composer 发送链附件扫描服务端口（服务规则整改 §一表 8 + R8）：发送门闩
 * `evaluateSendIntent` 与区间扫描编排 `scanForSend` 的对外协议。零件本体
 * （ComposerSendPolicy / AttachmentScanner）已收回
 * `internal/domain/component/chat`；区间扫描编排住
 * `internal/domain/manager/chat/composer-send-scan.manager`。
 *
 * @module api/service/chat/port/composer-scan
 */

import type { MessageAttachment } from "@/api/model/message/message-attachment.schema.js";
import type { ComposerSendIntent, ComposerSendIntentInput } from "@/api/model/chat/composer-send-intent.js";
import type { ComposerDraftTokenRange } from "@/api/model/chat/composer-draft.schema.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { ComposerSendScanOutcome } from "@/internal/domain/manager/chat/composer-send-scan.manager.js";

export type { ComposerSendIntent, ComposerSendIntentInput };

/** 附件扫描服务（发送门闩 + 发送链 `@path` / `$技能` 扫描与区间编排）。 */
export interface ChatAttachmentScanService {
    /** 全量扫描正文里的 `@path` 与 `$技能` token（atPaths 在前、skills 在后，与原调用点拼接顺序逐位一致）。 */
    scanAttachments(text: string): MessageAttachment[];

    /** 发送门闩判定（ComposerSendPolicy.evaluate 逐字转调；hasSendable 三通道 + resume 放行 + sendDisabled 组合）。 */
    evaluateSendIntent(input: ComposerSendIntentInput): ComposerSendIntent;

    /** R8 发送链区间扫描编排（三段链：区间扫描 ∪ 掩码全量 → mergeByPath；区间换算到 trim 后坐标）。 */
    scanForSend(params: { sessionId: string; text: string; confirmedRanges: readonly ComposerDraftTokenRange[] }): Promise<Result<ComposerSendScanOutcome, AppError>>;
}
