/**
 * 一轮聊天运行的完整链路：用户消息落库 → 前奏（解析智能体与模型、三道停止检查点）→ 运行器 → 失败收口，
 * 外加子代理运行的派生（task 工具经接线回调进来）。
 *
 * 服务层的 AgentTurnService 只把三端的发送选项原样交给本管理器。受理门禁、起跑/收尾的
 * 运行状态与写通也住这里的单张登记表：每个会话一个条目，条目里带在途请求句柄与运行状态
 * 快照（子运行只登记在途请求、状态为空，不写持久层）。状态落盘走会话仓储的 `run_state` 列。
 *
 * 实例状态只有一张在途运行表（会话 id → 条目）：读写它的方法都从非事务实例进入，不进事务范围名单。
 *
 * @module internal/domain/manager/agent/agent-turn
 */

import {AgentDefinitionValidator} from "@/internal/domain/component/agent/agent-definition-validator.js";
import type {AgentDefinition} from "@/api/model/agent/agent-definition.js";
import {BUILTIN_TOOL_NAMES} from "@/internal/domain/model/tool/tool.js";
import type {RunChildAgentOptions, TaskRunWiring} from "@/internal/domain/model/tool/tool-context.js";
import {AppError, AppErrorOps} from "@/api/common/errors/app-error.js";
import {Cancelled, Completed, Failed, type Outcome} from "@/api/common/errors/outcome.js";
import type {InFlightRequest} from "@/api/common/cancel/in-flight-request.js";
import type {CoreMessageKey} from "@/api/common/i18n/keys.js";
import {Result} from "@/api/common/errors/result.js";
import {TextBlocks} from "@/api/model/message/text-blocks.js";
import {NovelMasterChatMessage} from "@/api/model/message/message.js";
import {
    EVENT_AGENT_RUN_FAILED,
    EVENT_AGENT_RUN_FINISHED,
    EVENT_AGENT_RUN_STARTED,
    EVENT_AGENT_STEP_COMMITTED,
    EVENT_AGENT_STREAM_TEXT_DELTA,
    EVENT_AGENT_STREAM_THINKING_DELTA,
    EVENT_AGENT_STREAM_USAGE,
    PreludeRunFinishedEvent,
    TurnRunFailedEvent,
} from "@/api/model/events/event-types.js";
import type {
    AgentRunStartedPayload,
    AgentStepCommittedPayload,
    AgentStreamTextDeltaPayload,
    AgentStreamThinkingDeltaPayload,
    AgentStreamUsagePayload,
} from "@/api/model/events/event-types.js";
import type {AgentRunResult} from "@/api/model/agent/agent-run-result.js";
import {AnnotateDraft} from "@/api/model/chat/annotate-draft.schema.js";
import {ChatAgentSession} from "@/internal/domain/manager/agent/chat-agent-session.manager.js";
import {DEFAULT_AGENT_MAX_STEPS} from "@/internal/domain/model/agent/agent-run-max-steps.js";
import type {UserInput} from "@/api/model/agent/user-input.js";
import type {RefAttachment} from "@/api/model/message/message-attachment.schema.js";
import {LogFactory} from "@/api/common/log/log-factory.js";
import type {EventSubscription} from "@/api/model/events/event-subscription.js";
import {BaseManager} from "@/internal/domain/manager/common/base.manager.js";
import {IncrementalTokenCounter} from "@/api/common/tokenizer/incremental-token-counter.js";
import {TokenFeatureBuckets} from "@/api/common/token-estimate/token-feature-buckets.js";
import type {IncrementalTokenCounter as IncrementalTokenCounterContract} from "@/api/model/tokenizer/incremental-token-counter.js";
import {StreamTokenAnchor} from "@/api/model/chat/stream-token-anchor.js";
import type {SessionRunState} from "@/api/model/session-run-state/session-run-state.js";
import {RunStateWritethroughCoalescer, type RunStateWritethroughCoalescer as RunStateWritethroughCoalescerContract} from "@/internal/domain/component/session-run-state/run-state-writethrough.coalescer.js";

const log = LogFactory.create("agent.turn");

/** 子代理模型解析结果（`task` 工具解析子 agent 模型的返回形状）。 */
type ChildModelIds = {
    readonly savedModelId: string;
    readonly workspaceModelId: string;
};


/** 子运行派生的入参（task 接线闭包递进来）。 */
interface RunChildAgentArgs {
    /** 根父会话 id（工作区归属；嵌套时透传，不指向中间子会话）。 */
    readonly parentSessionId: string;
    readonly def: AgentDefinition;
    /** task 点名的智能体的文件 id：子会话行按它绑定（定义清单那一行上取，不是展示名）。 */
    readonly agentId: string;
    readonly childSessionId: string;
    readonly opts: RunChildAgentOptions;
}

/** 在途运行登记表条目：请求句柄 + 运行状态快照（子运行 state 为 null）。 */
type ActiveRunEntry = {
    readonly request: InFlightRequest<AgentRunResult>;
    state: SessionRunState | null;
};

/** 主 run 的状态跟踪工作区（仅存活在一次 run 内：写通合并器 + 两条尾窗 token 估算器 + usage 基线）。 */
type ActiveRunMetricsTracker = {
    readonly coalescer: RunStateWritethroughCoalescerContract;
    readonly textCounter: IncrementalTokenCounterContract;
    readonly thinkingCounter: IncrementalTokenCounterContract;
    baseTokens: number;
};

/** 把当前 run 的正文/思考增量并入条目状态并返回是否生效（非 running / runId 不符 / 空文本都拒绝）。 */
function ingestRunDelta(entry: ActiveRunEntry, tracker: ActiveRunMetricsTracker, runId: string, text: string, kind: "text" | "thinking"): boolean {
    const state = entry.state;
    if (state == null || state.status !== "running" || state.runId !== runId || text.length === 0) {
        return false;
    }
    if (kind === "text") {
        tracker.textCounter.push(text);
    } else {
        tracker.thinkingCounter.push(text);
    }
    const increment = tracker.textCounter.tokens + tracker.thinkingCounter.tokens;
    entry.state = {
        ...state,
        textChars: kind === "text" ? state.textChars + text.length : state.textChars,
        thinkingChars: kind === "thinking" ? state.thinkingChars + text.length : state.thinkingChars,
        completionTokens: StreamTokenAnchor.composeTokens(tracker.baseTokens, increment),
        updatedAtMs: Date.now(),
    };
    return true;
}

/** 0-based 字符偏移 → 1-based 行号；用于批注行号补算。 */
function offsetToSourceLine(sourceText: string, offset: number): number {
    let line = 1;
    for (let i = 0; i < offset; i++) {
        const ch = sourceText[i]!;
        if (ch === "\r") {
            if (sourceText[i + 1] === "\n") {
                i++;
            }
            line++;
        } else if (ch === "\n") {
            line++;
        }
    }
    return line;
}

/**
 * 子代理模型 pin 解析（域校验）：子 pin → 父级 savedModelId → 失败 Result。
 *
 * 不走 workspace fallback；主 / 子两个装配点共用同一条校验，error key 由调用点给。
 * 闭包调用点按边界转 `throw`（`task` 工具的 run 是抛错边界）。
 */
// nm-style: keep-public — 子代理模型 pin 的域校验规则，有自己的名字和含义（nm-tmp-rule 3.2）；返回 Result，调用点在接线的闭包里。
// nm-style: keep-bare: §8.2 C 组负责人裁决的模块级导出形态（纯 helper / impl 工厂），core api 层先例同款（create-kkv-service.ts 的 export function createKkvService）。
function resolveChildModel(def: AgentDefinition, fallbackModelId: string, workspaceModelId: string, missingKey: CoreMessageKey): Result<ChildModelIds, AppError<"AGENT_MODEL_NOT_SET">> {
    const savedModelId = def.model ?? fallbackModelId;
    if (savedModelId == null || savedModelId === "") {
        // missingKey（subagent/grandchild_model_missing）走 descriptor 通道接管 messageKey，码表文案模板保持既有。
        return Result.err(new AppError("AGENT_MODEL_NOT_SET", {descriptor: {key: missingKey}}));
    }
    return Result.ok({savedModelId, workspaceModelId});
}


export class AgentTurnManager extends BaseManager {
    protected readonly row = "agentTurnManager";

    // —— 依赖取值属性：条目与行在用的时候才经容器取 ——
    private get sessionRepository() { return this.container.get("sessionRepository"); }
    private get messageManager() { return this.container.get("messageManager"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get tokenEstimatorStateManager() { return this.container.get("tokenEstimatorStateManager"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get messageCheckpointManager(): { capture(sessionId: string, projectId: string, messageId: string): Promise<Result<void, AppError>> } { return this.container.get("messageCheckpointManager"); }
    private get eventBus() { return this.container.get("eventBus"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get vfsManager() { return this.container.get("vfsManager"); }
    private get persistentPreferences() { return this.container.get("persistentPreferences"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get agentManager() { return this.container.get("agentManager"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get agentResolveManager() { return this.container.get("agentResolveManager"); }
    private get agentRunner() { return this.container.get("agentRunner"); }
    /** 在途运行登记表条目：句柄 + 运行状态快照（子运行状态为空，不写持久层）。 */
    private readonly activeRuns = new Map<string, ActiveRunEntry>();

    /** 受理门禁只看登记表：该会话有在途条目就拒绝。 */
    // nm-style: keep-public — 负责人拍板的口径契约：登记表唯一真相的受理门禁 canAcceptRun(id) === !activeRuns.has(id)；手机端按同一判据（queryRun(id) == null）受理，方法保留供语义断言与后续调用方。
    canAcceptRun(sessionId: string): boolean {
        return !this.activeRuns.has(sessionId);
    }

    /** 查询该会话登记着的在途运行，没有就交回 null：「在不在途」由调用方自己判，要等结果的从这里拿 `result`。 */
    queryRun(sessionId: string): InFlightRequest<AgentRunResult> | null {
        return this.activeRuns.get(sessionId)?.request ?? null;
    }

    /** 中断该会话的在途运行：按下它的停止按钮，运行在下一个检查点自己停下；未登记时什么都不做。 */
    cancelRun(sessionId: string): void {
        this.activeRuns.get(sessionId)?.request.abort();
    }

    // nm-style: keep-public — task 接线闭包握住的子运行在途请求：承载登记 / 反注册生命周期（try / finally）与一百多行前奏，内联会把闭包撑成两百行。
    runChildAgent(args: RunChildAgentArgs): InFlightRequest<AgentRunResult> {
        const {parentSessionId, def, agentId, childSessionId, opts} = args;
        const controller = new AbortController();
        // 占位排在任何慢操作之前：同一子会话同一时刻只允许一条在途运行；派发期间的按停（父运行级联、子会话屏幕的停止）不会丢。
        const busy = this.activeRuns.has(childSessionId);
        let entry: ActiveRunEntry;
        const request: InFlightRequest<AgentRunResult> = {
            result: Promise.resolve().then(async () => {
                const foundChild = await this.sessionRepository.queryById(childSessionId, { deleted: false });
                const foundChildSession = foundChild.ensure((row) => row != null, new AppError("CHAT_NOT_FOUND", { detail: `session not found: childSessionId`, kind: "session", id: childSessionId }));
                if (!foundChildSession.ok) {
                    return new Failed(foundChildSession.error);
                }
                const childSession = foundChildSession.value;


                /**
                 * 子 run 的前奏检查点（主 run 的同款，判据是子运行的停止信号有没有被按下）。
                 *
                 * 与主 run 的差别只有一处：**没有**「用户消息已落库 / 未落库」之分——子 run
                 * 唯一的落库动作是 `session.append(prompt)`，它排在两道检查点**之后**，所以
                 * 两道命中时子会话里连 task prompt 都还没写，语义比主 run ①②更接近主 run ⓪
                 * （「这次派发根本没发生」）。这也正是它们必须**早于** append 的原因。
                 */

                // 登记在交出请求前就已落下（见上）；前奏里任何一个 await 抛错，finally 都会把这条登记摘掉，不留孤儿登记。
                try {

                    // 子检查点①：register 之后、下一条慢读取 `sessions.updateByParams` 之前。
                    //
                    // 为什么要先发事件再返回：子会话页的 in-flight 计数、
                    // 停止按钮状态、只读态都靠事件收口，不发 = 子会话页永久卡在「运行中」。
                    const childPreUpdateCancelled = controller.signal.aborted;
                    if (childPreUpdateCancelled) {
                        this.eventBus.publish(EVENT_AGENT_RUN_FINISHED, new PreludeRunFinishedEvent(childSession));
                        return new Cancelled("user-stop");
                    }

                    // ChatAgentSession 的消息落子 session（独立历史）；工作区归属指向父 session
                    // （子 agent 在父 session 工作区工作，规则评估按父工作区）；KKV 归属走默认值
                    // =自身（file_cache 存子 session 自己的 KKV，仅缓存隔离）。
                    const chatSession = new ChatAgentSession(childSessionId, parentSessionId);

                    // 消息落库按子会话行解析模型，行上没有智能体会报未配置；建子会话时只落了会话行。
                    // 绑的是 task 点名的智能体（文件 id）和 resolveChildModelId 算出的模型；续用时同一子会话以这次为准。
                    const bound = await this.sessionRepository.updateById(childSessionId, { agentId, modelId: opts.savedModelId, updatedAtMs: Date.now() }, { deleted: false });
                    if (!bound.ok) return new Failed(bound.error);
                    if (!bound.value) return new Failed(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${childSessionId}`, kind: "session", id: childSessionId }));

                    // 子检查点②：`sessions.updateByParams` 之后、`session.append(prompt)` 之前。
                    // 与①同款：命中即发 FINISHED('') 再返回合成 cancelled；此时子会话里连 task prompt 都还没写。
                    const childPreAppendCancelled = controller.signal.aborted;
                    if (childPreAppendCancelled) {
                        this.eventBus.publish(EVENT_AGENT_RUN_FINISHED, new PreludeRunFinishedEvent(childSession));
                        return new Cancelled("user-stop");
                    }

                    // task 工具的 prompt 作为子 session 的第一条 user 消息落库，
                    // 使子 agent 对话历史完整：LLM 能看到任务描述，UI 浏览页也能展示。
                    // 续用（spec G4）时同一条 append 追加到已有子会话末尾，历史不断链。
                    //
                    // 守卫是「prompt 非空白 **或** 附件非空」：schema 的 `z.string().min(1)` 放行
                    // 纯空白串（" "），若只按 prompt 判空，这条 user 消息连同已物化的 fileAttachment
                    // 会一起不落库——task 却照常「正常」返回，附件静默蒸发、模型毫不知情。
                    if ((opts.prompt != null && opts.prompt.trim().length > 0) || (opts.attachments != null && opts.attachments.length > 0)) {
                        const childMessage = NovelMasterChatMessage.builder()
                            .role("user")
                            .content(TextBlocks.fromText(opts.prompt ?? ""))
                            // fileAttachment 预算内物化的附件（spec G5）：与主会话附件同链路——
                            // `content:null` 落库、view-time hydrate、alreadyReferenced 去重都复用既有
                            // prepare 链，子代理开箱即得全文，省掉自己 read 一遍。
                            .attachments(opts.attachments)
                            .build();
                        const appended = await chatSession.append(childMessage);
                        // prompt / 附件落库失败必须中断子 run：静默返回会让附件蒸发、模型毫不知情。
                        // 沿 Failed 分支交回 task 工具，经 ToolRunner.call 的 normalizeToolFailure 同一
                        // 出口收编（与改前异常通道同口），finally 反注册照跑。
                        if (!appended.ok) return new Failed(appended.error);
                    }
                    // runner 取内部行 agentRunner（构造参数整改：构造函数清空，登记表托管）；每 run
                    // 数据（session / 任务接线）与对话轨/事件轨差异布尔都收进 run 的参数
                    //（子 agent run 同样走压缩编排 → true：子会话也会超上下文）。子 run 名单摘了 task，
                    // 不需要 task 接线，提示词与工具实体由 build 按会话自己装配。
                    const runner = this.agentRunner;

                    // 子会话流式开关（每 run 快照，与 thinkingContext 口径一致）：run 进行中
                    // 切开关不影响当次子 run；递归各层闭包捕获同一 runtime，读的是同一偏好。
                    // 偏好读失败（如手工写入脏值）时只兜 PREFERENCES_INVALID_VALUE——回退默认流式并记
                    // 标签日志，不炸 run；其余异常重抛，避免静默吞掉装配类 bug。
                    let childStream = true;
                    if (this.persistentPreferences != null) {
                        const pref = await this.persistentPreferences.getSubagentStreamEnabled();
                        if (!pref.ok) {
                            if (!AppErrorOps.is(pref.error, "PREFERENCES_INVALID_VALUE")) return new Failed(pref.error);
                            log.error("subagentStream pref read failed", {error: pref.error});
                        } else {
                            childStream = pref.value;
                        }
                    }

                    const maxSteps = opts.maxSteps ?? def.runtime?.maxSteps ?? DEFAULT_AGENT_MAX_STEPS;
                    const childRunInput = {
                        definition: def,
                        sessionId: childSessionId,
                        projectId: childSession.projectId,
                        savedModelId: opts.savedModelId,
                        workspaceModelId: opts.workspaceModelId,
                        session: chatSession,
                        includeCompactionOrchestrator: true,
                        maxSteps,
                        // run 期：persistMessages=true 落库供 UI 浏览；publishRunLifecycle=true 发事件供子会话浏览页实时刷新（主会话按 sessionId 过滤不会串）；流式与否由 chat.subagentStream 偏好决定，默认流式；非流式时子会话浏览页无实时增量，靠 STEP_COMMITTED 整步刷新。
                        persistMessages: true,
                        publishRunLifecycle: true,
                        stream: childStream,
                    };
                    const runRequest = runner.run(childRunInput);
                    controller.signal.addEventListener("abort", runRequest.abort, { once: true });
                    if (controller.signal.aborted) runRequest.abort();
                    const runResult = await runRequest.result;
                    // 子 run 已知失败沿 Failed 分支交回 task 工具：经 ToolRunner.call 的
                    // normalizeToolFailure 同一出口收编（TOOL_* 直通判定相同）——与改前
                    // 「reject 穿 task 工具被 call 的 catch 收编」最终 outcome 逐字相同
                    // （error-channel-debt D-3）；finally 反注册两形态都照跑，孙代理递归同理逐层透传。
                    if (!runResult.ok) return new Failed(runResult.error);
                    // 被停（父运行级联 / 子会话屏幕的停止）：运行器以 stopReason=cancelled 的值交回，这里落中断分支。
                    if (runResult.value.stop === "cancelled") return new Cancelled("user-stop");
                    return new Completed(runResult.value);
                } finally {
                    // 没抢到位置的一方没登记过，不能删掉正在跑的那一轮。
                    if (!busy) {
                        this.activeRuns.delete(childSessionId);
                    }
                }
            }),
            abort: () => controller.abort(),
        };
        entry = {request, state: null};
        if (!busy) {
            this.activeRuns.set(childSessionId, entry);
        }
        return request;
    }

    /** 发起一轮运行，交回在途请求：结果在检查点或运行器停下时落定——跑完是 Completed、按停是 Cancelled("user-stop")、已知失败是 Failed；`abort()` 按下这一轮的停止信号。 */
    submitRun(sessionId: string, input: UserInput): InFlightRequest<AgentRunResult> {
        const controller = new AbortController();
        const startedAtMs = Date.now();
        const startedState: SessionRunState = {status: "starting", runId: "", startedAtMs, textChars: 0, thinkingChars: 0, completionTokens: 0, tokenSource: "heuristic", updatedAtMs: startedAtMs};
        let entry: ActiveRunEntry;
        const request: InFlightRequest<AgentRunResult> = {
            result: Promise.resolve().then(async () => {
                try {
                    return await this.runTurn(sessionId, input, controller.signal, entry);
                } finally {
                    const current = entry.state;
                    if (current != null) {
                        const settled: SessionRunState = {...current, status: "settled", updatedAtMs: Date.now()};
                        entry.state = settled;
                        this.persistRunState(sessionId, settled);
                    }
                    this.activeRuns.delete(sessionId);
                }
            }),
            abort: () => controller.abort(),
        };
        entry = {request, state: startedState};
        // 登记排在任何慢操作之前：发送期间的停止与 reload 水合门禁都看这张表。
        this.activeRuns.set(sessionId, entry);
        this.persistRunState(sessionId, startedState);
        return request;
    }

    /** 一次性覆盖写会话行 run_state（fire-and-forget，失败吞错留日志）。 */
    private persistRunState(sessionId: string, state: SessionRunState): void {
        void this.persistRunStateAndWait(sessionId, state).catch(error => log.error("run state write failed", {sessionId, error}));
    }

    private async persistRunStateAndWait(sessionId: string, state: SessionRunState): Promise<void> {
        const saved = await this.sessionRepository.updateById(sessionId, {runState: state}, {deleted: false});
        if (!saved.ok) {
            log.error("run state write failed", {sessionId, error: saved.error});
        }
    }

    // nm-style: keep-public — 回合运行正文三百余行（含前奏检查点、任务接线、事件订阅与统一失败收尾），独立成方法才可读；内联会把提交闭包撑爆。
    private async runTurn(sessionId: string, input: UserInput, signal: AbortSignal, entry: ActiveRunEntry): Promise<Outcome<AgentRunResult>> {
        const found = await this.sessionRepository.queryById(sessionId, { deleted: false });
        const foundSession = found.ensure((row) => row != null, new AppError("CHAT_NOT_FOUND", { detail: `session not found: sessionId`, kind: "session", id: sessionId }));
        if (!foundSession.ok) {
            return new Failed(foundSession.error);
        }
        const session = foundSession.value;
        /**
         * 本次 run 期间核心是否已发过带真实 runId 的终态事件（运行结束 / 运行失败）。
         * 这是失败收尾里「要不要补发一条运行失败」的唯一判据：没发过才补，发过的再补就是同一次失败两条。
         * 订阅只在本 run 调用运行器的窗口内存在，并按会话 id 过滤（task 工具派生的子 run 在同一个总线上，它们的终态带的是子会话 id）。
         */
        let runnerEmittedTerminal = false;
        // nm-style: keep-closure — 注册给事件总线的终态观测回调（bus 同步分发时序 + 订阅窗口由 finally 收口）：变异捕获 runnerEmittedTerminal 是 catch「是否补发 FAILED」的唯一哨兵 flag，listener 引用需保持用于退订。
        /**
         * 终态观测回调：命中本 session 的终态事件就把 `runnerEmittedTerminal` 置真。
         *
         * 按 sessionId 过滤是必要的——同一个 bus 上还跑着 task 工具派生的子 run，
         * 它们的终态带 childSessionId，不能算作本 run 已经有终态。
         */
        const markRunnerTerminal = (payload: unknown): void => {
            if ((payload as { sessionId?: string } | null)?.sessionId === session.id) {
                runnerEmittedTerminal = true;
            }
        };
        const trimmed = input.text.trim();
        const composerAttachments = input.attachments.filter((a): a is RefAttachment => a.kind !== "annotate");
        const annotateDrafts = input.attachments.filter((a): a is AnnotateDraft => a.kind === "annotate");

        /**
         * 已知失败的统一收尾（自收口 catch 提取；主 catch 与 try 内 return 共用，
         * 同步函数无 await）。原文语义逐字保留：
         *
         * core 全程没发过带真实 runId 的终态（前奏抛错，或运行器自己在发出「运行开始」之前的前置读写里抛错）时补发一条
         * 运行失败，让两端走既有的收尾链路（输入框解锁、错误提示、占用计数收敛）。
         * 运行器自己已经发过失败的，这里绝不补发。

         * 终态事件恰好一条：补发 FAILED('') 只在 core 全程没发过真实终态时发生。
         */
        const finishTurnFailure = (error: unknown): Outcome<AgentRunResult> => {
            if (!runnerEmittedTerminal) {
                this.eventBus.publish(EVENT_AGENT_RUN_FAILED, new TurnRunFailedEvent(session, error));
            }
            // 已知失败沿 Result 交回（四期门⑦）；未知异常保持 throw（转码矩阵「未知 throw」行）。
            if (error instanceof AppError) {
                return new Failed(error);
            }
            // nm-throw: keep — 主收尾出口的未知异常按转码矩阵保持 reject（Result 的 E 只装业务失败，不谎报），由 IPC 入口壳收口。
            throw error;
        };

        // 前奏停止检查点：前奏各阶段之间检查这次运行的请求有没有被按停，命中即跳过剩余
        // 前奏、返回合成 cancelled 结果。合成结果与 runner loop_start 取消路径同款；runner
        // 从未起步，故不发 RUN_STARTED，但**发一条 FINISHED(runId:'') 收口**
        // （不补这条的话，desktop 前奏取消会让 refcount 永久泄漏、
        // 转录冻结永久挂起）。
        //
        // 检查点分布：
        //   ⓪ 解析智能体定义之前 —— 这次发送**根本没发生**（用户消息未落库），见下；
        //   ① append+capture 之后 —— 消息已落库，停止不改变「本次发送已发生」；
        //   ② 运行器起步之前。

        // 收口 try：从 backfill 到 `runner.run` 全程包起来。
        //
        // 为什么必须包：这段前半（前奏）若没有任何 try，就是真实抛错出口。
        // 抛错时双端只看到 reject——desktop main 的 refcount 无人收敛（后续全部
        // AGENT_BUSY）、renderer 的 uiRunning 永久 true（停止按钮卡死、composer
        // 锁住）。补一条 FAILED(runId:'') 后，双端走与真实 FAILED 完全相同的收口
        // 链路，再原样 rethrow 保留错误对象。
        //
        // 为什么是「一个 try」而不是「前奏 try + 主 try」两段：两段各自的 catch 会
        // 重复同一段补发逻辑，漏一处就双发。合到一个 catch 后，补发只有一个出口。
        try {
            // 检查点⓪：backfill 之前的旧检查点位置（消息未落库前的第一道停止观察点）。
            // 命中它意味着「这次发送根本没发生」——用户消息尚未 append、没有
            // checkpoint、没有任何落库痕迹。这与 ①② 的语义差一档：①② 停在一段已经
            // 追加了用户消息的链上，停止不改变「本次发送已发生」的事实（undo_send 可
            // 回收）；⓪ 命中时连消息都没有，所以面板上什么都不该出现。
            //
            // 联动（重要，勿改）：⓪ 命中同样要发 FINISHED(runId:'')
            // 收口——双端（desktop refcount / composer 解锁、mobile 单元 settle）拿到的
            // 是同一个「run 已结束」事实。settle 之后 desktop 走 reloadMessages，**它会
            // 拿回旧的消息列表，这是正确行为而不是 bug**：⓪ 的定义就是「没发送过」，
            // 库里本来就没有本轮消息，reload 自然看不到新的。①② 之所以需要
            // 「runId==='' 强制 reload」是因为它们的用户消息已落库而面板未必已拿到；
            // ⓪ 不需要那条规则，也绝不能借它凭空显示一条消息。
            const entryCancelled = signal.aborted;
            if (entryCancelled) {
                this.eventBus.publish(EVENT_AGENT_RUN_FINISHED, new PreludeRunFinishedEvent(session));
                return new Cancelled("user-stop");
            }

            const agentId = session.agentId;
            // nm-style: keep-branch — 运行入口的前置检查：其后是整个回合正文，倒挂（把正文包进 if）没有意义，主体保持平铺。
            if (agentId == null) {
                // nm-throw: keep — Result→throw 边界 adapter，与同段的 AGENT_MESSAGE_EMPTY 同一收口（catch 统一发 FAILED）。
                throw new AppError("CHAT_NOT_FOUND", { detail: `session not found or unconfigured: ${session.id}`, kind: "session", id: session.id });
            }
            const definitionFound = await this.agentManager.queryMergedById(session.projectId, agentId);
            // nm-throw: keep — 喂本函数 catch 的统一收口漏斗（FAILED('') 补发依赖）。
            // nm-style: keep-branch — 失败分支没有自己的逻辑，只把错交还给统一收口漏斗（3.6 的提前返回形态，这里因漏斗用 throw）。
            if (!definitionFound.ok) throw definitionFound.error;
            const definition = definitionFound.value;

            const hasInput = trimmed !== "" || composerAttachments.length > 0 || annotateDrafts.length > 0;

            if (!hasInput) {
                // 空输入只在前一条也是 user 时续跑，否则没有可续的内容。
                // 只判末条角色：tail(1) 降序单行读（含 hidden，与全量末条同义）。不用全量
                // 全表读——含 hidden 整表解压，压缩会话上秒级。
                const tailRead = await this.messageManager.queryByParams({ sessionId: session.id, limit: 1, descending: true });
                // p26 门⑦边界登记（总纲 §五例外 7a）：throw 喂本函数 catch 的统一收口漏斗
                // （前奏期唯一终态事件出口）——直接改 return Result.err 会跳过 catch 的
                // FAILED('') 补发，双端 composer 解锁链断；走漏斗才保终态事件语义。
                // nm-throw: keep — 同上漏斗（p26 门⑦边界登记）。
                if (!tailRead.ok) throw tailRead.error;
                if (tailRead.value[0]?.role !== "user") {
                    // nm-throw: keep — 同上漏斗。
                    throw new AppError("AGENT_MESSAGE_EMPTY");
                }
            }

            // 主会话流式开关（每 run 快照）：读失败时退回默认流式并记日志，其余异常交回。
            const streamPref = await this.persistentPreferences.getLlmStreamEnabled();
            if (!streamPref.ok) {
                // nm-throw: keep — Result→throw 边界 adapter，与同函数其余前奏失败同一收口（catch 统一发 FAILED）。
                if (!AppErrorOps.is(streamPref.error, "PREFERENCES_INVALID_VALUE")) throw streamPref.error;
                log.error("llmStream pref read failed", {error: streamPref.error});
            }
            const stream = streamPref.ok ? streamPref.value : true;
            const modelResolved = await this.agentResolveManager.resolveApplicationModelIdForRun(session);
            // nm-throw: keep — 同上漏斗。
            // nm-style: keep-branch — 同上：只把错交还给收口漏斗。
            if (!modelResolved.ok) throw modelResolved.error;
            const {savedModelId, workspaceModelId} = modelResolved.value;

            let checkpointAnchorMessageId: string | undefined;

            // annotate：concat 追加（禁止 mergeAttachmentsByPath / path 去重，以免同 path 丢条）
            // 上游划词创建草稿时只传了 renderStart/renderEnd，没填 startLine/endLine，
            // 这里在落库前用 VFS 读源文本 + originalText 反查，补上精确行号
            // 给模型读附件时多一个「第 N 行」的位置提示；匹配不到或读盘失败就静默跳过。
            const annotateVfs = this.vfsManager;
            const annotatePending = annotateDrafts.map(async (draft) => {
                if (draft.startLine != null && draft.endLine != null) {
                    return draft;
                }
                let sourceText: string | undefined;
                const source = await annotateVfs.read(draft.path);
                if (source.ok) {
                    sourceText = source.value.content;
                }
                // 文件不存在 / 权限 / 伪 path 等：拿不到源文本就跳过行号补算
                if (typeof sourceText !== "string" || sourceText.length === 0) {
                    return draft;
                }
                const needle = draft.originalText.replace(/\u00a0/g, " ");
                if (needle.length === 0) {
                    return draft;
                }
                let at = sourceText.indexOf(needle);
                let matchLen = needle.length;
                let haystack = sourceText;
                if (at < 0) {
                    const normSource = sourceText.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
                    const normNeedle = needle.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
                    at = normSource.indexOf(normNeedle);
                    if (at < 0) {
                        return draft;
                    }
                    matchLen = normNeedle.length;
                    haystack = normSource;
                }
                const startLine = offsetToSourceLine(haystack, at);
                const endLine = offsetToSourceLine(haystack, at + matchLen - 1);
                return new AnnotateDraft({...draft, startLine, endLine});
            });
            const annotateAttachments = await Promise.all(annotatePending);

            // 新 append：附件与批注直 concat（禁 path 去重，同 path 的批注不丢条）
            const mergedAttachments = [...composerAttachments, ...annotateAttachments];


            // 每条新 user 消息都写 baseline checkpoint，确保后续步骤失败时 undo_send 仍有可回滚点；若仅在 user_ops
            // 附件非空时才 capture，普通纯文本 chat 路径无 baseline，undo_send 时 targetTree 空 → 删光工作区。
            if (hasInput) {
                const userMessage = NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText(trimmed)).attachments(mergedAttachments).build();
                const appended = await this.messageManager.append(session.id, userMessage);
                if (!appended.ok) {
                    return finishTurnFailure(appended.error);
                }
                checkpointAnchorMessageId = appended.value.id;

                // 快照只挂在消息行的截断点上：拍失败就把刚追加的消息删掉，不留一条没有回滚点的 user 消息。
                // 删失败只告警、仍上报原始失败。
                const captured = await this.messageCheckpointManager.capture(session.id, session.projectId, checkpointAnchorMessageId).catch((error: unknown) => Result.err(new AppError("INFRA_UNEXPECTED_ERROR", {}, { cause: error })));
                if (!captured.ok) {
                    const removed = await this.messageManager.delete(checkpointAnchorMessageId).catch((error: unknown) => Result.err(error));
                    if (!removed.ok) {
                        log.warn("baseline checkpoint 失败后删除刚追加的 user 消息也失败（会话里留下一条无回滚点的消息）", { sessionId: session.id, messageId: checkpointAnchorMessageId, error: removed.error });
                    }
                    return finishTurnFailure(captured.error);
                }
            }

            // 检查点①：append+capture 已完成（用户消息已落库）——此后的停止不再需要
            // 跑完剩余前奏（校验 / task 接线）才兑现。
            const afterAppendCancelled = signal.aborted;
            if (afterAppendCancelled) {
                // 同检查点②：先发 FINISHED('') 再返回合成 cancelled。
                // 此处用户消息已落库，但本次 run 没跑过任何 step，delta 一条都没有——
                // desktop 侧靠「runId==='' 强制全量 reload」把这条消息捞回面板。
                this.eventBus.publish(EVENT_AGENT_RUN_FINISHED, new PreludeRunFinishedEvent(session));
                return new Cancelled("user-stop");
            }

            // agent 定义保存校验的 policy 名单 = 内置名单（静态常量，与注册序一致）。
            const validation = await AgentDefinitionValidator.validate(definition, new Set(BUILTIN_TOOL_NAMES));
            if (!validation.ok) {
                // 前奏期校验已知失败（四期门⑦沿 Result 到达）：终态记账与下方 catch 同款。
                this.eventBus.publish(EVENT_AGENT_RUN_FAILED, new TurnRunFailedEvent(session, validation.error));
                return new Failed(validation.error);
            }

            const chatSession = new ChatAgentSession(session.id);
            // 根作用域在本函数入口建好并**已登记**（前奏期间的停止不能被丢掉）。task 接线把父子级联与子运行闭包
            // 带给运行器，经组装点递到 task 工具；按会话 id 停止也能随之级联到子运行。
            const taskWiring: TaskRunWiring = {
                // nm-style: keep-public — task 工具闭包契约成员，按字段名消费不能内联。
                isSessionRunActive: (id: string): boolean => this.activeRuns.has(id),
                // nm-style: keep-public — task 工具闭包契约成员，按字段名消费不能内联。
                resolveChildModelId: (def: AgentDefinition): Result<ChildModelIds, AppError> => resolveChildModel(def, savedModelId, workspaceModelId, "error.agent.subagent_model_missing"),
                // nm-style: keep-public — task 工具闭包契约成员，按字段名消费不能内联。
                runChildAgent: (def: AgentDefinition, agentId: string, childSessionId: string, opts: RunChildAgentOptions): InFlightRequest<AgentRunResult> => this.runChildAgent({parentSessionId: session.id, def, agentId, childSessionId, opts}),
                depth: 0,
            };
            // runner 取内部行 agentRunner（构造参数整改：构造函数清空，登记表托管）；每 run
            // 数据（session / taskWiring）与对话轨/事件轨差异布尔都收进 run 的参数
            //（主 agent run 走压缩编排 → true）。
            const runner = this.agentRunner;

            // 检查点②：runner 起步前的最后一道——校验这段尾部也有秒级窗口（大会话），
            // 命中即在此收尾（零清理负担）。
            const preRunnerCancelled = signal.aborted;
            if (preRunnerCancelled) {
                // 先发 FINISHED('') 再返回合成 cancelled——双端据此收口。顺序不能反：事件同步分发，返回前事件必须已落到订阅方。
                this.eventBus.publish(EVENT_AGENT_RUN_FINISHED, new PreludeRunFinishedEvent(session));
                return new Cancelled("user-stop");
            }


            const maxSteps = definition.runtime?.maxSteps ?? DEFAULT_AGENT_MAX_STEPS;
            // 运行状态跟踪：模型权重解析（读不到回起点权重）后建两条尾窗估算器，订阅本会话的
            // 生命周期/流式事件把指标与状态更新到登记表条目上，delta 经 250ms 写通合并器落库。
            const rates = await this.tokenEstimatorStateManager.rates(savedModelId);
            const encode = (text: string): number => TokenFeatureBuckets.estimateRaw(text, rates);
            const tracker: ActiveRunMetricsTracker = {
                coalescer: RunStateWritethroughCoalescer.create(state => this.persistRunStateAndWait(session.id, state)),
                textCounter: IncrementalTokenCounter.create({encode}),
                thinkingCounter: IncrementalTokenCounter.create({encode}),
                baseTokens: 0,
            };
            const runStateSubscriptions: EventSubscription[] = [];
            const appendLatest = (): void => {
                if (entry.state != null) {
                    tracker.coalescer.append(entry.state);
                }
            };
            runStateSubscriptions.push(this.eventBus.subscribe(EVENT_AGENT_RUN_STARTED, (payload: AgentRunStartedPayload) => {
                if (payload.sessionId !== session.id) return;
                const state = entry.state;
                if (state == null || state.status !== "starting") return;
                const running: SessionRunState = {...state, status: "running", runId: payload.runId, updatedAtMs: Date.now()};
                entry.state = running;
                this.persistRunState(session.id, running);
            }));
            runStateSubscriptions.push(this.eventBus.subscribe(EVENT_AGENT_STREAM_TEXT_DELTA, (payload: AgentStreamTextDeltaPayload) => {
                if (payload.sessionId !== session.id || !ingestRunDelta(entry, tracker, payload.runId, payload.text, "text")) return;
                appendLatest();
            }));
            runStateSubscriptions.push(this.eventBus.subscribe(EVENT_AGENT_STREAM_THINKING_DELTA, (payload: AgentStreamThinkingDeltaPayload) => {
                if (payload.sessionId !== session.id || !ingestRunDelta(entry, tracker, payload.runId, payload.text, "thinking")) return;
                appendLatest();
            }));
            runStateSubscriptions.push(this.eventBus.subscribe(EVENT_AGENT_STREAM_USAGE, (payload: AgentStreamUsagePayload) => {
                if (payload.sessionId !== session.id) return;
                const state = entry.state;
                if (state == null || state.status !== "running" || state.runId !== payload.runId || !Number.isFinite(payload.completionTokens) || payload.completionTokens < 0) return;
                const increment = tracker.textCounter.tokens + tracker.thinkingCounter.tokens;
                tracker.baseTokens = StreamTokenAnchor.reanchorBase(payload.completionTokens, increment);
                entry.state = {...state, completionTokens: StreamTokenAnchor.composeTokens(payload.completionTokens, 0), tokenSource: "usage", updatedAtMs: Date.now()};
                appendLatest();
            }));
            runStateSubscriptions.push(this.eventBus.subscribe(EVENT_AGENT_STEP_COMMITTED, (payload: AgentStepCommittedPayload) => {
                if (payload.sessionId !== session.id) return;
                const state = entry.state;
                if (state == null || state.status !== "running" || state.runId !== payload.runId) return;
                entry.state = {...state, updatedAtMs: Date.now()};
                tracker.coalescer.append(entry.state);
                tracker.coalescer.flush();
            }));
            // 终态观测窗：只覆盖 runner.run 调用期间。装上之后 core 发出的任何本 session
            // 真实终态事件都会把 runnerEmittedTerminal 置真，catch 据此决定补不补
            // FAILED('')（细因见该变量的声明注释）。
            const offTerminalWatch = this.eventBus.subscribe(EVENT_AGENT_RUN_FINISHED, markRunnerTerminal);
            const offFailedWatch = this.eventBus.subscribe(EVENT_AGENT_RUN_FAILED, markRunnerTerminal);
            try {
                // 读权重期间可能被按停：补一次前奏检查点②同款收口。
                if (signal.aborted) {
                    this.eventBus.publish(EVENT_AGENT_RUN_FINISHED, new PreludeRunFinishedEvent(session));
                    return new Cancelled("user-stop");
                }
                const runInput = {
                    definition,
                    sessionId: session.id,
                    projectId: session.projectId,
                    savedModelId,
                    workspaceModelId,
                    session: chatSession,
                    taskWiring,
                    includeCompactionOrchestrator: true,
                    maxSteps,
                    stream,
                };
                const runRequest = runner.run(runInput);
                signal.addEventListener("abort", runRequest.abort, { once: true });
                if (signal.aborted) runRequest.abort();
                const runResult = await runRequest.result;
                // runner 已知失败沿返回值到达（五期门⑦）：交统一失败收尾 finishTurnFailure——
                // runnerEmittedTerminal 已因 runner 内发过终态置真（不会重复补 FAILED('')），
                // 判据二 onRunFailed 与 AppError→Result.err 分流照旧。
                if (!runResult.ok) return finishTurnFailure(runResult.error);
                // 被停：运行器以 stopReason=cancelled 的值交回，这里落中断分支。
                if (runResult.value.stop === "cancelled") return new Cancelled("user-stop");
                return new Completed(runResult.value);
            } finally {
                // 退订运行状态跟踪与终态观测；合并器 dispose 丢弃在途 pending，settle 由外层收口
                // （避免旧 running 快照的定时器覆盖 settled 状态）。同步分发下这里退订不会漏事件。
                for (const subscription of runStateSubscriptions) {
                    subscription.unsubscribe();
                }
                tracker.coalescer.dispose();
                offTerminalWatch.unsubscribe();
                offFailedWatch.unsubscribe();
            }
        } catch (error) {
            // 收口 catch 瘦身：失败收尾（终态补发判定 / onRunFailed / AppError 分流）
            // 已提取为上方 finishTurnFailure，判据一/判据二原文语义随闭包保留；
            // 未知异常在其末尾按转码矩阵保持 throw。
            return finishTurnFailure(error);
        }
    }
}
