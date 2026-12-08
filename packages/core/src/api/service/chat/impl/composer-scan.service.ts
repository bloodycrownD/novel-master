/**
 * Composer 发送链附件扫描服务实现（layer-exports-plan §4-21 H1）：方法体为
 * `AttachmentScanner` 本体成员的逐字转调（参数原样、返回原对象、去重键与
 * 正则不动）——端口协议边界，不是单行转手 wrapper。
 *
 * @module api/service/chat/impl/composer-scan
 */

import { AttachmentScanner } from "@/internal/domain/component/chat/attachment/attachment-scanner.js";
import type { MessageAttachment } from "@/internal/domain/model/chat/message-attachment.schema.js";
import type { ChatAttachmentScanService as ChatAttachmentScanServicePort } from "../port/composer-scan.port.js";

export const ChatAttachmentScanService = {
    scanAttachments(text: string): MessageAttachment[] {
        return [...AttachmentScanner.scanAtPaths(text), ...AttachmentScanner.scanSkills(text)];
    },

    mergeAttachments(existing: readonly MessageAttachment[], incoming: readonly MessageAttachment[]): MessageAttachment[] {
        return AttachmentScanner.mergeByPath(existing, incoming);
    },
} as const satisfies ChatAttachmentScanServicePort;
