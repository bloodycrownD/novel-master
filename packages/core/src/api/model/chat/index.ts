/**
 * chat 域数据契约出口（`@novel-master/core/model/chat`）：消息 / 会话 / 项目
 * 数据类型、zod schema、字面构造器与流式公式派生（layer-exports-plan §3.2
 * chat / format 行的 mdl 段）。带规则的零件与服务端口走 `@novel-master/core/service/chat`。
 *
 * `type ChatMessage` / `type RollbackMode` 是类型形态转出：值的判定规则
 * （H1 归位后）走服务，兄弟包测试与 @shared 再导出层的类型标注仍需类型家。
 *
 * @module api/model/chat
 */

export type { ChatProject } from "@/internal/domain/model/chat/project.js";
export type { ChatSession } from "@/internal/domain/model/chat/session.js";
export type { ChatMessageData, MessageAttachment, MessageContent } from "@/internal/domain/model/chat/message.js";
export type { AnnotateDraft, SendAnnotateDraft } from "@/internal/domain/model/chat/annotate-draft.schema.js";
export type { SessionAgentConfig, SessionAgentConfigPatch } from "@/internal/domain/model/chat/session-agent-config.js";
export { ComposerDraftSchema } from "@/internal/domain/model/chat/composer-draft.schema.js";
export type {
    /** Composer 草稿中的确认胶囊区间（`[start, end)`，UTF-16 码元偏移）。 */
    ComposerDraftTokenRange,
} from "@/internal/domain/model/chat/composer-draft.schema.js";
export type { ContentBlock, ToolUseBlock, ToolResultBlock } from "@/internal/domain/model/chat/content-block.js";
export { TextBlocks } from "@/internal/domain/component/chat/content/text-blocks.js";
export type { ChatMessageKey } from "@/internal/domain/component/chat/i18n/keys.js";
export type { SkillToolRef } from "@/internal/domain/model/chat/content-block.js";
export type { AtPathRef } from "@/internal/domain/component/chat/composer/composer-at-path.js";
export type { ChatMessage } from "@/internal/domain/component/chat/message/chat-message.js";
export type { RollbackMode } from "@/internal/domain/component/chat/presentation/rollback-confirm.js";
// —— format 公式段（api/format.ts 的 mdl 部分，无状态公式派生，plan §0.3 放宽）——
export { StreamMetricsLine } from "@/internal/domain/component/format/format-stream-metrics-line.js";
export type { StreamMetricsLineInput, StreamMetricsLineParts } from "@/internal/domain/component/format/format-stream-metrics-line.js";
export { StreamFinalRate } from "@/internal/domain/component/format/stream-final-rate.js";
/**
 * 「基线 + 增量」读值口径的两个纯函数（stream-metrics-native ①）：双端
 * 单元 / hook 共用的单点声明，避免同一公式各写一遍、命名各写一套。
 */
export { StreamTokenAnchor } from "@/internal/domain/component/format/stream-token-anchor.js";
export type { TokenRateSampler } from "@/internal/domain/component/common/sliding-token-rate.js";
