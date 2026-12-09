/**
 * Composer 发送链附件扫描服务端口（layer-exports-plan §4-21 H1）：
 * `scanAttachments(text)` = scanAtPaths + scanSkills 的逐字转调协议；实现转调
 * `AttachmentScanner` 本体，正则不动。按 path 去重合并已改
 * `@novel-master/core/common` 直接导出（AttachmentScanner.mergeByPath），
 * 不再占端口成员。
 *
 * @module api/service/chat/port/composer-scan
 */

import type { MessageAttachment } from "@/api/model/chat/message-attachment.schema.js";

/** 附件扫描服务（发送链 `@path` / `$技能` 扫描）。 */
export interface ChatAttachmentScanService {
    /** 全量扫描正文里的 `@path` 与 `$技能` token（atPaths 在前、skills 在后，与原调用点拼接顺序逐位一致）。 */
    scanAttachments(text: string): MessageAttachment[];
}
