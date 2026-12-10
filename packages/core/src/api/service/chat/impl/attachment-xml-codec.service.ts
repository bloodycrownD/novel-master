/**
 * 附件 XML 编解码服务实现（layer-exports-plan §3.2 chat 行 H1 §4-29）：方法体
 * 一行转调 `domain/component` codec 本体——参数原样、返回原对象、XML 形态不变。
 *
 * @module api/service/chat/impl/attachment-xml-codec
 */

import { AttachmentXmlCodec as AttachmentXmlCodecComponent } from "@/internal/domain/component/chat/attachment/attachment-xml-codec.js";
import type { AttachmentXmlCodecService } from "../port/attachment-xml-codec.port.js";

/** 无状态纯规则单例（双端测试与宿主共用同一 codec 本体）。 */
export class DefaultAttachmentXmlCodecService implements AttachmentXmlCodecService {
    encodeAnnotateAttachment(draft: Parameters<AttachmentXmlCodecService["encodeAnnotateAttachment"]>[0]) {
        return AttachmentXmlCodecComponent.encodeAnnotateAttachment(draft);
    }
}

export const AttachmentXmlCodec = new DefaultAttachmentXmlCodecService();
