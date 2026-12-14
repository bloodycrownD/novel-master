/**
 * chat 域服务出口（`@novel-master/core/service/chat`）：chat 域全部端口类型。
 * 服务实例不再经本出口交付——全部进登记表行（方案「核心包行表」）：三真行
 * sessions / messages / usageStats、常驻行 annotateDraft / chatParts /
 * chatAttachmentScan / chatPresentation、内部行 chatAnnotateDraftStore；应用经
 * `CoreServices.get(行名)` 取值，两端不再 import 核心包的实例。项目服务的端口
 * 类型与实现在 `api/service/project`，出口是 `@novel-master/core/service/project`。
 * 服务规则整改后，原 `@novel-master/core/common` 直接导出的 chat 零件
 * （composerAtPath / composerChips / ComposerSendPolicy / ChatLinkResolver /
 * SkillToolRefResolver / MessageMetadata / VfsToolFilePath / AttachmentScanner
 * 的 mergeByPath / RollbackConfirmView / MessageBodyText）全部收回
 * `internal/domain/component/chat`，经 chatParts 行成员暴露（零件成员逐字 +
 * R9 chatLinkRoute/isHttpLink + R18 applyTextEdit）；AttachmentXmlCodec 搬
 * Component 本体（服务端口与实现文件删除，encode 随内部链直用、decode 成员随
 * ChatParts.decodeAnnotateDrafts）；R20 回滚与草稿处理合并成员
 * rollbackWithDraft 在 `@novel-master/core/service/session-fs`。
 * 已归位：SessionRuntimeService / MessageRuntimeService 切片门面（§5.2，
 * sessions / messages 行交付门面服务实例）、AttachmentScanner →
 * chatAttachmentScan 行、ToolSummary / AttachmentChip / RollbackConfirmView →
 * chatPresentation 行（webview 例外保留 ./model/chat/presentation/* 3 桶通配）。
 *
 * @module api/service/chat
 */

export type { SessionService } from "./port/session.port.js";
export type { MessageService } from "./port/message.port.js";
// run 时段 runtime 读口（§5.2 切片门面）：sessions/messages 行的交付面类型，
// 由登记表 sessions / messages 行交付的门面服务实例承担。
export type { SessionRuntimeService, MessageRuntimeService } from "./port/runtime-slice.port.js";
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
export type { AnnotateDraftService } from "./port/annotate-draft.port.js";
// chat 零件服务端口：composer `@路径` / chip、聊天链接（resolve / isHttpLink /
// notFoundMessage / R9 chatLinkRoute）、技能卡、消息值判定、元数据读取、回滚
// 确认 descriptor、正文提取（fromBlocks）、R18 消息编辑合并（applyTextEdit）、
// 工具卡路径（toolCardPath）；值经登记表 chatParts 行取。
export type { ChatPartsService, ChatMessageLike, ChatLinkRouteParams, MessageMetadata } from "./port/chat-parts.port.js";
