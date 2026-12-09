/**
 * 会话流式单元编排器的手机端端口：manager 方法面（显式 interface）与随迁类型。
 * 实现住 `../impl/session-stream-unit-manager.service.ts`（class SessionStreamUnitManager
 * implements 本接口）；单元本体住 `../impl/session-stream-unit.ts`（manager 私有载体，
 * 对外只经本文件的投影契约类型相见）。
 *
 * 随迁类型分两组：
 * - 单元投影契约（原 `session-stream-unit.ts` 的对外类型）：单元是 manager 私有
 *   载体，但投影/句柄/控制消息类型是 manager 方法面的传递闭包
 *   （snapshot() 的 View、attachWebview 的 Handle、startRun options 的
 *   RunSettledStatus 等），按「port 放显式 interface 与随迁类型」的约定收编于此。
 * - manager 对外契约（构造参数、startRun options、三桥、run 态持久层窄口、
 *   settled 投影与 idle 消息面读口形状）。
 */
import type {ChatMessageData} from '@novel-master/core/model/chat';
import type {ComposerDraftTokenRange, MessageAttachment, SendAnnotateDraft} from '@novel-master/core/model/chat';
import {Result, type AppError, type SimpleEventBus} from '@novel-master/core/common';
import type {AbortRegistry} from '@novel-master/core/model/abort';
import type {MessageRuntimeService, ProjectService, SessionRuntimeService} from '@novel-master/core/service/chat';
import type {SessionKkvService} from '@novel-master/core/service/session-kkv';
import type {SessionRunState, SessionRunStatus, StreamTokenSource} from '@novel-master/core/model/session-run-state';
import type {SessionRunStateSettleInput} from '@novel-master/core/service/session-run-state';
import type {IncrementalTokenCounter} from '@novel-master/core/model/tokenizer';
import type {StreamWireChunk} from '@/lib/logic/chat/stream-wire-queue';
import type {AgentFinishedNotification} from '@/lib/manager/agent-finished-notification.manager';

// ─────────────────────────── 单元投影契约（随迁自 session-stream-unit.ts） ───────────────────────────

/** 单元的活跃态：idle=已建未受理，starting=已受理未回填 runId，running=run 进行中。 */
export type SessionStreamUnitActiveStatus = 'idle' | 'starting' | 'running';

/** 单元的终态子类型：interrupted 仅来自水合，finished/failed 来自事件收尾。 */
export type SessionStreamUnitSettledStatus = 'interrupted' | 'finished' | 'failed';

/**
 * 单元全量状态（状态机节点）。
 *
 * nm-style: keep-public — spec C4 明确要求保留的声明面：它是
 * SessionStreamUnitView.status 的公共类型的一部分，撤导出会让外部消费方
 * 只能拿到字面量联合、丢掉语义名。
 */
export type SessionStreamUnitStatus =
    | SessionStreamUnitActiveStatus
    | SessionStreamUnitSettledStatus;

/** 事件收尾驱动的 run 终态（interrupted 不经事件路径，故不在其列）。 */
export type SessionStreamRunSettledStatus = 'finished' | 'failed';

/** 流式工具卡投影（与桥层 `TranscriptToolView` 结构同形、分属两层：
 * service 不 import component，宿主侧 buildStreamingRows 做结构化映射）。 */
export type SessionStreamToolView = {
    readonly toolUseId: string;
    readonly name: string;
    readonly input: Record<string, unknown>;
    readonly status: string;
};

/** 流式行状态：一条 assistant 行从出现到 DB 接管只翻转一次（I5/I6）。 */
export type SessionStreamMessageStatus = 'streaming' | 'finished';

/**
 * 流式行投影（`snapshot().streamRows` 的元素，宿主 `buildStreamingRows`
 * 的结构化映射源；与桥类型 `TranscriptStreamingMessage` 结构同形）。
 */
export type SessionStreamMessageProjection = {
    readonly streamId: string;
    readonly status: SessionStreamMessageStatus;
    readonly text: string;
    readonly thinking: string;
    readonly tools: readonly SessionStreamToolView[];
    /** DB message id：流式中为 null，接管后补齐（行身份 id 始终是 streamId）。 */
    readonly messageId: string | null;
};

/**
 * 流式载荷（onStreamPayload 的线上形状；适配器映射到宿主的
 * `pushStream({streamId, segments, tools})`）：
 * - stream-batch：apply 缓冲下发的合并段 + 当前 tools 快照（tools-only 时
 *   `segments: []`）；`streamId` 由推送时从当前 step 记录取，不跨 step。
 */
export type SessionStreamUnitStreamPayload = {
    readonly type: 'stream-batch';
    readonly streamId: string;
    readonly segments: readonly StreamWireChunk[];
    readonly tools?: readonly SessionStreamToolView[];
};

/**
 * 控制类消息（onControlMessage 的线上形状；Step 6 屏幕接线消费）：
 * - reset-stream：对应 webview 的 resetStream(streamIds)，`streamIds` 为
 *   `clearStreamProjection()` 清掉的流式行 id；
 * - force-snapshot：要求句柄侧立即直发全量快照（绕过 defer/streamActive
 *   拦截）——subagent 长任务期间消息可见的驱动面，蓝本是 webview 组件内
 *   pendingSubagentSessions 变化时的 force 直发。
 *
 * nm-style: keep-public — 单元 ↔ webview handle 的控制消息线上契约（跨层唯一
 * 形状真源；适配器按此逐字段收窄，测试按此构造 reset/force 两变体）。
 */
export type SessionStreamUnitControlMessage =
    | {readonly type: 'reset-stream'; readonly streamIds: readonly string[]}
    | {readonly type: 'force-snapshot'};

/**
 * webview 句柄（多句柄注册表的成员）。
 *
 * 流式推送只发给「最后 attach 的可见句柄」；控制类消息对全句柄广播。
 * 载荷/消息的具体类型由 Step 3 事件管线与 Step 6 屏幕接线填实，
 * 本节点以 unknown 立形状。
 */
export interface SessionStreamWebviewHandle {
    /** 句柄唯一标识（attach/detach 对账用）。 */
    readonly handleId: string;
    /** 句柄是否可见（缺省视为可见；不可见句柄不收流式推送）。 */
    isVisible?(): boolean;
    /** 流式消息回调（仅流式目标句柄收到）。 */
    onStreamPayload?(payload: unknown): void;
    /** 控制类消息回调（全句柄广播收到）。 */
    onControlMessage?(message: unknown): void;
}

/**
 * 指标快照：run 级累计（新 run 重置=新单元天然零值；step 边界不清）。
 *
 * token 字段（stream-metrics-tokens / stream-metrics-native ①）：
 * `completionTokens = max(0, 基线 + 增量估算)`，其中
 * - 增量估算：未注入 token 估算器（②）时是启发式 `ceil(totalChars /
 *   CHARACTERS_PER_TOKEN_RATIO)`（与 `HeuristicTokenCounter.countText` 单次
 *   全量计数严格一致）；注入估算器时是「文本 + 思考尾窗增量估算」之和；
 * - 基线：usage 事件到达时重锚为 `usageValue − 当时的增量估算`——真值成为
 *   基线，此后每个 delta 的增量继续叠加上去（第二步文本流不再冻结在上一
 *   步 usage 值上）。多步 run 的数字因此单调增长，而不是停在旧真值。
 * `tokenSource` 记录当前基线的来源（usage=基线来自事件真值；heuristic=基线
 * 为 0 的纯估算），不再表示「真值后不再回写」。
 */
export interface SessionStreamUnitMetrics {
    readonly textChars: number;
    readonly thinkingChars: number;
    readonly completionTokens: number;
    readonly tokenSource: SessionStreamUnitTokenSource;
}

/** token 计数来源：usage=基线来自事件真值（run 级累计），读值=基线+增量；
 * heuristic=基线为 0 的纯估算。
 * 复用 core 的中立类型（别名）——联合字面量单一声明在 core 的
 * `StreamTokenSource`，消费端不再各写一份。 */
export type SessionStreamUnitTokenSource = StreamTokenSource;

/** 单元只读投影：snapshot(sessionId) 的返回形状，屏幕订阅的唯一消费面。 */
export interface SessionStreamUnitView {
    readonly sessionId: string;
    readonly projectId: string;
    readonly status: SessionStreamUnitStatus;
    /** null = 已受理但 RUN_STARTED 未达（starting）。 */
    readonly runId: string | null;
    /** 进入终态的时间戳（毫秒）；活跃态为 null。LRU 淘汰按此排序。 */
    readonly settledAtMs: number | null;
    /** 指标：run 级累计字数（事件即归账，不经缓冲节拍）。 */
    readonly metrics: SessionStreamUnitMetrics;
    /** run 开始时刻（毫秒，begin() 受理时置位）；未开始为 0。运行中重进连续计时。 */
    readonly startedAtMs: number;
    /** 终态冻结的历时（毫秒）=「上次生成」；活跃态为 null（消费方按 startedAtMs 实时算）。 */
    readonly elapsedMs: number | null;
    /** 本 step 的 in-flight partial（step 边界随 core streamRegistry 重置清零）。 */
    readonly partialText: string;
    readonly partialThinking: string;
    /**
   * 流式行投影（旧→新；当前 streaming 记录恒在最后，见 §2.1.2 的投影规则）：
   * - `finished && messageId == null` 且非空的冻结记录在前，最多最近 32 条
   *   （step 提交到 DB reload 之间，上一轮行必须继续出现在快照里）；
   * - 当前 streaming 记录（含空记录：宿主据它渲染 waiting-first）在最后；
   * - interrupted 水合单元只投影那条 interrupted finished 行。
   * 返回内部引用且仅在内容变化时换新数组（copy-on-write，T-SP32）。
   */
    readonly streamRows: readonly SessionStreamMessageProjection[];
    /**
   * DB message id → streamId 的接管映射（宿主把 DB 行改写成流式行身份用）。
   * 引用稳定契约同 pendingChildrenByTitle：内容变化才换新 Map。
   */
    readonly streamRowIds: ReadonlyMap<string, string>;
    /** 子会话链接：run 进行中创建、尚未终态的 child session id（插入序）。 */
    readonly pendingChildren: readonly string[];
    /**
   * 子会话链接的 title → childSessionId 映射（Step 6 屏幕接线：任务卡
   * 可点性的数据源——ChatTranscriptWebView 的 pendingSubagentSessions
   * props 形状）。返回内部引用且仅在内容变化时换新引用（copy-on-write）：
   * 消费方（webview memo / effect 依赖）按引用比较判断变化，无谓新引用
   * 会打穿 memo 使隐藏 webview 被记脏。调用方只读、不得 mutate。
   */
    readonly pendingChildrenByTitle: ReadonlyMap<string, string>;
    /**
   * 消息面（Step 4 消息管线）：本会话当前持有的消息行（tail 加载/分页/
   * step 级 reload 的结果）。无消息仓库且缓存未命中时为空数组。
   * 返回内部引用（写入点均为内容变化时整体换新数组，见 applyMessages
   * 的引用稳定守卫）——引用稳定是消费方 webview memo 比较成立的必要
   * 条件。调用方只读、不得 mutate。
   */
    readonly messages: readonly ChatMessageData[];
    /** 是否还有更早的消息可翻页（tail 探针/分页结果推导）。 */
    readonly hasMoreMessages: boolean;
    /** 分页加载是否在途（防重入）。 */
    readonly loadingMoreMessages: boolean;
}

// ─────────────────────────── manager 对外契约（随迁自 session-stream-unit-manager.service.ts） ───────────────────────────

/** fire-and-forget 的 runAgentTurn 形状（测试可注入 mock）。 */
export type RunAgentTurnFn = (
    scope: {projectId: string; sessionId: string},
    content: string,
    options?: SessionStreamStartOptions,
) => Promise<unknown> | Promise<{ok: false; error: unknown}> | Promise<{ok: true; value: {stopReason?: unknown}}>;

/** startRun 的 options 契约（供 ChatComposer.executeRun 等 UI 侧消费）。 */
export interface SessionStreamStartOptions {
    /** 原样透传给 runAgentTurn。 */
    readonly stream?: boolean;
    readonly annotateDrafts?: readonly SendAnnotateDraft[];
    readonly allowResumeWithoutInput?: boolean;
    /**
   * D9：Composer 确认胶囊区间（**已换算到 trim 后正文坐标**；空/缺失 →
   * core 全量扫描不掩码）。core 发送挂点把这几段替换成等长空白后再全量扫描，
   * 贴邻 chip（`$A$$B$` / `@path@$技能$`）的触发符不再参与全量识别。
   */
    readonly excludedScanRanges?: readonly ComposerDraftTokenRange[];
    /**
   * Composer 显式附件（D9 区间扫描结果由此透传；core 只放行
   * `source === 'attach'`，并在合并时位于 existing 位 = 区间结果优先）。
   */
    readonly attachments?: readonly MessageAttachment[];
    /**
   * 用户消息 append 成功后回调（透传 runAgentTurn 同名回调）——
   * UI 侧在此清批注草稿与输入草稿（失败不丢草稿的既有语义不变）。
   */
    readonly onUserMessageAppended?: () => void | Promise<void>;
    /** run 终态回调（由事件订阅驱动，与 UI 面板可见性无关）。 */
    readonly onSettled?: (status: SessionStreamRunSettledStatus) => void;
}

/** startRun 同步返回的受理/拒绝结果（拒绝时带明确错误信息）。 */
export type SessionStreamStartResult = {readonly ok: true} | {readonly ok: false; readonly error: string};

/** 失败 toast 上浮桥（Manager 在 React 外，经 Provider 注入）。 */
export interface SessionStreamUiBridge {
    onError(message: string): void;
}

/** 通知偏好读取桥（appUi 通道）：isNotificationEnabled = 消息通知总开关
 * （默认开）——同时管生成结束通知与生成期间常驻保活，一个开关整体启停。 */
export interface SessionStreamPrefBridge {
    isNotificationEnabled(): Promise<boolean>;
}

/** scope 同步桥：通知点按后切换会话（React 外）；读取当前会话用于去重切换。 */
export interface SessionStreamScopeBridge {
    /** 当前会话 id（无会话/未就绪为 null）。 */
    getCurrentSessionId(): string | null;
    setCurrentSession(sessionId: string): Promise<void>;
}

/**
 * run 状态持久层窄口（manager 只消费这三个方法；真装配为 core 的
 * `createSessionRunStateService(conn)`，测试注入 mock）。不注入时
 * manager 无持久化行为（纯内存，Step 2-4 的既有语义）。
 */
export interface SessionStreamRunStateStore {
    upsert(state: SessionRunState): Promise<void>;
    settle(input: SessionRunStateSettleInput): Promise<void>;
    listByStatuses(statuses: readonly SessionRunStatus[]): Promise<SessionRunState[]>;
}

/**
 * manager 级 settled 投影条目：run 收尾后的「上次生成」快照。
 *
 * 常驻 map（sessionId → 条目），独立于单元生命周期：不随单元宽限销毁或
 * LRU 淘汰清除（否则单元淘汰后「上次生成」断源），仅被同会话新 run 收尾
 * 覆盖、随 forgetSession（会话删除链路）清理，或重启后由 settled 行回填。
 */
export interface SessionStreamSettledProjection {
    readonly sessionId: string;
    /** 冻结的最终指标（「上次生成」的数据源）。 */
    readonly metrics: SessionStreamUnitMetrics;
    /** run 开始时刻（毫秒）；starting 阶段中断的 run 可能为 0。 */
    readonly startedAtMs: number;
    /** 收尾时刻（毫秒）；持久层回填时以 updated_at_ms 近似。 */
    readonly settledAtMs: number;
    /** 收尾冻结的历时 =「上次生成」；回填时以 settledAtMs-startedAtMs 近似。 */
    readonly elapsedMs: number;
    /**
   * 收尾冻结的末值速率（token/秒）=「上次生成」的速率段数据源。
   * null = 省略速率段（无样本、旧数据、session KKV 行缺失或解析失败）。
   */
    readonly rateTokensPerSecond: number | null;
}

/**
 * 无单元会话消息面在 LRU 表内的**存储形态**：只存消息面本身。
 *
 * in-flight（`loadingMoreMessages`）刻意不入表——LRU 是有界淘汰的，而
 * `loadOlderSessionMessages` 的 idle 分支读-改-写跨一个 `await`：标记若留在表里，别的
 * 路径灌进 CAP+1 个 sessionId 就能把本会话连标记带数据一起淘汰，await 落地
 * 时读到 null ⇒ 本次「上翻更早消息」被静默丢弃（页面永远翻不动）。
 * 标记与兜底基线都在 manager 私有的 `idleLoadingMore`（不参与淘汰）。
 */
export interface IdleMessageViewEntry {
    readonly messages: readonly ChatMessageData[];
    readonly hasMoreMessages: boolean;
    /**
   * DB message id → streamId 接管映射（单元出表时交接；idle 侧的 tail/分页
   * 刷新必须保留它，否则已接管的 assistant 行回退 DB id → remount/闪动）。
   */
    readonly streamRowIds: ReadonlyMap<string, string>;
}

/** 读口形态 = 存储形态 + 从 manager 私有在途表合成的 in-flight 标记。 */
export interface IdleMessageView extends IdleMessageViewEntry {
    readonly loadingMoreMessages: boolean;
}

/** manager 构造参数（声明式依赖：逐成员端口/核心包接口，无 runtime 载体；spec service-composition §5.2 裁决 3）。 */
export interface SessionStreamUnitManagerParams {
    /** run 生命周期与流式事件的订阅源（core 事件总线）。 */
    readonly eventBus: SimpleEventBus;
    /** 泛化中止登记表（stop 与校准探针的判据，与 core run 在途注册共用）。 */
    readonly abortRegistry: AbortRegistry;
    /** 会话读口（保活标签的会话名）。 */
    readonly sessions: SessionRuntimeService;
    /** 项目读口（保活标签的项目名）。 */
    readonly projects: ProjectService;
    /** 消息读口（Step 4 消息管线：单元消息面与 idle 路径回源）。 */
    readonly messages: MessageRuntimeService;
    /**
   * session KKV 面（冻结末值速率的落库/读回）。缺省即速率不落库——
   * 冻结值仍走内存 settled 投影，只是不跨重启（测试/极简装配用；
   * 生产必传）。
   */
    readonly sessionKkv?: SessionKkvService;
    /**
   * 发起一轮对话的入口（fire-and-forget；生产装配传 agent-run 行的 run，
   * 测试注入 mock）。
   */
    readonly runAgentTurn: RunAgentTurnFn;
    /**
   * run 状态持久层服务（可注入；真装配由组装根传
   * `createSessionRunStateService(conn)`）。注入后 manager 构造即异步
   * kick 水合（starting/running 行 → interrupted 单元、settled 行 →
   * settled 投影回填，完成后 markHydrated）。
   */
    readonly runStateService?: SessionStreamRunStateStore;
    /** 通知与保活模块（裁决 5：声明式依赖替代模块单例直引）。 */
    readonly notifications: typeof AgentFinishedNotification;
    /**
   * 实时 token 估算器工厂（stream-metrics-native ②）：透传给每个单元的
   * `tokenEstimatorFactory`（正文/思考各建一条）。不注入 = 旧启发式行为
   * （`ceil(chars/3.35)`），**未收到 usage 前**与旧口径严格一致；usage 到达后
   * 按 ①「基线 + 增量」口径。
   */
    readonly tokenEstimatorFactory?: (sessionId: string) => IncrementalTokenCounter | null;
    /**
   * 量子化让步函数（init-busy-yield Step 2）：水合逐行循环的让步点用。
   * 缺省 YieldQuantum.create()（16ms 时间量子 + setTimeout(0)）；测试经此
   * 注入同步 resolve 的 mock（fake timers 下无需真实定时器）。
   */
    readonly yieldQuantum?: () => Promise<void>;
    /** 写通节流参数透传（测试可覆盖；缺省用模块默认 250ms/1s/1MB）。 */
    readonly writethrough?: {
        readonly intervalMs?: number;
        readonly slowIntervalMs?: number;
        readonly largePayloadChars?: number;
    };
    /** settled(finished/failed) 的宽限销毁时长；缺省用单元模块默认值（测试可覆盖）。 */
    readonly settledGraceMs?: number;
    /** settled 单元 LRU 上限；缺省用单元模块常量（测试可覆盖）。 */
    readonly maxSettledUnits?: number;
}

/**
 * 会话流式单元编排器的方法面（实现住 `../impl/session-stream-unit-manager.service.ts`）：
 * app 级单会话串行 / 跨会话并行 run 的发起门禁、事件收尾、通知与保活，以及
 * per-session 单元注册表（宽限销毁 + LRU）。
 *
 * 生命周期跟随 runtime：Provider retry 重建时须先 {@link SessionStreamUnitManager.dispose} 再销毁连接。
 */
export interface SessionStreamUnitManager {
    /** Provider ready 后注入 UI toast 桥（Manager 在 React 外，跨层注入端口）。 */
    setUiBridge(bridge: SessionStreamUiBridge): void;
    /** Provider ready 后注入偏好读取桥（跨层注入端口）。 */
    setPrefBridge(bridge: SessionStreamPrefBridge): void;
    /** Provider ready 后注入 scope 桥（跨层注入端口）。 */
    setScopeBridge(bridge: SessionStreamScopeBridge): void;
    /** 水合是否完成（完成前 snapshot 一律 null——会话呈现为无 run）。 */
    isHydrated(): boolean;
    /** 标记水合完成（水合流程收尾/无持久层时装配方或测试显式调用）；置位触发一次投影通知。 */
    markHydrated(): void;
    /** 重启水合：扫持久层行恢复内存现场，单飞幂等；失败记日志并 markHydrated 放行。 */
    hydrate(): Promise<void>;
    /** settled 投影读取：该会话「上次生成」的冻结快照；无收尾记录/水合未完成为 null。 */
    getSettledProjection(sessionId: string): SessionStreamSettledProjection | null;
    /**
   * 速率读数口（token/秒）：活跃单元给实时滑窗值；终态单元给收尾冻结末值；
   * 无单元回落 settled 投影的冻结末值（水合完成后可读）。活跃但样本不足返回 null
   * 而不回落上一轮冻结值。
   */
    rateTokensPerSecond(sessionId: string, nowMs: number): number | null;
    /** 遗忘会话（会话删除链路）：销毁该会话单元 + 清 settled 投影与 idle 消息面。 */
    forgetSession(sessionId: string): void;
    /** 某 session 当前是否有进行中的 run（starting|running 单元）。 */
    hasActiveRun(sessionId: string): boolean;
    /** 当前有活跃 run（含消费型子会话 run）的 sessionId 列表（「停止生成」判活数据源）。 */
    activeSessionIds(): readonly string[];
    /** 当前处于中断态（水合回填 interrupted 单元）的 sessionId 集合；水合完成前恒空集。 */
    interruptedSessionIds(): ReadonlySet<string>;
    /** 请求该会话单元清掉流式投影并向全句柄广播 reset-stream（无单元 no-op）。 */
    requestStreamReset(sessionId: string): void;
    /** 某 session 的单元投影：水合未完成/无单元为 null；starting 时 runId 为 null。 */
    snapshot(sessionId: string): SessionStreamUnitView | null;
    /** 订阅投影变更；返回退订函数，dispose 后不再通知。 */
    subscribe(listener: () => void): () => void;
    /** 当前注册表中的单元总数（含活跃与 settled；诊断/测试用）。 */
    unitCount(): number;
    /** 把 webview 句柄挂到该会话的单元（无单元 no-op）；attach 时尝试注入已累积 partial。 */
    attachWebview(sessionId: string, handle: SessionStreamWebviewHandle): void;
    /** 摘除该会话单元上的 webview 句柄（无单元/未注册 no-op）。 */
    detachWebview(sessionId: string, handleId: string): void;
    /**
   * tail 加载：非 force = 会话切换水合语义（缓存命中不回源）；force = 无条件回源 DB。
   * 无单元走 idle 路径（view cache 命中即采纳、miss 回源 messageStore 窄窗）。
   */
    loadSessionTailMessages(sessionId: string, options?: {readonly force?: boolean; readonly projectId?: string}): Promise<Result<readonly ChatMessageData[] | null, AppError>>;
    /** 分页加载更早消息：有单元走单元管线；无单元走 idle 分页（以 idle 视图首行 seq 为锚）。 */
    loadOlderSessionMessages(sessionId: string, projectId?: string): Promise<Result<void, AppError>>;
    /** 消息面统一读取口（Provider 消息显示单一来源）：有单元走投影字段，无单元走 idle 视图。 */
    readMessagesSnapshot(sessionId: string): IdleMessageView | null;
    /** 同步水合（会话切换防闪）：view cache 命中即采纳进 idle 视图、miss 清空；有单元 no-op。 */
    hydrateSessionMessages(sessionId: string, projectId: string): void;
    /** 发起 run：per-session 门禁 + fire-and-forget；同步返回受理/拒绝结果。 */
    startRun(sessionId: string, projectId: string, content: string, options?: SessionStreamStartOptions): SessionStreamStartResult;
    /** 停止指定 registry key 的活跃任务（「停止生成」入口）；未注册返回 false。 */
    stop(key: string): boolean;
    /** Provider retry 重建 runtime 前的销毁：退订事件、销毁单元、递减 refcount、停前台服务。 */
    dispose(): void;
}
