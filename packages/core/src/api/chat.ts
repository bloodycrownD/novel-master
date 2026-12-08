export type { ChatProject } from "../internal/domain/model/chat/project.js";
export type { ChatSession } from "../internal/domain/model/chat/session.js";
export type {
    ChatMessageData,
    MessageAttachment,
    MessageContent,
} from "../internal/domain/model/chat/message.js";
export { MessageAttachmentSchema } from "../internal/domain/model/chat/message-attachment.schema.js";
export type {
    AnnotateDraft,
    SendAnnotateDraft,
} from "../internal/domain/model/chat/annotate-draft.schema.js";
export type {
    SessionAgentConfig,
    SessionAgentConfigPatch,
} from "../internal/domain/model/chat/session-agent-config.js";
export { ComposerDraftSchema } from "../internal/domain/model/chat/composer-draft.schema.js";
export type {
    /** Composer 草稿中的确认胶囊区间（`[start, end)`，UTF-16 码元偏移）。 */
    ComposerDraftTokenRange,
} from "../internal/domain/model/chat/composer-draft.schema.js";
export {
    ATTACH_PROMPT_CHAR_BUDGET,
} from "../internal/domain/component/chat/attachment/attach-budget.js";
export { PromptAssembler } from "../internal/domain/manager/chat/prompt-assembler.manager.js";
export { AttachmentXmlCodec } from "../internal/domain/component/chat/attachment/attachment-xml-codec.js";
export { AttachmentScanner } from "../internal/domain/component/chat/attachment/attachment-scanner.js";
export type {
    ContentBlock,
    ToolUseBlock,
    ToolResultBlock,
} from "../internal/domain/model/chat/content-block.js";
export { TextBlocks } from "../internal/domain/component/chat/content/text-blocks.js";
export { MessageMetadata } from "../internal/domain/model/chat/message-metadata.js";
export { ChatLinkResolver } from "../internal/domain/component/chat/resolve-chat-link-target.js";
export { ComposerSendPolicy } from "../internal/domain/component/chat/composer/composer-send-policy.js";
export { composerChips } from "../internal/domain/component/chat/composer/composer-chips.js";
export { composerAtPath } from "../internal/domain/component/chat/composer/composer-at-path.js";
export type { AtPathRef } from "../internal/domain/component/chat/composer/composer-at-path.js";
export { chatAnnotateDraftStore } from "../internal/domain/manager/chat/chat-annotate-draft-store.manager.js";
export {
    USER_VFS_TURN_ACK_TEXT,
    userVfsTurnStorage,
} from "../internal/domain/component/chat/vfs-turn/user-vfs-turn-constants.js";
export { ChatMessage } from "../internal/domain/component/chat/message/chat-message.js";
export type { ChatMessageKey } from "../internal/domain/component/chat/i18n/keys.js";
export { ChatServiceFactory } from "../internal/bootstrap/chat/chat-service-factory.js";
export type { ChatServicesSessionDeps } from "../internal/bootstrap/chat/chat-service-factory.js";
// —— agent run 时段的 runtime 管理器类型（阶段二对外别名，成组转出）——
// run-agent-turn 的 runtime 端口在阶段二收窄到管理器：会话建子会话（createSubSession）
// 与压缩执行（listMessageHeadersBySession / listBySessionFromSeq）走管理器独有方法。
// 两端 runtime 装配的 sessions / messages 字段以这两个别名声明（值由
// ChatServiceFactory.createBundle 产出的管理器实例承担）；实现类名
// DefaultSessionManager / DefaultMessageManager 留在 internal，应用只认别名。
export type SessionRuntimeSlice =
    import("../internal/domain/manager/chat/session.manager.js").DefaultSessionManager;
export type MessageRuntimeSlice =
    import("../internal/domain/manager/chat/message.manager.js").DefaultMessageManager;
// 归属例外（check-public-ownership）：VFS 工具卡路径解析，desktop/mobile
// 的 transcript 消费方都在 chat 门面取（domain/tool 无独立出口）。
export { VfsToolFilePath } from "../internal/domain/component/tool/vfs-tool-file-path.js";
export { SkillToolRefResolver } from "../internal/domain/component/chat/skill-tool-ref.js";
export type { SkillToolRef } from "../internal/domain/model/chat/content-block.js";
export type {
    UserVfsTurnService,
    UserVfsTurnOp,
} from "./service/chat/port/user-vfs-turn.port.js";
export type { MessageService } from "./service/chat/port/message.port.js";
export type { SessionService } from "./service/chat/port/session.port.js";
export type { ProjectService } from "./service/chat/port/project.port.js";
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
} from "./service/chat/port/usage-stats.port.js";
export type { MessageTranscriptEffectsService } from "./service/chat/port/message-transcript-effects.port.js";
// chat 域展示层：实现住 internal/domain/component/chat/presentation/，
// 对外经本门面；`./domain/chat/presentation/*` 通配出口的逐文件薄桶
// （api/model/chat/presentation/）按真实消费另行收窄转出。
export {ToolSummary} from "../internal/domain/component/chat/presentation/tool-summary.js";
export {AttachmentChip} from "../internal/domain/component/chat/presentation/attachment-chip.js";
export {RollbackConfirmView} from "../internal/domain/component/chat/presentation/rollback-confirm.js";
export type { RollbackMode } from "../internal/domain/component/chat/presentation/rollback-confirm.js";
