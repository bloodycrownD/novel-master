/**
 * chat 域服务出口（`@novel-master/core/service/chat`）：chat 域全部端口与
 * 服务单例。服务规则整改后，原 `@novel-master/core/common` 直接导出的 chat
 * 零件（composerAtPath / composerChips / ComposerSendPolicy / ChatLinkResolver /
 * SkillToolRefResolver / MessageMetadata / VfsToolFilePath / AttachmentScanner
 * 的 mergeByPath / RollbackConfirmView / MessageBodyText）全部收回
 * `internal/domain/component/chat`，经本域服务成员暴露：ChatParts（零件成员
 * 逐字 + R9 chatLinkRoute/isHttpLink + R18 applyTextEdit）、
 * ChatAttachmentScanService（scanAttachments / evaluateSendIntent /
 * scanForSend）；R20 回滚与草稿处理合并成员 rollbackWithDraft 在
 * `@novel-master/core/service/session-fs`。
 * 已归位：SessionRuntimeService / MessageRuntimeService 切片门面（§5.2，
 * ChatServiceFactory.createBundle 交付门面服务实例）、AttachmentScanner →
 * ChatAttachmentScanService、AttachmentXmlCodec → AttachmentXmlCodec 单例
 * （encode 成员逐字转调；decode 成员随 ChatParts.decodeAnnotateDrafts）、
 * ToolSummary / AttachmentChip / RollbackConfirmView → ChatPresentationService
 * （webview 例外保留 ./model/chat/presentation/* 3 桶通配）。
 *
 * @module api/service/chat
 */

export type { SessionService } from "./port/session.port.js";
export type { MessageService } from "./port/message.port.js";
// run 时段 runtime 读口（§5.2 切片门面）：sessions/messages 字段类型，值由
// ChatServiceFactory.createBundle 交付的门面服务实例承担。
export type { SessionRuntimeService, MessageRuntimeService } from "./port/runtime-slice.port.js";
export type { ProjectService } from "./port/project.port.js";
export type {
    UsageStatsService,
    UsageStatsRange,
    UsageStatsFilter,
    UsageStatsSummary,
    UsageStatsBucket,
    UsageStatsModelRow,
    UsageStatsRequestRow,
    UsageStatsRequestPage,
    UsageStatsRequestPageQuery,
    SessionUsageDetail,
} from "./port/usage-stats.port.js";
export type { MessageTranscriptEffectsService } from "./port/message-transcript-effects.port.js";
export type {
    UserVfsTurnService,
    UserVfsTurnOp,
    UserVfsTurnExecuteResult,
} from "./port/user-vfs-turn.port.js";
export { ChatAttachmentScanService } from "./impl/composer-scan.service.js";
export { ChatPresentationService } from "./impl/presentation.service.js";
export { annotateDraftService } from "./impl/annotate-draft.service.js";
export type { AnnotateDraftService } from "./port/annotate-draft.port.js";
// chat 零件服务：composer `@路径` / chip、聊天链接（resolve / isHttpLink /
// notFoundMessage / R9 chatLinkRoute）、技能卡、消息值判定、元数据读取、回滚
// 确认 descriptor、正文提取（fromBlocks）、R18 消息编辑合并（applyTextEdit）、
// 工具卡路径（toolCardPath）经本单例逐字转调，零件本体收回 internal 不再转出。
export type { ChatPartsService, ChatMessageLike, ChatLinkRouteParams, MessageMetadata } from "./port/chat-parts.port.js";
export { ChatParts } from "./impl/chat-parts.service.js";
// 附件 XML 编解码服务：批注附件 encode 成员逐字转调，
// codec 本体不再转出（decode 成员随 ChatParts.decodeAnnotateDrafts）。
export type { AttachmentXmlCodecService } from "./port/attachment-xml-codec.port.js";
export { AttachmentXmlCodec } from "./impl/attachment-xml-codec.service.js";
