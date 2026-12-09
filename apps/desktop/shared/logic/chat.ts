/**
 * Desktop renderer 对 `@novel-master/core/model/chat` 与 `@novel-master/core/service/chat` 的具名薄再导出。
 * 禁止 `export *`；禁止 create*Service 等 runtime 工厂。
 *
 * 类型优先用 `@shared/ipc-types` DTO（如 `ChatMessageDto` / `ContentBlockDto` /
 * `AnnotateDraftDto` / `MessageAttachmentDto`）；下列 domain 类型供迁移过渡。
 */

export type { AnnotateDraft, ChatMessage, ChatMessageData, ComposerDraftTokenRange, ContentBlock, MessageAttachment } from "@novel-master/core/model/chat";
export type { AtPathRef } from "@novel-master/core/model/chat";
export type { RollbackMode } from "@novel-master/core/model/chat";

export { AttachmentXmlCodec, annotateDraftService, ChatParts } from "@novel-master/core/service/chat";
export { ComposerSendPolicy, composerAtPath, composerChips, ChatLinkResolver, SkillToolRefResolver, MessageMetadata, RollbackConfirmView, VfsToolFilePath } from "@novel-master/core/common";
export { AttachmentChip } from "@novel-master/core/model/chat/presentation/attachment-chip";
export { ToolSummary } from "@novel-master/core/model/chat/presentation/tool-summary";
export { ComposerDraftSchema, TextBlocks } from "@novel-master/core/model/chat";
export { ChatPresentationService } from "@novel-master/core/service/chat";
