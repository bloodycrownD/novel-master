/**
 * 一轮聊天运行的完整链路：用户消息落库 → 前奏（解析智能体与模型、两道停止检查点）→ 主循环 → 失败收口。
 * task 工具派生子代理运行也走这里的 submitRun。
 *
 * 服务层的 AgentTurnService 只把三端的发送选项原样交给本管理器。受理门禁、起跑/收尾都住
 * 这里的单张内存登记表：每个会话一个条目，记在途请求句柄（子运行同样只登记在途请求）。
 * 运行状态不落持久层，重启后一律视为停止态。
 *
 * 实例状态只有一张在途运行表（会话 id → 条目）：读写它的方法都从非事务实例进入，不进事务范围名单。
 *
 * @module internal/domain/manager/agent/agent-turn
 */

import {AppError, AppErrorOps} from "@/api/common/errors/app-error.js";
import {Cancelled, Completed, Failed, type Outcome, type Interrupt} from "@/api/common/errors/outcome.js";
import type {InFlightRequest} from "@/api/common/cancel/in-flight-request.js";
import {Result} from "@/api/common/errors/result.js";
import {TextBlock, RedactedThinkingBlock, ThinkingBlock, ToolResultBlock, ToolUseBlock} from "@/api/model/message/content-block.js";
import {NovelMasterChatMessage, type MessageContent} from "@/api/model/message/message.js";
import {EVENT_AGENT_RUN_FAILED, EVENT_AGENT_RUN_FINISHED, PreludeRunFinishedEvent, TurnRunFailedEvent, EVENT_AGENT_RUN_STARTED, EVENT_AGENT_STEP_COMMITTED, EVENT_AGENT_STREAM_TEXT_DELTA, EVENT_AGENT_STREAM_THINKING_DELTA, EVENT_AGENT_STREAM_TOOL_USE, EVENT_AGENT_STREAM_USAGE} from "@/api/model/events/event-types.js";
import type {AgentRunResult} from "@/api/model/agent/agent-run-result.js";
import {DEFAULT_AGENT_MAX_STEPS} from "@/internal/domain/model/agent/agent-run-max-steps.js";
import type {UserInput} from "@/api/model/agent/user-input.js";
import {LogFactory} from "@/api/common/log/log-factory.js";
import {BaseManager} from "@/internal/domain/manager/common/base.manager.js";
import {assert} from "@/api/common/util/assert.js";
import {Text} from "@/api/common/util/text.js";
import {DoomLoopDetector} from "@/internal/domain/component/agent/doom-loop-detector.js";
import {ToolUseMutation} from "@/internal/domain/component/tool/tool-use-workspace-mutation-policy.js";
import {ToolRunner, type ParallelToolOutcome, type ToolCall} from "@/internal/domain/manager/tool/core/tool-runner.manager.js";
import type {SessionPromptInputBundle} from "@/api/model/chat/session-prompt-input-bundle.js";
import {CoreContainer} from "@/api/registry/core-container.js";
import {LlmChatRequest} from "@/internal/domain/model/llm/llm-chat-request.js";
import {ThinkingLevelPresets} from "@/internal/domain/model/provider/thinking-level-presets.js";
import type {ModelThinkingParams} from "@/internal/domain/model/provider/model-thinking-params.js";
import {ThinkingContextFilter} from "@/internal/domain/component/prompt/thinking-context.filter.js";
import {TokenEstimatorSolver} from "@/internal/infra/token-estimator/logic/token-estimator-solver.js";
import type {TokenEstimatorStateManager} from "@/internal/domain/manager/usage/token-estimator-state.manager.js";
import type {SimpleEventBus} from "@/api/common/events/simple-event-bus.js";
import type {CompactionEvaluationContext} from "@/internal/domain/model/compaction-conditions/compaction-condition-trigger.js";
import type {MessageStreamChanges} from "@/api/model/message/message-changes.js";
import type {UsageRecordManager} from "@/internal/domain/manager/usage/usage-record.manager.js";
import {AgentStreamRowCoalescer} from "@/internal/domain/component/agent/agent-stream-row.coalescer.js";
import type {LlmChatResult, LlmRequestContent, LlmStreamEvent} from "@/api/model/llm/index.js";
import {Random} from "@/api/common/util/random.js";

const log = LogFactory.create("agent.turn");



/** 模型请求重试：最多再来几次、起步隔多久、最长隔多久、间隔上下浮动多少。 */
const MAX_REQUEST_RETRIES = 2;
const RETRY_BASE_DELAY_MS = 200;
const RETRY_MAX_DELAY_MS = 2_000;
const RETRY_JITTER_RATIO = 0.2;

/** 这些事件到了，说明这次尝试已经给用户吐过字，失败后不再重试。 */
const VISIBLE_STREAM_EVENT_TYPES: ReadonlySet<LlmStreamEvent["type"]> = new Set(["CHAT:TEXT_DELTA", "CHAT:THINKING_DELTA", "CHAT:TOOL_USE"]);

/** 一次运行在这份代码里的停止状态：一个布尔，加上当前握着的内层请求。 */
interface RunStop {
    isStopped(): boolean;
    /** 握住一个内层请求：本侧已停就立刻按下它；它落定前本侧被停，就按下它。 */
    hold<T>(request: InFlightRequest<T>): InFlightRequest<T>;
    /** 重试前的等待；本侧被停立刻结束。 */
    wait(ms: number): Promise<void>;
}

/** {@link AgentRunner.wrapStreamForBus} 的参数对象（>4 参收口）。 */
type StreamBusWrapParams = {
    readonly bus: SimpleEventBus;
    readonly sessionId: string;
    readonly runId: string;
    /**
   * run 级 usage 累计基线（跨 step 存活；step 循环外创建、随 run 生命周期
   * 存取）。流中 usage 事件是 step 口径累计，换算 run 级 = 基线 + step 累计。
   */
    readonly usageBase?: { completionTokens: number };
    /** 用户自有 onStream；缺省只发 bus。 */
    readonly userOnStream?: StreamEventListener;
};

/** 流式事件监听回调（bus 合批包装与 userOnStream 共用同一形状）。 */
type StreamEventListener = (event: LlmStreamEvent) => void;

/** 流式事件的单微任务合批包装：纯函数集合，无依赖无状态，不进登记表。 */
export class AgentRunner {
    /**
   * @internal Exposed for stream-bus deferral unit tests.
   *
   * nm-style: keep-public — 本函数独立承载「单 microtask 合批」状态机
   * （pendingQueue / flushScheduled）与跨批次顺序不变量，6 条 stream-bus 测试
   * 直接钉住该语义；内联进主循环会把状态机与 step 循环耦合，顺序测试也不得不
   * 驱动整个运行，故保留导出作为测试支持 API。
   *
   * 这里不再为每个 stream event 各自 `queueMicrotask`：那样 N 个 event 会插进 N 条微任务，
   * 中间可能被其它微任务（订阅者倒序调用、scheduler 等）插入，跨批次顺序不稳。
   *
   * 改成单个"合并刷新"：同一同步批次的全部 stream event 先压进 `pendingQueue`，只调度一次
   * `queueMicrotask(flush)`。flush 里按 FIFO 顺序逐条 publish，保证批次内顺序确定、
   * 批次间也只有一个微任务槽位，跨批次顺序不会被随机插入打乱。bus.publish 仍然不在调用方
   * 同步执行（避免订阅者中途回访发布方产生的重入）。
   */
    static wrapStreamForBus(p: StreamBusWrapParams): StreamEventListener | undefined {
    const { bus, sessionId, runId, usageBase, userOnStream } = p;
    // 待发布的 bus event 列表；同一同步批次内累积，由唯一一个 microtask 一次性 flush。
    const pendingQueue: Array<() => void> = [];
    let flushScheduled = false;

    // nm-style: keep-closure — 单 microtask 合批状态机的调度核心：flushScheduled/pendingQueue 双槽可变状态 + 回调内先重置标志再 drain（微任务时序即语义：批内 FIFO、批间单槽位），参数化需 holder 且仍内嵌 microtask 闭包，纯搬家。
    const enqueuePublish = (publish: () => void): void => {
        pendingQueue.push(publish);
        if (flushScheduled) {
            return;
        }
        flushScheduled = true;
        queueMicrotask(() => {
            // 先重置调度标志，让 flush 期间新加入的事件能在下一个微任务里再排（保留批语义）。
            flushScheduled = false;
            const drain = pendingQueue.splice(0, pendingQueue.length);
            for (const publish of drain) {
                publish();
            }
        });
    };

    // nm-style: keep-closure — 逃逸闭包：它就是 wrapStreamForBus 返回的 StreamEventListener（API 契约要求闭包形态），拆成模块函数后返回点仍需一层包装闭包，闭包只是换位置。
    const scheduleStreamPublish = (ev: LlmStreamEvent): void => {
        if (ev.type === "CHAT:TEXT_DELTA") {
            enqueuePublish(() =>
                bus.publish(EVENT_AGENT_STREAM_TEXT_DELTA, {
                    sessionId,
                    runId,
                    text: ev.text,
                })
            );
        } else if (ev.type === "CHAT:THINKING_DELTA") {
            enqueuePublish(() =>
                bus.publish(EVENT_AGENT_STREAM_THINKING_DELTA, {
                    sessionId,
                    runId,
                    text: ev.text,
                })
            );
        } else if (ev.type === "CHAT:TOOL_USE") {
            enqueuePublish(() =>
                bus.publish(EVENT_AGENT_STREAM_TOOL_USE, {
                    sessionId,
                    runId,
                    id: ev.id,
                    name: ev.name,
                    input: ev.input,
                })
            );
        } else if (ev.type === "CHAT:USAGE") {
            // step 口径累计 → run 级换算：基线（前序 step 终值之和）+ 本 step 累计。
            // 基线随每 step done 后的补发并基线推进（见 run() 内 done 补发）。
            const stepCompletion = ev.usage.completionTokens;
            if (stepCompletion != null) {
                const runCompletion = (usageBase?.completionTokens ?? 0) + stepCompletion;
                enqueuePublish(() =>
                    bus.publish(EVENT_AGENT_STREAM_USAGE, {
                        sessionId,
                        runId,
                        completionTokens: runCompletion,
                        source: "usage",
                    })
                );
            }
        }
    };

    if (userOnStream == null) {
        return scheduleStreamPublish;
    }

    return (ev: LlmStreamEvent) => {
        scheduleStreamPublish(ev);
        userOnStream(ev);
    };
    }
}

export class AgentTurnManager extends BaseManager {
    protected readonly row = "agentTurnManager";

    // —— 依赖取值属性：条目与行在用的时候才经容器取 ——
    private get sessionRepository() { return this.container.get("sessionRepository"); }
    private get messageManager() { return this.container.get("messageManager"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get messageCheckpointManager() { return this.container.get("messageCheckpointManager"); }
    private get eventBus() { return this.container.get("eventBus"); }
    private get persistentPreferences() { return this.container.get("persistentPreferences"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get agentManager() { return this.container.get("agentManager"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get modelManager() { return this.container.get("modelManager"); }
    private get sessionRunRepository() { return this.container.get("sessionRunRepository"); }

    /** 并行工具执行器（内部行 toolRunner；派发前由本管理器在本步工具实体数组里校验）。 */
    private get toolRunner(): ToolRunner { return CoreContainer.get("toolRunner"); }
    /** 已保存模型（仓储行）。 */
    private get modelRepository() { return CoreContainer.get("modelRepository"); }
    /** 服务商（管理器行）。 */
    private get providerManager() { return CoreContainer.get("providerManager"); }
    /** 协议分发（管理器行）。 */
    private get llmProtocolManager() { return CoreContainer.get("llmProtocolManager"); }
    /** token 估算累加器写口（管理器行，登记由读取链落）：每轮成功返回后观测一次。 */
    private get tokenEstimatorStateManager(): TokenEstimatorStateManager { return CoreContainer.get("tokenEstimatorStateManager"); }
    private get promptInput() { return CoreContainer.get("promptInputManager"); }
    /** 用量账本写口（管理器行）；模型消息落库后记一行账本。 */
    private get usageRecords(): UsageRecordManager { return CoreContainer.get("usageRecordManager"); }

    /** 查询该会话登记着的在途运行，没有就交回 null：「在不在途」由调用方自己判，要等结果的从这里拿 `result`。 */
    queryRun(sessionId: string): InFlightRequest<AgentRunResult> | null {
        return this.sessionRunRepository.queryRunById(sessionId);
    }

    /** 中断该会话的在途运行：按下它的停止按钮，运行在下一个检查点自己停下；未登记时什么都不做。 */
    cancelRun(sessionId: string): void {
        this.sessionRunRepository.queryRunById(sessionId)?.abort();
    }

    /** 发起一轮运行，交回在途请求：结果在停止检查点命中或主循环跑完时落定——跑完是 Completed、按停是 Cancelled("user-stop")、已知失败是 Failed；`abort()` 按下这一轮的停止信号。 */
    submitRun(sessionId: string, input: UserInput): InFlightRequest<AgentRunResult> {
        const controller = new AbortController();
        const request: InFlightRequest<AgentRunResult> = {
            result: Promise.resolve().then(async () => {
                try {
                    return await this.runTurn(sessionId, input, controller.signal);
                } finally {
                    this.sessionRunRepository.deleteRunById(sessionId);
                }
            }),
            abort: () => controller.abort(),
        };
        // 登记排在任何慢操作之前：发送期间的停止与活跃检查都看这张表。
        this.sessionRunRepository.insertRun(sessionId, request);
        return request;
    }

    // nm-style: keep-public — 回合运行正文（前奏、停止检查点与主循环），独立成方法才可读；内联会把提交闭包撑爆。
    private async runTurn(sessionId: string, input: UserInput, signal: AbortSignal): Promise<Outcome<AgentRunResult>> {
        const found = await this.sessionRepository.queryById(sessionId, { deleted: false });
        const foundSession = found.ensure((row) => row != null, new AppError("CHAT_NOT_FOUND", { detail: `session not found: sessionId`, kind: "session", id: sessionId }));
        if (!foundSession.ok) {
            return new Failed(foundSession.error);
        }
        const session = foundSession.value;
        const trimmed = input.text.trim();
        const composerAttachments = input.attachments.filter((a) => a.kind !== "annotate");
        const annotateDrafts = input.attachments.filter((a) => a.kind === "annotate");

        // 前奏里的停止检查点：命中就跳过剩余前奏、交回合成 cancelled。主循环从未起步，所以不发
        // RUN_STARTED，但要**发一条 FINISHED(runId:'') 收口**——手机端靠它解锁输入框、归零运行计数，
        // 不补这条就永远卡在「运行中」。两道检查点：
        //   ⓪ 用户消息落库之前 —— 这次发送根本没发生，面板上什么都不该出现；
        //   ① 用户消息落库之后 —— 消息已在库里，但本次运行一步都没跑。

        // 收口 try：已知失败在各处直接发 FAILED(runId:'') 后以返回值交回；这个 catch 只兜真正的未知异常
        // （前奏或主循环 await 到一半 reject）——那时核心还没发过终态，同样补一条 FAILED 收口。
        try {
            // 检查点⓪：用户消息还没落库。命中意味着「这次发送根本没发生」——没有消息、没有检查点、
            // 没有任何落库痕迹，所以收口后界面刷新拿回的是旧列表，这是正确行为；绝不能借刷新凭空显示一条消息。
            if (signal.aborted) {
                this.eventBus.publish(EVENT_AGENT_RUN_FINISHED, new PreludeRunFinishedEvent(session));
                return new Cancelled("user-stop");
            }

            const agentId = session.agentId;
            // nm-style: keep-branch — 运行入口的前置检查：其后是整个回合正文，倒挂（把正文包进 if）没有意义，主体保持平铺。
            if (agentId == null) {
                const failure = new AppError("CHAT_NOT_FOUND", { detail: `session not found or unconfigured: ${session.id}`, kind: "session", id: session.id });
                this.eventBus.publish(EVENT_AGENT_RUN_FAILED, new TurnRunFailedEvent(session, failure));
                return new Failed(failure);
            }
            const definitionFound = await this.agentManager.queryMergedById(session.projectId, agentId);
            // nm-style: keep-branch — 把上一步的错原样交还的提前返回，只是先发一条 FAILED(runId:'') 终态。
            if (!definitionFound.ok) {
                this.eventBus.publish(EVENT_AGENT_RUN_FAILED, new TurnRunFailedEvent(session, definitionFound.error));
                return new Failed(definitionFound.error);
            }
            const definition = definitionFound.value;

            const hasInput = trimmed !== "" || composerAttachments.length > 0 || annotateDrafts.length > 0;

            if (!hasInput) {
                // 空输入只在前一条也是 user 时续跑，否则没有可续的内容。
                // 只判末条角色：tail(1) 降序单行读（含 hidden，与全量末条同义）。不用全量
                // 全表读——含 hidden 整表解压，压缩会话上秒级。
                const tailRead = await this.messageManager.queryByParams({ sessionId: session.id, limit: 1, descending: true });
                if (!tailRead.ok) {
                    this.eventBus.publish(EVENT_AGENT_RUN_FAILED, new TurnRunFailedEvent(session, tailRead.error));
                    return new Failed(tailRead.error);
                }
                if (tailRead.value[0]?.role !== "user") {
                    const failure = new AppError("AGENT_MESSAGE_EMPTY");
                    this.eventBus.publish(EVENT_AGENT_RUN_FAILED, new TurnRunFailedEvent(session, failure));
                    return new Failed(failure);
                }
            }

            // 主会话流式开关（每 run 快照）：只是显示方式，读失败（坏值或读口报错）一律退回默认流式并记日志，不炸 run。
            // 子会话（task 派生的子代理运行）读独立的子代理流式开关，主会话读主开关；读失败一律回退默认流式。
            const streamPref = await (session.parentSessionId != null ? this.persistentPreferences.getSubagentStreamEnabled() : this.persistentPreferences.getLlmStreamEnabled());
            if (!streamPref.ok) log.error("llmStream pref read failed", {error: streamPref.error});
            const stream = streamPref.ok ? streamPref.value : true;
            // 本次运行的模型：会话上生效的模型（智能体定义 pin 的优先，会话记录的兜底）。
            const sessionModel = await this.modelManager.queryBySession(session);
            // nm-style: keep-branch — 把上一步的错原样交还的提前返回，只是先发一条 FAILED(runId:'') 终态。
            if (!sessionModel.ok) {
                this.eventBus.publish(EVENT_AGENT_RUN_FAILED, new TurnRunFailedEvent(session, sessionModel.error));
                return new Failed(sessionModel.error);
            }
            const savedModelId = sessionModel.value.id;
            if (savedModelId === "") {
                const failure = new AppError("AGENT_MODEL_NOT_SET");
                this.eventBus.publish(EVENT_AGENT_RUN_FAILED, new TurnRunFailedEvent(session, failure));
                return new Failed(failure);
            }

            // 新 append：附件与批注直 concat（禁 path 去重，同 path 的批注不丢条）
            const mergedAttachments = [...composerAttachments, ...annotateDrafts];


            // 每条新 user 消息都写 baseline checkpoint，确保后续步骤失败时 undo_send 仍有可回滚点；若仅在 user_ops
            // 附件非空时才 capture，普通纯文本 chat 路径无 baseline，undo_send 时 targetTree 空 → 删光工作区。
            if (hasInput) {
                const userMessage = NovelMasterChatMessage.builder().role("user").content(TextBlock.fromText(trimmed))
                                                    .attachments(mergedAttachments).build();
                const appended = await this.messageManager.append(session.id, userMessage);
                if (!appended.ok) {
                    this.eventBus.publish(EVENT_AGENT_RUN_FAILED, new TurnRunFailedEvent(session, appended.error));
                    return new Failed(appended.error);
                }
                // 子会话的工作区是父会话的，按子会话 id 取根拍不到东西，不拍基线（回滚只删消息）。
                if (session.parentSessionId == null) {
                    const captured = await this.messageCheckpointManager.capture(session.id, session.projectId, appended.value.id);
                    if (!captured.ok) {
                        this.eventBus.publish(EVENT_AGENT_RUN_FAILED, new TurnRunFailedEvent(session, captured.error));
                        return new Failed(captured.error);
                    }
                }
            }

            // 检查点①：用户消息已落库但主循环还没起步，命中即收尾。
            if (signal.aborted) {
                // 先发 FINISHED('') 再返回合成 cancelled：消息已在库里而面板未必已拿到，
                // 手机端靠「runId==='' 强制全量刷新」把这条消息捞回面板。
                this.eventBus.publish(EVENT_AGENT_RUN_FINISHED, new PreludeRunFinishedEvent(session));
                return new Cancelled("user-stop");
            }

            let stopped = false;
            let inner: InFlightRequest<unknown> | null = null;
            let wake: (() => void) | null = null;
            const stop: RunStop = {
                isStopped: () => stopped,
                hold: (request) => {
                    if (stopped) {
                        request.abort();
                    } else {
                        inner = request;
                        const release = () => { if (inner === request) inner = null; };
                        request.result.then(release, release);
                    }
                    return request;
                },
                wait: (ms) => new Promise<void>((resolve) => {
                    if (stopped) {
                        resolve();
                        return;
                    }
                    const timer = setTimeout(() => { wake = null; resolve(); }, ms);
                    wake = () => { clearTimeout(timer); resolve(); };
                }),
            };
            signal.addEventListener("abort", () => { stopped = true; inner?.abort(); wake?.(); }, { once: true });
            const runResult = await (async (): Promise<Result<AgentRunResult, AppError>> => {
                const { projectId } = session;
                const compactionConditions = CoreContainer.get("compactionConditionsService");
                const bus = this.eventBus;

                const runId = Random.uuid();

                // 注意：EVENT_AGENT_RUN_STARTED 发在主循环起步之前、前置读取之后。若在 runId 生成后立刻发，
                // 前置读取（查模型 / 服务商 / 密钥、读偏好）抛错时就会「STARTED 已发、终态一个都没有」。
                // 现在这段窗口里的已知失败由 failBeforeStart 发 FAILED(runId:'')，抛出的异常由调用方收口补发。

                /**
                 * STARTED 之前的已知失败收尾：还没发过「运行开始」，终态带空 runId（两端按
                 * 「没有 STARTED 的前奏终态」收口）。主循环里的已知失败在 finishRunFailure 发终态。
                 */
                // nm-style: keep-tmp-rule — 运行生命周期事件在本管理器内发全（STARTED 前的已知失败也发终态），与同函数已登记的 finishRunFailure 同族。
                const failBeforeStart = (error: AppError): Result<AgentRunResult, AppError> => {
                    bus.publish(EVENT_AGENT_RUN_FAILED, { sessionId, projectId, runId: "", error: error.message });
                    return Result.err(error);
                };

                let stopReason: AgentRunResult["stop"] = "max_steps";
                /** 最后一轮模型的回复，随结果交回。 */
                let last: LlmChatResult | undefined;
                /** 本轮 run 是否已有 assistant 消息落库（含流式插行与 abort partial）；空回复占位据此避免重复落条。 */
                let assistantAppendedInRun = false;
                /** 当前 step 流式行的收尾前冲刷（失败 / 取消早退时停掉定时器并等已排队写入落地）；无流式行时为 null。 */
                let stopStreamingRowOnStop: (() => Promise<void>) | null = null;
                let vfsMutatedInRun = false;

                const maxSteps = definition.runtime?.maxSteps ?? DEFAULT_AGENT_MAX_STEPS;
                // 死循环检测器按 run 建一个：跨轮窗口状态收在实例里，主循环不用手动维护。
                const doomLoop = new DoomLoopDetector();

                // run 级 usage 累计基线（跨 step 存活）：前序 step 请求 done 后并入的
                // 输出侧终值之和。每 step 流中 usage 事件是 step 口径累计，透传前以
                // 该基线换算为 run 级（多 step 累加），payload 直接带 run 级值、消费端
                // 零算术。经 wrapStreamForBus 的 params 传入（每 step 重建的包装闭包共享
                // 同一可变基线）。
                const runUsageBase = { completionTokens: 0 };

                // assistant 落库的 model_name 来源（vendorModelId）；每 run 查一次即可。
                // 运行时检查（fail-fast，无回落）：悬空引用与已关闭的模型在发任何请求前
                // 直接失败——旧「查不到降级 append 不带 model_name」的口径已随模型启用
                // 开关收紧；前奏发生在任何请求发出之前，「不存在」「已关闭」统一本码，
                // 不走 request() 的双轨。主 try 之前的已知失败经 failBeforeStart 发终态后沿返回值交回。
                const savedModelFound = await this.modelRepository.queryById({ id: savedModelId, enabled: true });
                if (!savedModelFound.ok) {
                    return failBeforeStart(savedModelFound.error);
                }
                if (savedModelFound.value == null) {
                    return failBeforeStart(new AppError("PROVIDER_MODEL_UNAVAILABLE", { modelId: savedModelId, model_label: savedModelId }));
                }
                const savedModel = savedModelFound.value;
                // 发请求要用的服务商、密钥、采样与思考参数一轮只解析一次；循环里每一步只换消息。
                const providerFound = await this.providerManager.queryById(savedModel.providerId);
                if (!providerFound.ok) {
                    return failBeforeStart(providerFound.error);
                }
                if (providerFound.value == null) {
                    return failBeforeStart(new AppError("PROVIDER_NOT_FOUND", { detail: `Provider not found: ${savedModel.providerId}`, providerId: savedModel.providerId }));
                }
                const provider = providerFound.value;
                const apiKeyFound = await this.providerManager.queryApiKeyByProvider(provider);
                // nm-style: keep-branch — 把上一步的错原样交还的提前返回，只是先经 failBeforeStart 发终态。
                if (!apiKeyFound.ok) {
                    return failBeforeStart(apiKeyFound.error);
                }
                const apiKey = apiKeyFound.value;
                const savedSampling = savedModel.settings.sampling;
                const sampling = savedSampling.enabled && savedSampling.params != null ? savedSampling.params : undefined;
                const thinkingLevel = savedModel.settings.thinkingLevel;
                let thinking: ModelThinkingParams | undefined;
                if (thinkingLevel !== "off") {
                    thinking = ThinkingLevelPresets.toModelThinkingParams(thinkingLevel, provider.protocol, savedModel.vendorModelId, savedSampling);
                }

                // 思考上下文偏好（每 run 一次快照，对齐 savedModel 的读法）：
                // run 中途切换开关不影响进行中的 run，同 run 内各 step 口径一致。
                // 读失败（存了坏值或读口报错）不炸 run：回退 false（默认关）并记日志；用户重置偏好后自然恢复。
                let thinkingContextEnabled = false;
                if (this.persistentPreferences != null) {
                    const pref = await this.persistentPreferences.getThinkingContextEnabled();
                    if (!pref.ok) {
                        log.error("thinking_context_pref_read_failed", {
                            stage: "thinking_context_pref",
                            key: "chat.thinkingContext",
                            code: pref.error.key,
                            fallback: false,
                            error: pref.error,
                        });
                    } else {
                        thinkingContextEnabled = pref.value;
                    }
                }

                // 档位前置门快照：与请求里 thinking 参数的解析同口径
                // （thinkingLevel !== "off" 时才写 body.thinking）。
                const requestThinkingEnabled = savedModel.settings.thinkingLevel !== "off";

                // nm-style: keep-closure — 变异捕获 stopReason 是 run() 局部 let（收尾装进 Result，另有 completed / max_steps 两处直接赋值）：该闭包唯一职责是给 11 个取消检查点统一写哨兵值（_branch 参数纯文档），参数化需 {current} 槽或把赋值穿透 11 个 await 点，收益为零且丢检查点标签。
                /**
             * 统一 abort 处理：置 stopReason，保留已写入的 partial assistant。
             *
             * 所有检测点与 catch 分支命中 AbortError 都走这里，保证 abort 后 stopReason 一致；
             * 已写入的 assistant 消息保留（用户能看到模型刚吐出的内容）。
             */
                const handleAbort = async (_branch: string): Promise<void> => {
                    stopReason = "cancelled";
                };

                // 已知失败的统一收尾（自主 catch else 分支提取，10 处解包点与两处内层 catch 共用）。
                // 入口先做取消优先路由（原主 catch 的首条判定随提取搬入）：现状任何冒到主 catch
                // 的异常——包括失败恰逢用户已点停止——只要本侧已被按停都会被路由进 handleAbort，
                // 走 FINISHED(cancelled) 而非 FAILED；提取后该判定随函数走，全部调用点行为不变。
                // - 取消分支：handleAbort + 内联取消收尾（FINISHED 事件、KKV 失效、Result.ok 取消
                //   形态，与 break 落出主 try 后的正常收尾段逐项等价），不落失败消息、不发 FAILED；
                // - 失败分支：流式行收尾 → FAILED 事件 → 错误沿 Result.err 交回；非 AppError 的
                //   未知异常包成 INFRA_UNEXPECTED_ERROR，原始值挂在 cause 上。
                // 两条分支互斥，终态事件恰好一条。
                const finishRunFailure = async (e: unknown): Promise<Result<AgentRunResult, AppError>> => {
                    if (stop.isStopped() || (e instanceof Error && e.name === "AbortError")) {
                        await stopStreamingRowOnStop?.();
                        stopStreamingRowOnStop = null;
                        await handleAbort("catch_abort");
                        bus.publish(EVENT_AGENT_RUN_FINISHED, { sessionId, projectId, runId, stop: stopReason, vfsMutated: vfsMutatedInRun });
                        return Result.ok({ stop: stopReason, last });
                    }
                    const runError = e instanceof Error ? e.message : String(e);
                    // 失败不落假消息：已吐过的半截内容留在库里，一个字没吐就什么都不落；
                    // 两端输入框守卫改读「上一次运行是否失败」，不再靠尾部 assistant 解锁。
                    await stopStreamingRowOnStop?.();
                    stopStreamingRowOnStop = null;
                    bus.publish(EVENT_AGENT_RUN_FAILED, {
                        sessionId,
                        projectId,
                        runId,
                        error: runError,
                    });
                    // 收尾（FAILED 事件）已在上完成，失败沿返回值交回。
                    return Result.err(AppErrorOps.fromUnknown(e));
                };

                // STARTED 下移落点：紧贴主 try 之前，与主 try 的 FAILED /
                // FINISHED 构成「要么都发、要么都不发」的配对（细因见上方 runId 生成
                // 处的注释）。紧邻 try 也保证 publish 与随后的失败处理之间没有其他 await
                // 缝隙——事件到达时下游一定还能看到紧随其后的终态。
                bus.publish(EVENT_AGENT_RUN_STARTED, { sessionId, projectId, runId });

                try {
                    for (let step = 0; step < maxSteps; step++) {
                        if (stop.isStopped()) {
                            await handleAbort("loop_start");
                            break;
                        }
                        let stepCompactionEmitted = false;

                        // 可见-only 走 SQL 层过滤（`AND hidden = 0`，不解压隐藏行正文）。本读每 step 一次，
                        // 压缩/置位后的会话里 hidden 行常占多数——全量拉回再逐条解压是大会话上的秒级卡顿源。
                        const visibleRead = await this.messageManager.queryByParams({ sessionId, hidden: false });
                        if (!visibleRead.ok) {
                            return finishRunFailure(visibleRead.error);
                        }
                        const visible = visibleRead.value;
                        const visibleMessageCount = visible.length;
                        if (stop.isStopped()) {
                            await handleAbort("after_session_list");
                            break;
                        }

                        // 提示词输入（system + messages + tools）与能直接执行的工具实体，与预览 / token 读口同一个入口：
                        // 会话行、agent、可见消息、工作区归属、工具名单与实体都由 promptInput 按会话解析（子 agent 顺着父会话链归到父工作区；file_cache 按 session 自身，子会话缓存隔离）。
                        // 时间与工具实体按会话记成回合快照（第 0 步换新），让每步请求成为前一步的纯追加。
                        // 本轮运行终止时连带掐断这一步拼装，取值函数在文件边界自己停下——非完成分支在此显式路由进
                        // handleAbort，不能依赖下方 catch 的停止状态兜底判定。
                        // fingerprint 随 renderContext 进压缩评估：token-ratio 触发器靠它命中估算记忆；task 的运行期数据只有主会话需要（子会话名单里没有 task）。
                        const building = this.promptInput.build(session, step, { definition, ...(session.parentSessionId == null ? { taskContext: { savedModelId } } : {}) });
                        const built: Outcome<Result<SessionPromptInputBundle, AppError>> = await stop.hold(building).result;
                        if (built.kind !== "completed") {
                            await handleAbort("after_prompt_input_build");
                            break;
                        }
                        if (!built.value.ok) {
                            return finishRunFailure(built.value.error);
                        }
                        const { layout, renderContext: promptRenderCtx, input: promptInput, tools: turnTools } = built.value.value;

                        const compactionEvaluation: CompactionEvaluationContext = {
                            sessionId,
                            model: savedModel,
                            layout,
                            ctx: promptRenderCtx,
                            // 处理前的请求内容（消息尚未经导出归一 / 思考剥离 / 孤儿归一），tools 段计入，
                            // 与 API 口径可比；sessionKkv 不进评估入参（仓储不当参数传）：token-ratio 触发器
                            // 经内部行 sessionKkv 自取，同代同实例，读口照旧命中落库 API 值。
                            request: promptInput,
                            // 本 step 开头读到的可见消息条数，透传给 VisibleFloorTrigger，触发器不再读会话。
                            visibleMessageCount,
                        };
                        const evaluated = await compactionConditions.shouldRequestCompaction(compactionEvaluation);
                        if (!evaluated.ok) {
                            return finishRunFailure(evaluated.error);
                        }
                        const shouldCompact = evaluated.value;
                        if (stop.isStopped()) {
                            await handleAbort("after_compaction_eval");
                            break;
                        }
                        if (shouldCompact && !stepCompactionEmitted) {
                            // 条件压缩直接调压缩 ops，不走事件编排（无状态协作类，会话 KKV 与消息在其类内取）；行实例一代一套，每回现造。
                            const compactionMessages = CoreContainer.get("messageRuntimeService");
                            const compaction = compactionMessages == null ? null : CoreContainer.get("compactionOps");
                            assert(compaction != null, "compaction requires messages");
                            const hiddenDepth = await compactionConditions.getHideStartDepth();
                            if (!hiddenDepth.ok) {
                                return finishRunFailure(hiddenDepth.error);
                            }
                            const hideStartDepth = hiddenDepth.value;
                            await compaction.run({ sessionId, hideStartDepth });
                            stepCompactionEmitted = true;
                        }

                        const llmInput = promptInput;
                        const zones = CoreContainer.get("promptBuilder").zones(layout, {
                            agentStepIndex: step,
                            workplaceDisplay: promptRenderCtx.workplaceDisplay,
                        });
                        const protocol = provider.protocol;
                        const exportMessages = CoreContainer.get("llmExport").normalize(llmInput.messages, zones);
                        // 思考上下文剥离：LlmExport.normalize 之后、orphan 归一化之前。
                        // 容量 1 判定只看 assistant 消息，与 orphan 归一化顺序无耦合，
                        // 此处保持既有插入位置（历史顺序、避免无关行为差异）。
                        const strippedMessages = ThinkingContextFilter.applyForLlm(exportMessages, {
                            enabled: thinkingContextEnabled,
                            protocol,
                            retainProtocolMinimum: true,
                            requestThinkingEnabled,
                        });
                        const llmMessages = CoreContainer.get("orphanToolResults").normalizeForLlm(strippedMessages);

                        // 本 step 实际发出的请求内容：发给服务商的请求由它加传输字段构成，
                        // 权重拟合也读它（不是 cliText 投影——cliText 缺工具定义、思考块与每条消息开销，
                        // 拿它拟合会让权重随工具数漂移）。attempt 之间请求相同，构造一次。
                        const requestContent: LlmRequestContent = { system: llmInput.system, messages: llmMessages, tools: promptInput.tools };

                        // 流式 semi-row：首个内容增量到达时插 assistant 行，之后节流写进同一行；一步结束前 settle。
                        const streamRow = new AgentStreamRowCoalescer(this.messageManager, { sessionId, projectId }, () => { assistantAppendedInRun = true; }, protocol);
                        stopStreamingRowOnStop = () => streamRow.settle(true);

                        // 计时采集（spec 指标口径）：requestStartedAtMs 为请求发起时刻；
                        // 首个内容事件（CHAT:TEXT_DELTA / CHAT:THINKING_DELTA）到达时记 firstContentAtMs。
                        // 非流式（无 onStream）时 firstContentAtMs 保持 null，TTFT 取完成时刻。
                        const requestStartedAtMs = Date.now();
                        let firstContentAtMs: number | null = null;
                        let innerOnStream: StreamEventListener | undefined;
                        if (stream) {
                            innerOnStream = AgentRunner.wrapStreamForBus({ bus, sessionId, runId, usageBase: runUsageBase });
                        }
                        // 在 bus 分发层之外再包一层 timing onStream：只记首个内容事件时刻，
                        // 不改变事件流向内层回调；wrapStreamForBus 本身不动。
                        // 这一步的结果从 CHAT:END 事件上取（流被终止时它照样会到）；
                        // 返回值只在非流式、没有事件时使用。
                        let stepResult: LlmChatResult | undefined;
                        let onStream: StreamEventListener | undefined;
                        if (stream) {
                            const emitToInner = innerOnStream;
                            onStream = (ev: LlmStreamEvent) => {
                                if (ev.type === "CHAT:END") {
                                    stepResult ??= ev.result;
                                } else {
                                    if (ev.type === "CHAT:TEXT_DELTA" || ev.type === "CHAT:THINKING_DELTA") {
                                        if (firstContentAtMs == null) {
                                            firstContentAtMs = Date.now();
                                        }
                                        streamRow.push(ev.type === "CHAT:TEXT_DELTA" ? "text" : "thinking", ev.text);
                                    }
                                    emitToInner?.(ev);
                                }
                            };
                        }

                        let interrupted = false;
                        let result: LlmChatResult;
                        try {
                            // 协议层一次只发一次；失败后要不要原样再发由这里决定：还没给用户吐过字、又是限流或服务端故障，就退避后再试。
                            let requested: Outcome<LlmChatResult>;
                            let attempt = 0;
                            let attemptEmitted = false;
                            while (true) {
                                const interrupt: Interrupt | null = stop.isStopped() ? new Cancelled("user-stop") : null;
                                if (interrupt != null) { requested = interrupt; break; }
                                attempt += 1;
                                attemptEmitted = false;
                                assert(llmMessages.length > 0, "llm request requires at least one message");
                                const chatRequest = new LlmChatRequest({
                                    baseUrl: provider.baseUrl,
                                    apiKey,
                                    vendorModelId: savedModel.vendorModelId,
                                    history: requestContent.messages,
                                    system: requestContent.system,
                                    tools: requestContent.tools,
                                    stream,
                                    onStream: onStream == null ? undefined : (ev) => { if (VISIBLE_STREAM_EVENT_TYPES.has(ev.type)) { attemptEmitted = true; } onStream(ev); },
                                    sampling,
                                    thinking,
                                    extraBody: provider.bodyParams,
                                    extraHeaders: provider.headers,
                                });
                                // 运行被终止时连带掐断这一次尝试；请求自己结束，或被掐断，都从它身上等结果。
                                requested = await stop.hold(this.llmProtocolManager.chat(protocol, chatRequest)).result;
                                // 值得原样再发一次的失败只有两种：首包还没到就超时，以及限流（429）或服务端故障（5xx）；
                                // 已经给用户吐过字、鉴权或请求不合法、其它服务商错误都直接交出去。
                                if (requested.kind === "failed" && attempt <= MAX_REQUEST_RETRIES && !attemptEmitted) {
                                    const error = requested.error;
                                    const status = error.details?.status;
                                    let retryable = !error.key.startsWith("PROVIDER_");
                                    if (error.key === "PROVIDER_STREAM_TIMEOUT") { retryable = error.details?.phase === "first-chunk"; }
                                    if (error.key === "PROVIDER_HTTP_ERROR") { retryable = !error.message.toLowerCase().includes("abort") && (typeof status !== "number" || status === 429 || status >= 500); }
                                    if (retryable) {
                                        const baseDelayMs = Math.min(RETRY_BASE_DELAY_MS * 2 ** Math.max(0, attempt - 1), RETRY_MAX_DELAY_MS);
                                        const delayMs = Math.max(0, Math.round(baseDelayMs + (Math.random() * 2 - 1) * baseDelayMs * RETRY_JITTER_RATIO));
                                        if (delayMs > 0) {
                                            await stop.wait(delayMs);
                                        }
                                        continue;
                                    }
                                }
                                break;
                            }
                            // 失败交统一失败收尾；流式时结果从结束事件上取，被取消也带着已输出的内容，存下来之后再退出。
                            if (requested.kind === "failed") {
                                return finishRunFailure(requested.error);
                            }
                            const value = requested.kind === "completed" ? requested.value : undefined;
                            interrupted = requested.kind !== "completed";
                            const streamed = stepResult ?? value;
                            if (streamed == null) {
                                await stopStreamingRowOnStop?.();
                                stopStreamingRowOnStop = null;
                                await handleAbort("model_request_catch");
                                break;
                            }
                            result = streamed;
                        } catch (e: unknown) {
                            if (stop.isStopped() || (e instanceof Error && e.name === "AbortError")) {
                                await stopStreamingRowOnStop?.();
                                stopStreamingRowOnStop = null;
                                await handleAbort("model_request_catch");
                                break;
                            }
                            // 非取消异常交统一失败收尾（FAILED 事件 / 失败消息落库 / AppError 分流）。
                            return finishRunFailure(e);
                        }

                        // 总时长取请求返回的时刻。
                        const endedAtMs = Date.now();
                        const durationMs = endedAtMs - requestStartedAtMs;
                        // 非流式请求（无 onStream 或未收到内容事件）TTFT = 总时长（完成时刻口径）。
                        const firstTokenMs = (firstContentAtMs ?? endedAtMs) - requestStartedAtMs;

                        // step done 补发（无论协议）：把该步 LlmChatResult.usage 的输出侧并入
                        // run 级累计基线，补发一条 run 级累计 usage 事件。openai 流中无事件段由
                        // heuristic 撑显示，到达时终值校正跳正；anthropic/gemini 的 done 终值与
                        // 流中累计一致，覆盖无害。usage 缺失（三方网关不给）不并入不补发——
                        // 无真值，heuristic 全程撑住。不走 FINISHED 链（usage 属流式旁路，与
                        // 生命周期事件解耦）。
                        const stepCompletionTokens = result.usage?.completionTokens;
                        if (stepCompletionTokens != null) {
                            runUsageBase.completionTokens += stepCompletionTokens;
                            if (stream) {
                                bus.publish(EVENT_AGENT_STREAM_USAGE, {
                                    sessionId,
                                    runId,
                                    completionTokens: runUsageBase.completionTokens,
                                    source: "usage",
                                });
                            }
                        }

                        // 避免落库空正文 assistant（真实提示词 #seq 断层、UI 也不展示）。
                        const meaningful = result.blocks.some((block) => {
                            switch (block.type) {
                                case "tool_use":
                                case "redacted_thinking":
                                    return true;
                                case "text":
                                case "thinking":
                                    return block.text.trim() !== "";
                                default:
                                    return false;
                            }
                        });

                        // abort 时仍写入 partial assistant（用户能看到模型刚吐出的内容），然后退出
                        const aborted = stop.isStopped() || interrupted;
                        if (aborted) {
                            await handleAbort("post_model");
                        }

                        // 拟合观测（T-RN3 口径）：每个成功的 API 返回恰好一次——失败、中止、
                        // 空回复、无 usage 都不观测。写入是旁路（best-effort），await 但失败不抛、不影响运行。
                        if (!aborted && meaningful && result.usage != null) {
                            const inputTokens = TokenEstimatorSolver.normalizeInputTokens(protocol, result.usage);
                            if (inputTokens != null) {
                                await this.tokenEstimatorStateManager.observe(savedModel, requestContent, inputTokens);
                            }
                        }

                        let assistantStored: NovelMasterChatMessage | undefined;
                        if (result.blocks.length > 0 && meaningful) {
                            // 落库前先停掉节流定时器、等在途写落地，最终内容以 result.blocks 为准。
                            await streamRow.settle(false);
                            stopStreamingRowOnStop = null;
                            const assistantContent: MessageContent = result.blocks.map((block) => {
                                    if (block.type === "text") return new TextBlock(block.text, { protocol });
                                    if (block.type === "thinking") return new ThinkingBlock(block.text, { protocol, signature: block.signature });
                                    if (block.type === "redacted_thinking") return new RedactedThinkingBlock(block.data, { protocol });
                                    if (block.type === "tool_use") return new ToolUseBlock(block.id, block.name, block.input, { protocol, signature: block.signature, invalidArguments: block.invalidArguments });
                                    return block;
                                })
                            // 来源快照（modelName）由 MessageManager 在 append / begin / complete
                            // 落库时按会话自己解析；这里只带正文、用量与 extra。耗时随 usage 一并落库；result.usage 缺失时仅含两个
                            // 耗时字段，token 统计仍由 USAGE_NOT_NULL_SQL 把关（缺失行不计入）。
                            // 取消时的半截内容：complete 已插行、不带用量。
                            const assistantUsage = aborted ? undefined : { ...result.usage, firstTokenMs, durationMs };
                            const completeChanges: MessageStreamChanges = {
                                content: assistantContent,
                                ...(assistantUsage !== undefined ? { usage: assistantUsage } : {}),
                                ...(result.extra !== undefined ? { extra: result.extra } : {}),
                            };
                            if (streamRow.id != null) {
                                const completed = await this.messageManager.updateByParams(sessionId, streamRow.id, completeChanges);
                                if (!completed.ok) {
                                    return finishRunFailure(completed.error);
                                }
                                const begun = streamRow.message;
                                if (completed.value && begun != null) {
                                    // 流式行建行时没有用量：把本轮用量补到落库后的那条消息上，账本记的是这一份。
                                    assistantStored = NovelMasterChatMessage.builder().id(begun.id).sessionId(begun.sessionId).seq(begun.seq).role("assistant").modelName(begun.modelName).createdAtMs(begun.createdAtMs).usage(assistantUsage).build();
                                }
                            }
                            if (assistantStored == null) {
                                const assistantMessage = NovelMasterChatMessage.builder()
                                    .role("assistant")
                                    .content(assistantContent)
                                    .usage(assistantUsage)
                                    .extra(result.extra)
                                    .build();
                                const appended = await this.messageManager.append(sessionId, assistantMessage);
                                if (!appended.ok) {
                                    return finishRunFailure(appended.error);
                                }
                                assistantStored = appended.value;
                            }
                            const assistantMessageId = assistantStored.id;
                            // 用量账本与写消息分开：消息落库后再记，直接把落库后的那条消息交给账本（不按 id 回读）。协议 / 服务商配置 id / 模型名
                            // 取本轮运行解析出的快照（不走已删的 chat_message.provider，服务商后续改名/删除不回写历史行）。
                            const usageRecorded = await this.usageRecords.record(assistantStored, {
                                provider: provider.protocol,
                                providerId: savedModel.providerId,
                                modelName: savedModel.vendorModelId,
                            });
                            if (!usageRecorded.ok) {
                                return finishRunFailure(usageRecorded.error);
                            }
                            assistantAppendedInRun = true;
                            bus.publish(EVENT_AGENT_STEP_COMMITTED, {
                                sessionId,
                                projectId,
                                runId,
                                phase: "assistant",
                                // 落库行 id 已在手：宿主据此直接完成流式行 DB 接管，不再靠 tail
                                // reload 猜「哪条新增 assistant 是本 step 的」。
                                messageId: assistantMessageId,
                            });
                        } else {
                            await streamRow.settle(false);
                            stopStreamingRowOnStop = null;
                            if (!aborted && streamRow.id != null) {
                                const completed = await this.messageManager.updateByParams(sessionId, streamRow.id, { content: [new TextBlock("（本次生成无内容输出）", { protocol: protocol })], extra: result.extra });
                                if (!completed.ok) {
                                    log.error("empty_reply_placeholder_complete_failed", {
                                        stage: "empty_reply_placeholder_complete",
                                        sessionId,
                                        projectId,
                                        messageId: streamRow.id,
                                        error: completed.error,
                                    });
                                } else if (completed.value) {
                                    assistantAppendedInRun = true;
                                }
                            }
                        }

                        // abort 时已写入 partial assistant，不再执行 tool，直接退出
                        if (aborted) {
                            break;
                        }

                        // B-2（成功空回复解锁 composer）：model 请求成功但无 meaningful
                        // assistant 内容（blocks 为空或全空白文本）时，run 虽以 FINISHED
                        // 收尾，但会话尾部停在 user——双端 composer 的连续 user 守卫
                        // （lastMessageIsPlainUserText）恒真、输入框锁死。落一条 assistant
                        // 占位消息让尾部变 assistant，守卫自然解锁。豁免：本轮已有 assistant 落库
                        // （assistantAppendedInRun——多步 run 中途
                        //    空回合时尾部是 tool_results user，本就不锁，再落会双条）。
                        // 占位不带 usage——模型没有产出可统计的内容，避免脏统计行。
                        // 能走到这里且未置位，本 step 必无 tool_use，后继必然 finished。
                        if (!assistantAppendedInRun) {
                            try {
                                const appended = await this.messageManager.append(sessionId, NovelMasterChatMessage.builder()
                                    .role("assistant")
                                    .content([new TextBlock("（本次生成无内容输出）", { protocol: protocol })])
                                    .extra(result.extra)
                                    .build());
                                // nm-throw: keep — 占位落库失败不把成功 run 翻成 FAILED：喂同函数本地
                                // catch 记日志后照常收尾（接住后唯一效果就是下方 catch 的 log.error）。
                                if (!appended.ok) { throw appended.error; }
                                assistantAppendedInRun = true;
                            } catch (appendError) {
                                // 占位落库失败不把成功 run 翻成 FAILED：记日志后照常收尾。
                                log.error("empty_reply_placeholder_append_failed", {
                                    stage: "empty_reply_placeholder_append",
                                    sessionId,
                                    projectId,
                                    error: appendError,
                                });
                            }
                        }

                        last = result;
                        const toolUses = result.blocks.filter((b): b is ToolUseBlock => b.type === "tool_use");

                        if (toolUses.length === 0) {
                            stopReason = "completed";
                            break;
                        }

                        // 检测器只回报结果（不抛）：run 循环的收口语义靠这里直接交失败收尾。
                        const doomLoopResult = doomLoop.checkStep(result.blocks);
                        if (!doomLoopResult.ok) {
                            return finishRunFailure(doomLoopResult.error);
                        }

                        if (stop.isStopped()) {
                            await handleAbort("before_tool_run");
                            break;
                        }

                        const outcomes: Array<ParallelToolOutcome | null> = [];
                        const runnableCalls: ToolCall[] = [];

                        for (const tu of toolUses) {
                            if (tu.invalidArguments != null) {
                                outcomes.push({
                                    ok: false,
                                    error: new AppError("PROVIDER_INVALID_TOOL_ARGUMENTS", { detail: `${protocol}: invalid tool arguments JSON (${Text.truncate(tu.invalidArguments, 80)})` }),
                                });
                                continue;
                            }
                            // 模型只能调用本步给它的工具实体：数组里找不到的名字在派发前拦下，不进工具执行器。
                            const turnTool = turnTools.find((candidate) => candidate.name === tu.name);
                            if (turnTool == null) {
                                outcomes.push({ok: false, error: new AppError("TOOL_NOT_FOUND", {toolName: tu.name, detail: `Tool not in this run: ${tu.name}`})});
                                continue;
                            }
                            runnableCalls.push({ name: tu.name, input: tu.input });
                            outcomes.push(null);
                        }

                        // 回合取消连带掐断这一批在途工具：工具层只认句柄，「信号 → 句柄」的桥全链只此一处（与模型请求的 inFlight 同款）。
                        const settled = await stop.hold(this.toolRunner.runParallel(runnableCalls, turnTools)).result;
                        // 整批一起落定：单个调用被取消已收成取消 outcome；整批没起就被按下的极端情况按全部取消处理。
                        const parallelResults = settled.kind === "completed" ? settled.value : runnableCalls.map((call): ParallelToolOutcome => ({ ok: false, error: new AppError("TOOL_CANCELLED", { toolName: call.name }), kind: "cancelled", reason: "user-stop" }));
                        let parallelIdx = 0;
                        for (let i = 0; i < outcomes.length; i++) {
                            if (outcomes[i] == null) {
                                outcomes[i] = parallelResults[parallelIdx]!;
                                parallelIdx += 1;
                            }
                        }

                        const vfsMutated = ToolUseMutation.any(toolUses);
                        vfsMutatedInRun = vfsMutatedInRun || vfsMutated;
                        const toolResults: ToolResultBlock[] = toolUses.map((tu, i) => {
                            const outcome = outcomes[i]!;
                            return new ToolResultBlock(tu.id, tu.name, outcome.ok ? Result.ok(outcome.output) : Result.err(outcome.error));
                        });

                        if (stop.isStopped()) {
                            await handleAbort("after_tool_checkpoint");
                            break;
                        }
                        const appendedResults = await this.messageManager.append(sessionId, NovelMasterChatMessage.builder().role("user").content(toolResults).build());
                        if (!appendedResults.ok) {
                            return finishRunFailure(appendedResults.error);
                        }
                        bus.publish(EVENT_AGENT_STEP_COMMITTED, {
                            sessionId,
                            projectId,
                            runId,
                            phase: "tool_results",
                            vfsMutated,
                        });

                        if (step + 1 >= maxSteps) {
                            stopReason = "max_steps";
                            break;
                        }
                    }
                } catch (e: unknown) {
                    if (stop.isStopped() || (e instanceof Error && e.name === "AbortError")) {
                        // catch 命中 AbortError：走统一 abort 处理（保留 partial）。
                        // 已知失败交收尾的路径不进这里——finishRunFailure 入口自带同款取消
                        // 优先路由，两处取消入口互斥，不会双发 FINISHED。
                        await stopStreamingRowOnStop?.();
                        stopStreamingRowOnStop = null;
                        await handleAbort("catch_abort");
                    } else {
                        return finishRunFailure(e);
                    }
                }

                bus.publish(EVENT_AGENT_RUN_FINISHED, {
                    sessionId,
                    projectId,
                    runId,
                    stop: stopReason,
                    vfsMutated: vfsMutatedInRun,
                });

                return Result.ok({ stop: stopReason, last });
            })();
            if (!runResult.ok) {
                return new Failed(runResult.error);
            }
            if (runResult.value.stop === "cancelled") {
                return new Cancelled("user-stop");
            }
            return new Completed(runResult.value);
        } catch (error) {
            // 走到这里的核心还没发过终态：未知异常包成 INFRA_UNEXPECTED_ERROR，补发恰好一条
            // FAILED(runId:'') 后沿 Failed 交回。
            const failure = AppErrorOps.fromUnknown(error);
            this.eventBus.publish(EVENT_AGENT_RUN_FAILED, new TurnRunFailedEvent(session, failure));
            return new Failed(failure);
        }
    }

}
