/**
 * Desktop renderer 对 `@novel-master/core/model/chat` 与 `@novel-master/core/service/chat` 的具名薄再导出。
 * 禁止 `export *`；禁止 create*Service 等 runtime 工厂。
 *
 * 类型优先用 `@shared/ipc-types` DTO（如 `ChatMessageDto` / `ContentBlockDto` /
 * `AnnotateDraftDto` / `MessageAttachmentDto`）；下列 domain 类型供迁移过渡。
 *
 * 对象装配改道：核心包服务单例出口已撤（方案「带业务的零件」表），值成员改经
 * `@novel-master/core/registry` 常驻行取——行名 annotateDraft / chatParts /
 * chatPresentation 跨 install 换代保留，与原模块级单例同生命周期；成员名与原单例
 * 逐一相同，消费点零改动。AttachmentXmlCodec 已随零件搬核心内部（internal
 * Component），不再对外转出（desktop 内无消费点）。
 */

import { type CoreSet, CoreServices } from "@novel-master/core/registry";

export type { ChatMessageClassifier, ChatMessageData, ContentBlock, MessageAttachment } from "@novel-master/core/model/message";
export type { AnnotateDraft, ComposerDraftTokenRange } from "@novel-master/core/model/chat";
export type { AtPathRef } from "@novel-master/core/model/chat";
export type { RollbackMode } from "@novel-master/core/model/message";

export { AttachmentChip } from "@novel-master/core/model/chat/presentation/attachment-chip";
export { ToolSummary } from "@novel-master/core/model/chat/presentation/tool-summary";
export { TextBlocks } from "@novel-master/core/model/message";
export { ComposerDraftSchema } from "@novel-master/core/model/chat";

export const annotateDraftService = CoreServices.get("annotateDraftService");
export const ChatParts = CoreServices.get("chatPartsService");
// 显式注解（TS2883）：端口类型不经核心包出口转出，推断类型声明 emit 具不了名。
export const ChatPresentationService: CoreSet["chatPresentationService"] = CoreServices.get("chatPresentationService");
