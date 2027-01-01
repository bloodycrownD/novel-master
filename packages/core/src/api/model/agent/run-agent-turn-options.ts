/**
 * 一轮聊天发送的选项：三端（手机端 / 桌面端 / 命令行）交给 {@link AgentTurnService.run} 的发送侧输入——
 * 发送方式（流式、空续跑）、输入框带来的附件 / 确认胶囊区间 / 批注草稿，以及几个阶段回调。
 * 只放数据形状，不带行为。
 *
 * @module api/model/agent/run-agent-turn-options
 */

import type {AgentDefinition} from "@/api/model/agent/agent-definition.js";
import type {Session} from "@/api/model/session/session.js";
import type {ComposerDraftTokenRange} from "@/api/model/chat/composer-draft.schema.js";
import type {AnnotateDraft} from "@/api/model/chat/annotate-draft.schema.js";
import type {MessageAttachment} from "@/api/model/message/message-attachment.schema.js";
import type {LlmStreamEvent} from "@/api/model/llm/index.js";

/** {@link RunAgentTurnOptions.onAfterResolveModel} 的解析上下文快照。 */
export interface RunAgentTurnAfterResolveContext {
    readonly session: Session;
    readonly definition: AgentDefinition;
    readonly savedModelId: string;
    readonly workspaceModelId: string;
    readonly stream: boolean;
}

export interface RunAgentTurnOptions {
    readonly stream?: boolean;
    /**
     * 空 content 续跑且末条为 user（含 App Composer 空发）。
     * 跳过「content 非空」校验；不 append user。
     * workplace 已不再走附件通道，故无 workplace 差集概念；该能力仅为三端共用的空续跑兼容。
     *
     * 三端共用（mobile/desktop/CLI）的空续跑能力，保留不动。
     */
    readonly allowResumeWithoutInput?: boolean;
    /** CLI stdout 流式回调；App 经 eventBus，通常不传。 */
    readonly onStream?: (event: LlmStreamEvent) => void;
    /**
     * Composer 显式附件；**仅** `source===attach` 生效。
     * 误传的 `user_ops` 预览一律丢弃（filter 保留拦截）；`@` 扫描由 Core 合并。
     * workplace 为历史只读兼容，新数据不再产生。
     *
     * **D9**：发送侧按确认胶囊区间预扫出的附件也经这里进入——合并时位于
     * existing 位（`mergeAttachmentsWithScannedAtPaths` 已有优先），优先于
     * {@link RunAgentTurnOptions.excludedScanRanges} 掩码后的全量扫描结果。
     */
    readonly attachments?: readonly MessageAttachment[];
    /**
     * Composer 确认胶囊区间（`[start, end)`，相对正文；D9 发送链区间感知）。
     *
     * chip 模型（D8）插入不产生分隔空格，贴邻 token（`$A$B` / `@path$技能`）
     * 全量扫描认不出：发送侧已按区间逐段扫描并把结果放进 {@link RunAgentTurnOptions.attachments}
     * （source === 'attach'），本字段只供**全量扫描掩码**——扫描前把区间替换成
     * 等长空白，避免 `$技能` 被并进 `@path`、避免区间内 token 重复扫描。
     * 缺失或空数组 → 全量扫描不掩码，与历史行为逐字节一致。
     * 越界/重叠区间由本段掩码逻辑夹取与过滤。
     */
    readonly excludedScanRanges?: readonly ComposerDraftTokenRange[];
    /**
     * App 本轮未发送批注草稿（文件形 | 消息形联合）；Core 物化为 `action:annotate` 并 **concat** 进落库。
     * 非空时计入 hasInput / shouldAppendNewUser，且禁止空续跑 re-append。
     * Desktop 可继续只传文件形 `AnnotateDraft[]`（联合向后兼容）。
     */
    readonly annotateDrafts?: readonly AnnotateDraft[];
    readonly onUserMessageAppended?: () => void | Promise<void>;
    readonly onAfterResolveModel?: (ctx: RunAgentTurnAfterResolveContext) => void | Promise<void>;
    readonly onRunFailed?: (ctx: {
        readonly stage: string;
        readonly error: unknown;
        readonly session: Session;
        readonly savedModelId?: string;
        readonly stream: boolean
    }) => void;
}
