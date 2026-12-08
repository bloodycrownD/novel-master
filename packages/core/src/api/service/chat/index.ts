/**
 * chat 域服务出口（`@novel-master/core/service/chat`）：chat 域全部端口与
 * 带规则零件的临时安置面（layer-exports-plan §3.2 chat 行 svc + H1 段）。
 *
 * 归位后撤出的临时面：PromptAssembler（§4-20，已撤）、
 * ComposerSendPolicy（§4-23）、composerAtPath / composerChips（§4-24）、
 * ChatLinkResolver（§4-25）、SkillToolRefResolver（§4-26）、ChatMessage 值判定
 * （§4-27）、MessageMetadata（§4-28）、VfsToolFilePath（§4-30）、
 * userVfsTurnStorage / USER_VFS_TURN_ACK_TEXT（§4-31，生产零消费已撤面）
 * ——apps 改调服务方法后逐个撤出。已归位：SessionRuntimeSlice /
 * MessageRuntimeSlice 别名（§4-33，runtime 字段改引 SessionService /
 * MessageService 端口类型）、AttachmentScanner → ChatAttachmentScanService、
 * AttachmentXmlCodec → AttachmentXmlCodec 单例（§4-29，encode 成员逐字转调；
 * decode 成员随 ChatParts.decodeAnnotateDrafts）、
 * ToolSummary / AttachmentChip / RollbackConfirmView → ChatPresentationService
 * （webview 例外保留 ./model/chat/presentation/* 3 桶通配）。
 *
 * @module api/service/chat
 */

export type { SessionService } from "./port/session.port.js";
export type { MessageService } from "./port/message.port.js";
// run 时段 runtime 读口（§4-33 窄接口）：sessions/messages 字段类型，值由
// ChatServiceFactory.createBundle 产出的管理器实例承担，实现类名留在 internal。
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
export type {
    ComposerSendIntentService,
    ComposerSendIntentInput,
    ComposerSendIntent,
} from "./port/composer-send-intent.port.js";
export { DefaultComposerSendIntentService } from "./impl/composer-send-intent.service.js";
export { ChatAttachmentScanService } from "./impl/composer-scan.service.js";
export { ChatPresentationService } from "./impl/presentation.service.js";
export { annotateDraftService } from "./impl/annotate-draft.service.js";
export type { AnnotateDraftService } from "./port/annotate-draft.port.js";
// chat 零件服务（§4-24~30 归位后）：composer `@路径` / chip、聊天链接、技能卡、
// 消息值判定、元数据、附件 XML、工具卡路径经本单例逐字转调，零件本体不再转出。
export type { ChatPartsService, ChatMessageLike, MessageMetadata } from "./port/chat-parts.port.js";
export { ChatParts } from "./impl/chat-parts.service.js";
// 附件 XML 编解码服务（§4-29 归位后）：批注附件 encode 成员逐字转调，
// codec 本体不再转出（decode 成员随 ChatParts.decodeAnnotateDrafts）。
export type { AttachmentXmlCodecService } from "./port/attachment-xml-codec.port.js";
export { AttachmentXmlCodec } from "./impl/attachment-xml-codec.service.js";

