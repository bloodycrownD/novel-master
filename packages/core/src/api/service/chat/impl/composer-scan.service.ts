/**
 * Composer 发送链附件扫描服务实现（服务规则整改 §一表 8 + R8）：方法体为
 * 零件本体成员的逐字转调（参数原样、返回原对象、去重键与正则不动）——
 * 端口协议边界，不是单行转手 wrapper。
 *
 * @module api/service/chat/impl/composer-scan
 */

import { AttachmentScanner } from "@/internal/domain/component/chat/attachment/attachment-scanner.js";
import { ComposerSendPolicy } from "@/internal/domain/component/chat/composer-send-policy.js";
import { ComposerSendScan } from "@/internal/domain/manager/chat/composer-send-scan.manager.js";
import type { MessageAttachment } from "@/api/model/chat/message-attachment.schema.js";
import type { ComposerSendIntent, ComposerSendIntentInput } from "@/api/model/chat/composer-send-intent.js";
import type { ComposerDraftTokenRange } from "@/api/model/chat/composer-draft.schema.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { ComposerSendScanOutcome } from "@/internal/domain/manager/chat/composer-send-scan.manager.js";
import type { ChatAttachmentScanService as ChatAttachmentScanServicePort } from "../port/composer-scan.port.js";

/** 无状态扫描单例（发送链门闩与区间编排经本单例暴露）。 */
export class DefaultChatAttachmentScanService implements ChatAttachmentScanServicePort {
    scanAttachments(text: string): MessageAttachment[] {
        return [...AttachmentScanner.scanAtPaths(text), ...AttachmentScanner.scanSkills(text)];
    }

    // nm-style: keep-public — R4 跨层唯一入口：ComposerSendPolicy 住 core internal，生产调用方在 desktop IPC 与 mobile repo 经端口消费，薄门面保留。
    evaluateSendIntent(input: ComposerSendIntentInput): ComposerSendIntent {
        return ComposerSendPolicy.evaluate(input);
    }

    scanForSend(params: { sessionId: string; text: string; confirmedRanges: readonly ComposerDraftTokenRange[] }): Promise<Result<ComposerSendScanOutcome, AppError>> {
        return ComposerSendScan.scanForSend(params);
    }
}

export const ChatAttachmentScanService = new DefaultChatAttachmentScanService();
