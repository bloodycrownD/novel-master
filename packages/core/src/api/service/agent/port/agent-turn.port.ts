/**
 * Agent turn 服务端口（layer-exports-plan §4-10 H1；§8.2 C 组改造后形态；
 * service-rules §4.2 AgentTurnDeps 重塑后形态）：服务实例经
 * `AgentServiceFactory.createTurnService(deps)` 装配（实现为
 * run-agent-turn.service 的 `AgentTurnServiceImpl` 类），`run` 不再收运行时
 * ——依赖一次性注入。
 *
 * 存储与登记表随裁决②收回核心：savedModelRepo / providerRepo / sessionKkv /
 * searchConfig / agentAbortRegistry / agentRegistry / workplace 七项从应用装配
 * 参数撤除，core 工厂内部自建仓储、登记表与管理器（从 conn 组装）；应用只传
 * 平台端口（连接、secretStore、mcp seams、事件总线）。R14 扩员：run 生命周期
 * 与 run 态持久化（受理门禁/状态机/写通/水合）经本服务成员出（编排住
 * internal/domain/manager/session-run-state/ 的 run 单元管理器），两端留投影/
 * 缓冲/通知/保活。
 *
 * @module api/service/agent/port/agent-turn
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { SimpleEventBus } from "@/api/common/events.js";
import type { AgentDefinition } from "@/api/model/agent/agent-definition.js";
import type { AgentRunResult } from "@/api/model/agent/agent-run-result.js";
import type { AbortScope } from "@/api/model/abort/abort-scope.js";
import type { SessionRunState, SessionRunStateSettleInput } from "@/api/model/session-run-state/session-run-state.js";
import type { ChatSession } from "@/api/model/chat/session.js";
import type { SessionAgentConfig } from "@/api/model/chat/session-agent-config.js";
import type { ComposerDraftTokenRange } from "@/api/model/chat/composer-draft.schema.js";
import type { SendAnnotateDraft } from "@/api/model/chat/annotate-draft.schema.js";
import type { MessageAttachment } from "@/api/model/chat/message-attachment.schema.js";
import type { SearchConfigPublic } from "@/api/model/search/search-config-store.js";
import type { ResolvedEngineConfig } from "@/internal/domain/component/tool/search/types.js";
import type { AgentRunnerMessages, AgentRunnerSkills } from "@/internal/domain/manager/agent/agent-runner.manager.js";
import type { ChatAgentSessionMessages } from "@/internal/domain/manager/agent/chat-agent-session.manager.js";
import type { AgentStreamRegistryPort } from "./agent-stream-registry.port.js";
import type { LlmStreamEvent } from "@/internal/domain/model/llm/llm-protocol-types.js";
import type { ModelRequestOptions } from "@/internal/domain/manager/provider/model-request.manager.js";
import type { LlmChatResult } from "@/internal/domain/model/llm/llm-protocol-types.js";
import type { McpConnectionManager } from "@/internal/domain/repo/mcp/port/mcp-connection.port.js";
import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import type { SecretStore } from "@/internal/domain/model/sksp/secret-store.js";
import type { PersistentState } from "@/internal/domain/repo/persistent-state/port/persistent-state.port.js";
import type { CompactionConditionEvaluator } from "@/internal/domain/manager/compaction-conditions/compaction-condition-evaluator.manager.js";
import type { VfsService } from "@/internal/domain/model/vfs/vfs-service.js";
import type { SessionRunAcceptInput, SessionRunHydration } from "@/internal/domain/manager/session-run-state/session-run-unit.manager.js";

/** 一次 agent 对话回合的定位（项目 + 会话）。 */
export interface AgentTurnScope {
    readonly projectId: string;
    readonly sessionId: string;
}

/** {@link RunAgentTurnOptions.onAfterResolveModel} 的解析上下文快照。 */
export interface RunAgentTurnAfterResolveContext {
    readonly scope: AgentTurnScope;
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
    /**
     * 调用方的取消作用域：作为本 run 根 scope 的 parent 级联。
     *
     * 取消不是错误（`checkpoint()` 返回 `Interrupt | null`）；不传视为不可取消。
     */
    readonly scope?: AbortScope;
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
    readonly annotateDrafts?: readonly SendAnnotateDraft[];
    readonly onUserMessageAppended?: () => void | Promise<void>;
    readonly onAfterResolveModel?: (ctx: RunAgentTurnAfterResolveContext) => void | Promise<void>;
    readonly onRunFailed?: (ctx: {
        readonly stage: string;
        readonly error: unknown;
        readonly scope: AgentTurnScope;
        readonly savedModelId?: string;
        readonly stream: boolean
    }) => void;
}

/**
 * run 时段消息读口：agent 链内部消费方（会话适配器、runner、本轮直接读法）所需成员的交集。
 *
 * 清零表 #3 的 chat 域 MessageRuntimeService 成分由 manager 层 {@link AgentRunnerMessages}
 * 承接（结构等价：MessageService 全量读口的签名照抄切片），为的是不跨域直引 chat 域 port
 * （架构守卫规则①：api/service 跨域互引为零）。
 */
type AgentTurnMessages = ChatAgentSessionMessages & AgentRunnerMessages;

/**
 * run 时段会话读口（签名照抄 chat 域 SessionRuntimeService，只收 agent 链用到的三成员）：
 * 为的是不跨域直引 chat 域 port（架构守卫规则①），先例同 manager 层 AgentRunnerSkills。
 */
type AgentTurnSessions = {
    get(id: string): Promise<Result<ChatSession, AppError>>;
    getSessionAgentConfig(id: string): Promise<Result<SessionAgentConfig, AppError>>;
    createSubSession(parentSessionId: string, projectId: string, title?: string | null): Promise<Result<ChatSession, AppError>>;
};

/**
 * 偏好读口（签名照抄 persistent-preferences 域 PersistentPreferences，只收 agent 链用到的两成员）：
 * 为的是不跨域直引别域 port（架构守卫规则①），先例同 manager 层 AgentRunnerPreferences。
 */
type AgentTurnPreferences = {
    getSubagentStreamEnabled(): Promise<Result<boolean, AppError>>;
    getThinkingContextEnabled(): Promise<Result<boolean, AppError>>;
};

/**
 * 搜索配置读口（签名照抄 search 域服务接口，只收 search 工具装配消费的两成员）：
 * 为的是不跨域直引别域 port（架构守卫规则①），且声明面不出现存储类型名
 * （守卫 G-E 面① denylist，service-rules spec §六）——搜索配置存储本体留在
 * 核心内部，登记表 agentTurn 行间取喂入（拍板③：实现类不自建也不引登记表）。
 */
export type AgentTurnSearchConfig = {
    /** 读取对外配置（不含 key 明文）；KKV infra 失败沿 Err 接力（四期门⑦）。 */
    readConfig(): Promise<Result<SearchConfigPublic, AppError>>;
    /** 解析串行引擎链（语义同 core 管理器 SearchConfig.resolveEngineChain）。 */
    resolveEngineChain(inputEngine?: string): Promise<Result<ResolvedEngineConfig[], AppError>>;
};

/**
 * 检查点写口（签名照抄 message-checkpoint 域 MessageCheckpointService，只收 agent 链用到的三成员）：
 * 为的是不跨域直引别域 port（架构守卫规则①）。
 */
type AgentTurnCheckpointOps = {
    capture(sessionId: string, projectId: string, messageId: string): Promise<void>;
    backfillMissingBaselines(sessionId: string, projectId: string, scope?: AbortScope): Promise<void>;
    release(sessionId: string, messageId: string): Promise<void>;
};

/**
 * 模型请求读口（签名照抄 provider 域 ModelRequestService，单成员）：
 * 为的是不跨域直引 provider 域 port（架构守规规则①）；provider 域端口本体保留
 * （model-request.port.ts，`@novel-master/core/service/provider` 转出），应用侧类型标注消费。
 */
type AgentTurnModelRequests = {
    request(savedModelId: string, userContent: string, options?: ModelRequestOptions): Promise<Result<LlmChatResult, AppError>>;
};

/**
 * Agent turn 服务的依赖切片（原 `AgentTurnRuntimePort` 的工厂化收口形态；
 * service-rules §4.2 重塑后）：di 登记表落地后由登记表 agentTurn 行经
 * `createTurnService(deps)` 一次性注入（原 `AgentServiceFactory.createTurnService`
 * 随工厂目录退役），方法体不再收运行时形参。成员一律端口、核心包接口或
 * manager 层导出类型（实现类引用清零，裁决 4）。
 *
 * 存储与登记表不进装配参数（裁决②）：savedModelRepo / providerRepo /
 * sessionKkv / agentAbortRegistry / agentRegistry / workplace 由实现类构造期
 * 从 `conn` 组装（仓储、共享 abort registry + `ABORT_KEY.agent` 命名空间、
 * workplace 管理器）；searchConfig 例外——工厂目录退役后由登记表行间取注入
 * （见下方成员注释，拍板③：实现类不自建也不引登记表）；secretStore 为平台
 * 端口经装配传入，应用不再持有。
 */
export interface AgentTurnDeps {
    /** 已打开的数据库连接（实现类构造期自建仓储与登记表的组装原料）。 */
    readonly conn: TdbcConnection;
    /**
     * 平台密钥库端口（search 配置内部自建读 API key 用）：装配期把平台端口作为
     * 工厂实参传入（裁决②），不再以契约字段形态存放。
     * 可选照 preferences 先例——未注入时（CLI 无密钥库）search 工具 run 返回可读错误，恒不可用。
     */
    readonly secretStore?: SecretStore;
    /**
     * 搜索配置存储（search 工具的引擎/密钥读口）：工厂目录退役后本成员随
     * secretStore 同口径可选注入——登记表 agentTurn 行在装了 agentTurnExtras
     * 的代（桌面）从 `get("searchConfig")` 行间取喂入，手机代不装 extras 则不传
     * （search 工具不可用，与现状一致）。实现类不知道登记表存在（拍板③）：
     * 直接引 kkv / search 实现类自建会被边界守卫①跨域禁引拦下，引 CoreServices
     * 又会造成 core-services → core-rows → 本文件的模块环。
     * 可选照 preferences 先例——不强制旧测试 mock 补字段。
     */
    readonly searchConfig?: AgentTurnSearchConfig;
    /** 持久状态（resolve 链读当前 agent/model 指针；core 工厂内部建 agent 注册表管理器时注入——删除当前 Agent 清空指针）。 */
    readonly state: PersistentState;
    /**
     * 会话服务（run 时段读口：SessionService 端口面 ∪ agent 链建子会话的
     * `createSubSession`）。
     */
    readonly sessions: AgentTurnSessions;
    readonly messages: AgentTurnMessages;
    readonly messageCheckpoint: AgentTurnCheckpointOps;
    readonly modelRequests: AgentTurnModelRequests;
    readonly eventBus: SimpleEventBus;
    /**
     * Agent stream registry：按 sessionId 索引 in-flight run 的流式累积文本，
     * 供子会话页首次进入时查询已生成的 partial（eventBus 无 replay）。
     * 类型为 stream registry 端口（§4.1 端口化；应用侧装配仍自建实例传入）。
     *
     * CLI 不注入也能跑（`streamRegistry?.register(...)` 空安全）。
     */
    readonly streamRegistry?: AgentStreamRegistryPort;
    /**
     * 压缩条件评估器（对话轨压缩编排用）：评估器构造收在
     * CompactionConditionsService 内部（裁决 F），装配点经其读口喂入。
     */
    readonly compactionConditionEvaluator: CompactionConditionEvaluator;

    /** 单树 VFS（统一路径模型唯一服务）：会话/项目/meta 全部走同一棵树。 */
    vfs(): VfsService;

    /**
     * 技能服务惰性工厂（skill 工具用）。三端 runtime 均已暴露；
     * 声明为可选是为了不强制旧测试 mock 补字段——未注入时 skill
     * 的 run 抛 ToolError，且 description 预算跳过（不产生 IO）。
     */
    readonly skills?: () => AgentRunnerSkills;
    /**
     * 偏好窄切片。三端 runtime 对象均已携带完整偏好字段，结构化兼容无需 app 端改动；
     * 声明为可选是为了不强制旧测试 mock 补字段——thinkingContext 未注入
     * 时等同默认关，subagentStream 未注入时等同默认开。
     */
    readonly preferences?: AgentTurnPreferences;
    /**
     * MCP 运行时切片（spec §D / Step 10）：装配期经 `connectionManager.
     * cachedTools()` 读工具缓存（同步、不联网），在名单筛选后把 `mcp` 占位
     * 替换成实际注册的 `mcp__` 复合名工具（子 run 复用同一份缓存，天然不重复
     * tools/list），工具 run 经 `callTool` 调用。可选照 preferences 先例——不强制旧测试 mock 补字段；未注入 = 无 MCP 能力，
     * 筛选后只注销占位（回滚口径：移除装配即回到「无 MCP」状态，core 其余
     * 功能零影响）。
     */
    readonly mcp?: { readonly connectionManager: McpConnectionManager };
}

/**
 * Agent turn 服务（App 发送编排入口；实现为 run-agent-turn.service 的
 * {@link AgentTurnServiceImpl} 类）。
 *
 * R14 扩员：run 生命周期与 run 态持久化——`isRunActive`/`abortRun` 吃掉
 * desktop agent.ts 对 agentAbortRegistry 的直打；受理门禁/状态机/写通/水合/
 * 收尾编排住 run 单元管理器（核心收受理/状态机/写通/水合，两端留投影/缓冲/
 * 通知/保活），本服务逐方法转调。
 */
export interface AgentTurnService {
    /**
     * Append 一条 user 消息（可选）并跑 agent loop（经 eventBus 流式）。
     * 失败沿 `Result.err` 交回；事件副作用顺序（含前奏期 FAILED('') 补发）
     * 与实现本体逐位一致。
     */
    run(scope: AgentTurnScope, userContent: string, options?: RunAgentTurnOptions): Promise<Result<AgentRunResult, AppError>>;

    /** 该 sessionId 当前是否注册了 in-flight run controller（`ABORT_KEY.agent(sessionId)` 键空间，R14）。 */
    isRunActive(sessionId: string): boolean;

    /** 中断指定 sessionId 的当前 run（scope.abort 记 `"user-stop"`；未注册静默 no-op，R14）。 */
    abortRun(sessionId: string): Promise<Result<void, AppError>>;

    /** 受理门禁（R14 双判据）：状态机 starting|running 在途或 registry 已注册即拒绝。 */
    canAcceptRun(sessionId: string): boolean;

    /** 受理：状态机登记 starting 并写 starting 行（runId 空串占位，R14）。 */
    acceptRun(input: SessionRunAcceptInput): void;

    /** 状态机登记是否 starting|running（端上单元活跃判据的核心对应）。 */
    isRunStateActive(sessionId: string): boolean;

    /** RUN_STARTED 到达：状态机迁 running、按需挂写通 coalescer。 */
    markRunStarted(sessionId: string): void;

    /** 按需挂写通 coalescer（幂等）。 */
    beginRunWriteThrough(sessionId: string): void;

    /** 一次性覆盖写 `session_run_state` 行（fire-and-forget，失败吞错留日志）。 */
    recordRunState(state: SessionRunState): void;

    /** 把当前行快照 append 进该会话的写通 coalescer（250ms 合并；无 coalescer no-op）。 */
    writeThroughRunState(state: SessionRunState): void;

    /** step 边界立即刷写通（落盘行反映 step 边界状态）。 */
    flushRunState(sessionId: string): void;

    /** 收尾写 settled 行：丢弃在途 pending（不 flush）+ settle 落库 + 状态机登记 settled。 */
    settleRunState(input: SessionRunStateSettleInput): void;

    /** 遗忘会话：在途写通 coalescer 尽力 flush + dispose、状态机出表（会话删除链路）。 */
    forgetRunState(sessionId: string): void;

    /** 重启水合：扫 starting/running 行（中断现场）与 settled 行（「上次生成」+ KKV 冻结末值速率）。 */
    hydrateRunStates(): Promise<SessionRunHydration>;

    /**
     * 冻结末值速率落库 / 清残留（stream-metrics-tokens，R14 收口端上收尾段的
     * session KKV 直写）：payload 非空 = serialize 后写 KKV（runId 为本次 run
     * 身份加固字段，空串省略）；payload 空 = 删掉上一轮残留（本轮无速率时必须
     * 清，防水合把旧速率拼到本轮）。展示派生值——写失败只丢速率段（吞错留日志）。
     */
    writeSessionFinalRate(sessionId: string, payload: SessionFinalRateInput | null): void;
}

/** {@link AgentTurnService.writeSessionFinalRate} 的载荷（速率快照结构化入参，序列化在核心管理器内完成）。 */
export type SessionFinalRateInput = {
    readonly rate: number;
    readonly tokens: number;
    readonly atMs: number;
    /** 本次 run 身份（加固字段）；空串/缺省 = 旧格式值（水合兼容采用）。 */
    readonly runId?: string;
};
