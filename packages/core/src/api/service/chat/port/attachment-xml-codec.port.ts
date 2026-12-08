/**
 * 附件 XML 编解码服务 port（layer-exports-plan §3.2 chat 行 H1 §4-29）：应用侧
 * 调用的 codec 成员的对外协议边界，方法体逐字转调
 * `domain/component/chat/attachment/attachment-xml-codec` 本体——XML 形态不变
 * （decode 成员已随 `ChatPartsService.decodeAnnotateDrafts` 归位，见 chat-parts.port）。
 *
 * @module api/service/chat/port/attachment-xml-codec
 */

import type { AnnotateDraft } from "@/internal/domain/model/chat/annotate-draft.schema.js";
import type { MessageAttachment } from "@/internal/domain/model/chat/message-attachment.schema.js";

/** 附件 XML 编解码服务（无状态纯规则，单例经服务出口转出）。 */
export interface AttachmentXmlCodecService {
    /** 由文件形批注草稿构造落库附件（`AttachmentXmlCodec.encodeAnnotateAttachment` 转调；`source:user_ops` + `action:annotate` 与行号标签口径不变）。 */
    encodeAnnotateAttachment(draft: AnnotateDraft): MessageAttachment;
}
