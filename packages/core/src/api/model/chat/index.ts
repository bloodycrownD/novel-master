/**
 * chat 域数据契约出口（`@novel-master/core/model/chat`）：会话 / 项目 / 输入框的
 * 数据类型、zod schema 与流式公式派生。消息的数据类型走 `@novel-master/core/model/message`；
 * 带规则的零件与服务端口走 `@novel-master/core/service/chat`。
 *
 * @module api/model/chat
 */

export type { AnnotateDraft, SendAnnotateDraft } from "./annotate-draft.schema.js";
export type { SessionAgentConfig } from "./session-agent-config.js";
export { ComposerDraftSchema } from "./composer-draft.schema.js";
export type {
    /** Composer 草稿中的确认胶囊区间（`[start, end)`，UTF-16 码元偏移）。 */
    ComposerDraftTokenRange,
} from "./composer-draft.schema.js";
export type { ChatMessageKey } from "./keys.js";
export type { AtPathRef } from "./at-path-ref.js";
export type { ChatLinkRoute, ChatLinkTarget } from "./chat-link-route.js";
export type { SkillToolRef } from "./skill-tool-ref.js";
// —— format 公式段（api/format.ts 的 mdl 部分，无状态公式派生，plan §0.3 放宽）——
export { StreamMetricsLine } from "./format-stream-metrics-line.js";
export type { StreamMetricsLineInput, StreamMetricsLineParts } from "./format-stream-metrics-line.js";
export { StreamFinalRate } from "./stream-final-rate.js";
/**
 * 「基线 + 增量」读值口径的两个纯函数（stream-metrics-native ①）：双端
 * 单元 / hook 共用的单点声明，避免同一公式各写一遍、命名各写一套。
 */
export { StreamTokenAnchor } from "./stream-token-anchor.js";
export type { TokenRateSampler } from "./token-rate-sampler.js";
