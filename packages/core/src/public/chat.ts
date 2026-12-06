export type { ChatProject } from "../domain/model/chat/project.js";
export type {
    ProjectAgentConfig,
    ProjectAgentConfigPatch,
    ProjectAgentMode,
} from "../domain/model/chat/project-agent-config.js";
export type { ChatSession, ChatSessionCopyStatus } from "../domain/model/chat/session.js";
export type {
    SessionAgentConfig,
    SessionAgentConfigPatch,
} from "../domain/model/chat/session-agent-config.js";
/** package-exports-t0 明确断言的公共契约，不随 fake-public 清理删除。 */
export { sessionAgentConfigSchema } from "../domain/model/chat/session-agent-config.schema.js";
export type {
    ChatMessageData,
    MessageAttachment,
    MessageContent,
} from "../domain/model/chat/message.js";
export {
    MessageAttachmentSchema,
    messageAttachmentSchema,
    messageAttachmentsSchema,
} from "../domain/model/chat/message-attachment.schema.js";
export type { MessageAttachmentAction } from "../domain/model/chat/message-attachment.schema.js";
export { AnnotateDraftSchema } from "../domain/model/chat/annotate-draft.schema.js";
export type {
    AnnotateDraft,
    SendAnnotateDraft,
} from "../domain/model/chat/annotate-draft.schema.js";
export { ComposerDraftSchema } from "../domain/model/chat/composer-draft.schema.js";
export type {
    ComposerDraft,
    /** Composer 草稿中的确认胶囊区间（`[start, end)`，UTF-16 码元偏移）。 */
    ComposerDraftTokenRange,
} from "../domain/model/chat/composer-draft.schema.js";
export {
    ATTACH_PROMPT_CHAR_BUDGET,
} from "../domain/component/chat/attachment/attach-budget.js";
export { UserMessageFormatter } from "../domain/component/chat/prompt/user-message-formatter.js";
export { PromptAssembler } from "../domain/manager/chat/prompt-assembler.js";
export { attachmentPath } from "../domain/component/chat/message/attachment-path.js";
export { AttachmentXmlCodec } from "../domain/component/chat/attachment/attachment-xml-codec.js";
export { promptPathSeen } from "../domain/component/chat/attachment/prompt-path-seen.js";
export { AttachmentScanner } from "../domain/component/chat/attachment/attachment-scanner.js";
export type {
    ContentBlock,
    TextBlock,
    ImageBlock,
    ImageSource,
    ToolUseBlock,
    ToolResultBlock,
    ThinkingBlock,
    RedactedThinkingBlock,
} from "../domain/model/chat/content-block.js";
export { TextBlocks } from "../domain/component/chat/content/text-blocks.js";
export { MessageContentParse } from "../domain/component/chat/content/parse-message-content.js";
export { MessageCliFormat } from "../domain/component/chat/content/format-message-cli.js";
export { MessageMetadata } from "../domain/model/chat/message-metadata.js";
export { ChatLinkResolver } from "../domain/component/chat/resolve-chat-link-target.js";
export { ComposerSendPolicy } from "../domain/component/chat/composer/composer-send-policy.js";
export { composerChips } from "../domain/component/chat/composer/composer-chips.js";
export { composerAtPath } from "../domain/component/chat/composer/composer-at-path.js";
export type { AtPathRef } from "../domain/component/chat/composer/composer-at-path.js";
export { chatAnnotateDraftStore } from "../domain/manager/chat/chat-annotate-draft-store.js";
export {
    USER_VFS_TURN_ACK_TEXT,
    userVfsTurnStorage,
} from "../domain/component/chat/vfs-turn/user-vfs-turn-constants.js";
export { ChatMessage } from "../domain/component/chat/message/chat-message.js";
export type { ChatMessageDescriptor, ChatMessageKey } from "../domain/component/chat/i18n/keys.js";
export { ChatServiceFactory } from "../service/chat/chat-service-factory.js";
export type { ChatServicesSessionDeps } from "../service/chat/chat-service-factory.js";
// 归属例外（check-public-ownership）：VFS 工具卡路径解析，desktop/mobile
// 的 transcript 消费方都在 chat 门面取（domain/tool 无独立出口）。
export { VfsToolFilePath } from "../domain/component/tool/vfs-tool-file-path.js";
export { SkillToolRefResolver } from "../domain/component/chat/skill-tool-ref.js";
export type { SkillToolRef } from "../domain/model/chat/content-block.js";
export type {
    UserVfsTurnService,
    UserVfsTurnOp,
    UserVfsTurnToolSpec,
    UserVfsTurnExecuteResult,
} from "../service/chat/user-vfs-turn.port.js";
export type { ProjectService } from "../service/chat/project.port.js";
export type { SessionService } from "../service/chat/session.port.js";
export type { MessageService } from "../service/chat/message.port.js";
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
    SessionUsageLastRequest,
} from "../service/chat/usage-stats.port.js";
export type {
    MessageTranscriptEffectsService,
    SetMessageFloorResult,
} from "../service/chat/message-transcript-effects.port.js";
// chat 域展示层（domain/chat/presentation；原 presentation/chat 顶级层降级并入）。
export {ToolSummary} from "../domain/component/chat/presentation/tool-summary.js";
export {AttachmentChip} from "../domain/component/chat/presentation/attachment-chip.js";
export type {StatusChipLabelOptions} from "../domain/component/chat/presentation/attachment-chip.js";
export type {AttachmentChipDescriptor} from "../domain/component/chat/presentation/attachment-chip.js";
export {CHIP_TEMPLATE_KEY, CHIP_BARE_KEY} from "../domain/component/chat/presentation/chip-keys.js";
export {RollbackConfirmView} from "../domain/component/chat/presentation/rollback-confirm.js";
export type {
    RollbackMode,
    RollbackConfirmKind,
    RollbackConfirmDescriptor,
} from "../domain/component/chat/presentation/rollback-confirm.js";
