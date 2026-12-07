/**
 * Chat 能力契约：消息 CRUD / 分叉与会话生命周期（chat 域的对外端口）。
 *
 * 域内 5 个 port 文件（chat / message-transcript-effects / project /
 * usage-stats / user-vfs-turn）合并为本文件：声明拼接、签名与导出面 1:1。
 *
 * 实现由 `api/service/chat/impl` 提供；工具与编排侧依赖本端口，不依赖 service。
 *
 * @module api/service/chat/port
 */

import type { AppError } from "@/internal/errors/app-error.js";
import type { Result } from "@/internal/errors/either.js";
import type { Outcome } from "@/internal/errors/outcome.js";
import type { LongTaskHooks } from "@/internal/domain/component/abort/abort-scope.js";
import type {
    ChatMessageData,
    ChatMessageHeader,
    MessageAttachment,
    MessageContent,
} from "@/internal/domain/model/chat/message.js";
import type { MessageUsage } from "@/internal/domain/model/chat/message-usage.js";
import type { ChatSession } from "@/internal/domain/model/chat/session.js";
import type { SessionAgentConfig, SessionAgentConfigPatch } from "@/internal/domain/model/chat/session-agent-config.js";
import type { SetMessageFloorResult } from "@/internal/domain/manager/chat/message-floor-compensation.manager.js";
import type { ValidateAgentDefinitionOptions } from "@/internal/domain/component/agent/validate-agent-definition.js";
import type { ChatProject } from "@/internal/domain/model/chat/project.js";
import type {
    ProjectAgentConfig,
    ProjectAgentConfigPatch,
} from "@/internal/domain/model/chat/project-agent-config.js";
import type { SessionUsageDetail, UsageStatsBucket, UsageStatsFilter, UsageStatsModelRow, UsageStatsRequestPage, UsageStatsRequestPageQuery, UsageStatsSummary } from "@/internal/domain/model/chat/usage-stats.js";

/**
 * Message CRUD and fork (branch) operations.
 *
 * 大结果集读口返回 `Outcome`：分片边界命中 `hooks.checkpoint` 时给
 * `cancelled` / `replaced`（中断不是错误，不返回半份结果），业务失败给
 * `failed`。未注入 hooks 的调用方拿到的中断分支恒不可达。
 */
export interface MessageService {
    /** `includeHidden: false` 只取可见消息（SQL 层过滤，不解压隐藏行正文）。 */
    listBySession(
        sessionId: string,
        options?: { includeHidden?: boolean },
        hooks?: LongTaskHooks
    ): Promise<Outcome<ChatMessageData[]>>;

    /** 消息头投影（无正文不解压）——压缩/置位的区间逻辑专用轻量读。 */
    listMessageHeadersBySession(
        sessionId: string
    ): Promise<ChatMessageHeader[]>;

    /** 按 seq 升序取 `seq >= fromSeq` 的全量消息（锚定窗口补拉真行用）。 */
    listBySessionFromSeq(
        sessionId: string,
        fromSeq: number,
        hooks?: LongTaskHooks
    ): Promise<Outcome<ChatMessageData[]>>;
    listBySessionTail(
        sessionId: string,
        options: { limit: number },
        hooks?: LongTaskHooks
    ): Promise<Outcome<ChatMessageData[]>>;
    /**
   * tail + role 过滤：取该 role 的最后 `limit` 条（role 在 SQL 子查询里滤，
   * limit 只数该 role 的行 ⇒ 夹在中间的其它 role 消息不占配额）。
   * subagent 工具取「末条 assistant 文本」专用。
   */
    listBySessionTailOfRole(
        sessionId: string,
        options: { role: string; limit: number },
        hooks?: LongTaskHooks
    ): Promise<Outcome<ChatMessageData[]>>;
    listBySessionPage(
        sessionId: string,
        options: { limit: number; beforeSeq?: number },
        hooks?: LongTaskHooks
    ): Promise<Outcome<ChatMessageData[]>>;

    get(id: string): Promise<Result<ChatMessageData, AppError>>;

    append(
        sessionId: string,
        role: string,
        content: MessageContent,
        options?: {
            provider?: string | null;
            /** 厂商模型 id（写入 `model_name` 列，统计页接续/筛选用）。 */
            modelName?: string | null;
            /** 服务商配置 id（写入 `provider_id` 列，写入时快照，供 provider×model 维度统计）。 */
            providerId?: string | null;
            raw?: Record<string, unknown> | null;
            /** 结构化附件；写入 `attachments_json`，不写入 `content_json`。 */
            attachments?: readonly MessageAttachment[];
            /** LLM token usage（assistant message 持久化）。 */
            usage?: MessageUsage;
        }
    ): Promise<Result<ChatMessageData, AppError>>;

    delete(id: string): Promise<Result<void, AppError>>;

    /** Replaces message content (e.g. user edit in mobile). */
    updateContent(
        messageId: string,
        content: MessageContent
    ): Promise<Result<ChatMessageData, AppError>>;

    /**
   * Creates a new session with source session VFS and messages up to `upToMessageId`.
   *
   * `hooks` 透传给上界读口与 `batchInsert`：中断在事务边界转
   * `throw createAbortError()` 整体回滚（不留半写 fork）。
   */
    fork(sessionId: string, upToMessageId: string, hooks?: LongTaskHooks): Promise<Outcome<ChatSession>>;

    /** Hide a single message from LLM prompt rendering. */
    hide(messageId: string): Promise<Result<void, AppError>>;

    /** Show a previously hidden message. */
    show(messageId: string): Promise<Result<void, AppError>>;

    /** Hide a range of messages by seq. Returns count of affected messages. */
    hideRange(sessionId: string, fromSeq: number, toSeq: number): Promise<Result<number, AppError>>;

    /** Show a range of messages by seq. Returns count of affected messages. */
    showRange(sessionId: string, fromSeq: number, toSeq: number): Promise<Result<number, AppError>>;

    /**
   * 删除 `sessionId` 中严格位于 `afterMessageId` 之后的所有消息（及其 checkpoint 指针），
   * 不含 anchor 自身；`afterMessageId` 为 null 时清空 session 内全部消息。
   *
   * 主要给 agent turn abort 回滚用——干净回到 turn 起点。
   */
    truncateAfter(sessionId: string, afterMessageId: string | null): Promise<Result<void, AppError>>;
}

/** Session CRUD, template copy on create, and full copy. */
export interface SessionService {
    /**
   * 只返回 `parent_session_id IS NULL` 的顶层会话；子 session 用 repository 的
   * `listByParentSession` 自行 BFS。
   */
    listByProject(projectId: string): Promise<Result<ChatSession[], AppError>>;

    /** 某会话的直接子会话（子 agent 会话）；父会话不存在 → `CHAT_NOT_FOUND`。已标记删除的项目不过滤。 */
    listByParentSession(parentSessionId: string): Promise<Result<ChatSession[], AppError>>;

    get(id: string): Promise<Result<ChatSession, AppError>>;

    /** Creates session and copies project template VFS into session domain. */
    create(projectId: string, title?: string | null): Promise<Result<ChatSession, AppError>>;

    /**
   * 创建子 agent 会话（SPEC agent-subagent / P0-4）。
   *
   * 与 {@link create} 不同：**仅 insert**（带 `parentSessionId`），完全不碰 VFS 与
   * KKV——不调 `initializeSessionWorkspace`、不创建 child scope、不调 `copyVfsTree`、
   * 不复制项目模板，也不写默认 agent 配置。文件只有一个工作区（父 session VFS）：
   * 子 agent run 的 VFS 访问由 `runChildAgent` 装配期
   * `toolCtx.vfs = runtime.sessionVfs(projectId, parentSessionId)` 指向父 session
   * scope 实现；子会话自身的 rule_snapshot / file_cache 首次装配时写入（仅快照
   * 隔离，规则评估仍按父工作区）。
   *
   * 子 session delete 时 `deleteVfsPrefix(session:{pid}:{childId})` 是无害空操作
   * （child scope 根本没建过），不需 special-case。
   */
    createSubSession(
        parentSessionId: string,
        projectId: string,
        title?: string | null
    ): Promise<Result<ChatSession, AppError>>;

    rename(id: string, title: string): Promise<Result<ChatSession, AppError>>;

    /**
   * 批量软删除：事务内守卫（存在性 + 整树无 starting/running）通过后整树标记
   * `deleted_at_ms`，数据清理由 maintenance 的 purge-deleted 任务后台完成。整批
   * 成功或整批失败；任一会话仍在生成 → `SESSION_BUSY`（params.id 带第一个忙碌
   * 的会话 id）。
   */
    delete(ids: readonly string[]): Promise<Result<void, AppError>>;

    /**
   * 异步复制：校验来源（在用、非 copying/failed）后落一个 `copying` 占位会话
   * （带来源 id 与 `MAX(seq)` 边界），**不复制任何数据**；实际复制由
   * {@link resumeCopies} 后台分批完成。来源为占位（含 failed 半成品）→
   * `SESSION_COPYING`。
   */
    copy(id: string): Promise<Result<ChatSession, AppError>>;

    /**
   * 续做全部 `copying` 状态的异步复制占位（单飞）：每个占位从头重做（先清残留，
   * 再按 `copy_source_seq` 边界分批复制消息），来源已删 / 占位被连带硬删的任务
   * 改为清理收尾。任一任务失败该占位标 `failed`，不自动重试；整体返回首个错误。
   */
    resumeCopies(): Promise<Result<void, AppError>>;

    /**
   * Overwrites session VFS + worktree from project template;
   * clears session-fs data but not messages.
   *
   * 分层门面：树复制 / 事务 / GC 的权威在 {@link TemplatePullService}，
   * 会话存在性校验也只在那里做一次。
   */
    pullSessionTemplate(sessionId: string): Promise<Result<void, AppError>>;

    /**
   * 用当前 session 工作区（文件 + workplace 规则）整树覆盖 project 模板，
   * 后续新建会话与其它会话「从上级同步」都会拿到覆盖后的母本。
   */
    pushSessionTemplate(sessionId: string): Promise<Result<void, AppError>>;

    /** 读取 `composer_draft_json` 原始 JSON；未设置时为 null。 */
    getComposerDraftJson(id: string): Promise<Result<string | null, AppError>>;

    /**
   * 写入 `composer_draft_json`；`draftJson` 为 null 时清空列。
   * 不更新 `updated_at_ms`。
   */
    setComposerDraftJson(id: string, draftJson: string | null): Promise<Result<boolean, AppError>>;

    /**
   * 读取会话智能体配置；列 NULL 视为异常（migration 后不应存在 NULL），
   * 该不变量破坏保留 throw（`CHAT_INVALID_ARGUMENT`），提示运行迁移。
   */
    getSessionAgentConfig(id: string): Promise<Result<SessionAgentConfig, AppError>>;

    /**
   * partial overlay 更新会话智能体配置。
   *
   * 调用方只传要改的字段即可：`agentId` 可选（不传就保留），`modelId` 不传
   * 保持、传非空串覆盖、传 `null` 清除会话级 model 覆盖。service 内部会拿
   * 当前配置当基线 merge，merge 完再走 schema 校验（`agentId` 必填），最后
   * 序列化写库。返回 merge 之后的完整配置。
   */
    updateSessionAgentConfig(
        id: string,
        patch: SessionAgentConfigPatch
    ): Promise<Result<SessionAgentConfig, AppError>>;
}

/**
 * 消息 transcript 副作用统一入口（tail 截断 / 置位）。
 *
 * hide / show 不在这里：它们是 `MessageService.hideRange` / `showRange` 的
 * 纯委托包装，runtime 已直接暴露 messages，调用方直连即可。
 *
 * `SetMessageFloorResult` 类型本体在 `domain/manager/chat/message-floor-compensation`，
 * 本文件保留既有导入路径（消费方不变）。
 */
export type { SetMessageFloorResult } from "@/internal/domain/manager/chat/message-floor-compensation.manager.js";

/** 消息 tail 截断 / 置位的统一副作用服务。 */
export interface MessageTranscriptEffectsService {
    /**
   * 截断 tail：deleteAfterSeq + tail checkpoint 清理（共享 `TruncateTail.truncate`）。
   * 不做 VFS reconcile；不 capture worktree 块；版本行回收交删锚点链提交后的清理
   * 安排（变更点 24，sweepRevisions 参数已退役）。
   * 与 `MessageService.truncateAfter` 同口径失效 prompt token 缓存。
   */
    truncateMessagesAfter(sessionId: string, afterSeq: number): Promise<void>;

    /** hide 前缀 + show 后缀；不 truncate；不 capture worktree 块。 */
    setMessageFloorAtMessage(
        projectId: string,
        sessionId: string,
        messageId: string
    ): Promise<Result<SetMessageFloorResult, AppError>>;
}

/**
 * Project application service port.
 */

/** Project CRUD and copy operations. */
export interface ProjectService {
    list(): Promise<ChatProject[]>;

    get(id: string): Promise<Result<ChatProject, AppError>>;

    create(name: string): Promise<Result<ChatProject, AppError>>;

    rename(id: string, name: string): Promise<Result<ChatProject, AppError>>;

    /**
     * 标记删除（不清理数据）：任一 id 不存在或已标记 → `CHAT_NOT_FOUND`；
     * 这些项目下有会话正在生成 → `PROJECT_BUSY`。两者都不改任何数据。
     */
    delete(ids: readonly string[]): Promise<Result<void, AppError>>;

    /** Copies project metadata and project-domain template VFS only. */
    copy(id: string): Promise<Result<ChatProject, AppError>>;

    /** 读取项目智能体配置；列 NULL 时返回 `{ mode: "follow" }`。 */
    getAgentConfig(id: string): Promise<Result<ProjectAgentConfig, AppError>>;

    /** 合并 patch、校验并持久化项目智能体配置。 */
    updateAgentConfig(
        id: string,
        patch: ProjectAgentConfigPatch,
        options?: ValidateAgentDefinitionOptions
    ): Promise<Result<ProjectAgentConfig, AppError>>;
}

/**
 * Usage stats 端口契约本体（对外服务接口；数据类型在 domain/model/chat/usage-stats）。
 */

/** 数据类型统一自 model 转出（既有导入路径不变）。 */
export type { SessionUsageDetail, SessionUsageLastRequest, UsageStatsBucket, UsageStatsFilter, UsageStatsModelRow, UsageStatsRange, UsageStatsRequestPage, UsageStatsRequestPageQuery, UsageStatsRequestRow, UsageStatsSummary } from "@/internal/domain/model/chat/usage-stats.js";

/**
 * Token 用量统计聚合服务。
 *
 * 聚合与流水读口的数据源是 usage_record（独立用量账本，按请求粒度，账本与
 * 内容分离——删除会话/消息/回滚截尾都不删账本行，统计数字因此不随内容消失）。
 */
export interface UsageStatsService {
    /** 范围内汇总（`filter.range` 缺省时为全历史）。 */
    getSummary(filter: UsageStatsFilter): Promise<Result<UsageStatsSummary, AppError>>;

    /**
   * 按本地时区天边界切桶，`fromDay` 到 `toDay` 逐日稠密产出（无数据日
   * 为零值桶）；`filter.range` 必填，否则以 `err` 返回 `CHAT_INVALID_ARGUMENT`。
   */
    getDailyBuckets(filter: UsageStatsFilter): Promise<Result<UsageStatsBucket[], AppError>>;

    /**
   * 指定本地日期（`YYYY-MM-DD`）的 24 个小时桶（只应用 `filter.model` 与 `filter.providerId`，
   * 时间范围由 `dayLocalDate` 本身界定；DST 日按实际构造出的桶边界为准）。
   */
    getHourlyBuckets(
        dayLocalDate: string,
        filter: UsageStatsFilter
    ): Promise<Result<UsageStatsBucket[], AppError>>;

    /**
   * 分模型汇总（非配置模型与未记录行归并为 `modelName` 为 null 的「其他」桶；
   * `filter.range` 缺省时为全历史）。
   */
    getModelBreakdown(filter: UsageStatsFilter): Promise<Result<UsageStatsModelRow[], AppError>>;

    /**
   * 请求流水分页：按时间倒序逐条列出范围（与模型筛选同口径）内的
   * LLM 请求记录，供「流水」页签展示；`filter.range` 缺省时为全历史。
   */
    listRequestUsage(
        filter: UsageStatsFilter,
        page: UsageStatsRequestPageQuery
    ): Promise<Result<UsageStatsRequestPage, AppError>>;

    /**
   * 可选模型列表：来自当前服务商配置的已保存模型（vendor_model_id 去重，
   * 与全局模型选择器同源），不从历史消息 distinct——历史已下线模型不出现；
   * 「其他」桶由 UI 侧补齐。
   */
    listModels(): Promise<string[]>;

    /**
   * 会话维度用量详情（metric-detail-sheet 弹窗）：最近一条 usage 行 +
   * 可见消息数 + 工具调用数（会话 KKV 缓存优先，miss 现算回填）。会话
   * 累计输入/输出已移除（2026-09-29 拍板，含 hidden 的累计对用户无意义）。
   * 不进 `UsageStatsFilter`——filter 服务统计页时间轴语义，会话详情是
   * 独立读型（spec 拍板）。
   */
    getSessionUsageDetail(sessionId: string): Promise<Result<SessionUsageDetail, AppError>>;
}

/**
 * 用户 VFS 用例端口：execute 即时执行合成 tool（磁盘写链路）。
 */

/** 单次 VFS 操作中的 tool 调用规格（含 flush 配对用 id）。 */
export interface UserVfsTurnToolSpec {
    readonly id: string;
    readonly name: string;
    readonly input: unknown;
}

/** `executeOp` 入参：action XML 真源 + 待执行的 tool 列表。 */
export interface UserVfsTurnOp {
    readonly actionXml: string;
    readonly tools: readonly UserVfsTurnToolSpec[];
}

/** `executeOp` 执行结果。 */
export type UserVfsTurnExecuteResult =
    | { readonly ok: true }
    | {
            readonly ok: false;
            readonly error: unknown;
            readonly partialFailure?: true;
        };

/**
 * 用户 VFS 操作编排：即时 ToolRunner 执行（写盘 + 失败回滚 restore）。
 */
export interface UserVfsTurnService {
    /**
   * 执行合成 tool；写盘失败按 partialFailure 回滚 restore。
   */
    executeOp(
        sessionId: string,
        op: UserVfsTurnOp
    ): Promise<UserVfsTurnExecuteResult>;
}
