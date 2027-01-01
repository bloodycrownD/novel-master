/**
 * Agent runner: model round-trips, tools, doom loop, event bus integration.
 *
 * @module domain/manager/agent/agent-runner
 */

import { assert } from "@/api/common/util/assert.js";
import { Text } from "@/api/common/util/text.js";
import { NovelMasterChatMessage, type MessageContent } from "@/api/model/message/message.js";
import { RedactedThinkingBlock, TextBlock, ThinkingBlock, ToolResultBlock, ToolUseBlock } from "@/api/model/message/content-block.js";
import type { AgentDefinition } from "@/api/model/agent/agent-definition.js";
import type { AgentSession } from "./chat-agent-session.manager.js";
import { DoomLoopDetector } from "@/internal/domain/component/agent/doom-loop-detector.js";
import { ToolUseMutation } from "@/internal/domain/component/tool/tool-use-workspace-mutation-policy.js";
import type { AgentRunResult, ModelRoundSummary } from "@/api/model/agent/agent-run-result.js";
import { ToolRunner, type ParallelToolOutcome, type ToolCall } from "@/internal/domain/manager/tool/core/tool-runner.manager.js";
import type { SessionPromptInputBundle } from "@/api/model/chat/session-prompt-input-bundle.js";
import type { TaskRunWiring } from "@/internal/domain/model/tool/tool-context.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import { AppError, AppErrorOps } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { Outcome } from "@/api/common/errors/outcome.js";
import { LlmChatRequest } from "@/internal/domain/model/llm/llm-chat-request.js";
import { ThinkingLevelPresets } from "@/internal/domain/model/provider/thinking-level-presets.js";
import type { ModelThinkingParams } from "@/internal/domain/model/provider/model-thinking-params.js";
import { ThinkingContextFilter } from "@/internal/domain/component/prompt/thinking-context.filter.js";
import { TokenEstimatorSolver } from "@/internal/infra/token-estimator/logic/token-estimator-solver.js";
import type { TokenEstimatorStateManager } from "@/internal/domain/manager/usage/token-estimator-state.manager.js";

import { LogFactory } from "@/api/common/log/log-factory.js";
import { Cancelled } from "@/api/common/errors/outcome.js";
import type { Interrupt } from "@/api/common/errors/outcome.js";
import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import { EphemeralOverlayAgentSession } from "./ephemeral-overlay-agent-session.manager.js";
import type {SimpleEventBus} from "@/api/common/events/simple-event-bus.js";;
import type { CompactionEvaluationContext } from "@/internal/domain/model/compaction-conditions/compaction-condition-trigger.js";

import type { MessageStreamChanges } from "@/api/model/message/message-changes.js";
import type { UsageRecordManager } from "@/internal/domain/manager/usage/usage-record.manager.js";
import { AgentStreamRowCoalescer } from "@/internal/domain/component/agent/agent-stream-row.coalescer.js";
import {
    EVENT_AGENT_RUN_FAILED,
    EVENT_AGENT_RUN_FINISHED,
    EVENT_AGENT_RUN_STARTED,
    EVENT_AGENT_STEP_COMMITTED,
    EVENT_AGENT_STREAM_TEXT_DELTA,
    EVENT_AGENT_STREAM_THINKING_DELTA,
    EVENT_AGENT_STREAM_TOOL_USE,
    EVENT_AGENT_STREAM_USAGE,
} from "@/api/model/events/event-types.js";
import type { LlmChatResult, LlmRequestContent, LlmStreamEvent } from "@/api/model/llm/index.js";
import { Random } from "@/api/common/util/random.js";
import { DEFAULT_AGENT_MAX_STEPS } from "@/internal/domain/model/agent/agent-run-max-steps.js";

const log = LogFactory.create("agent.runner");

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

/**
 * Agent runner 的运行入参（原 api/service/agent/port 随迁；`AgentRunner` 端口接口随裁定二降级删除，本类即实现与契约本体）。
 */
export interface AgentRunOptions {
    readonly definition: AgentDefinition;
    readonly sessionId: string;
    readonly projectId: string;
    /** Resolved saved model UUID (host reads state/flags; Core does not). */
    readonly savedModelId: string;
    /** Workspace current model id. */
    readonly workspaceModelId: string;
    /** 本 run 的会话（构造参数整改：原构造参数收成 run 方法参数，运行器本身登记内部行 agentRunner）。 */
    readonly session: AgentSession;
    /** task 工具的执行接线（只有服务层拿得到：abort 登记表、子运行闭包、模型解析）；子运行手里没有 task，不传。 */
    readonly taskWiring?: TaskRunWiring;
    /** 对话轨 / 事件轨差异（原构造参数）：true 时压缩链依赖（compactionConditions / messages）可取，事件轨（子代理）恒不可取。 */
    readonly includeCompactionOrchestrator: boolean;
    readonly maxSteps?: number;
    readonly stream?: boolean;
    readonly onStream?: (event: LlmStreamEvent) => void;
    /** When false, assistant/tool turns are kept in an ephemeral overlay only
   * ({@link EphemeralOverlayAgentSession}); default true. */
    readonly persistMessages?: boolean;
    /** When false, skip `agent.run.*` / stream bus events; default true. */
    readonly publishRunLifecycle?: boolean;
}

/**
 * Executes agent loops: conditions → LLM → tools → repeat up to maxSteps.
 *
 * 构造参数整改（登记内部行 agentRunner，构造函数清空）：依赖（eventBus / sessionKkv / tokenEstimatorStateManager / skills / preferences /
 * compactionConditions / toolRunner）一律类内取值属性经
 * CoreContainer 行间取；每 run 数据（session / taskWiring /
 * includeCompactionOrchestrator）是调用那一刻才知道的值，收成 run 方法的参数
 * （AgentRunOptions）。提示词输入与工具实体统一由 PromptInputManager.build 交出，
 * 运行器不再持有工具名单或上下文，只在本步工具实体数组里按名字找工具执行。
 */
export class DefaultAgentRunner {

    /** 并行工具执行器（内部行 toolRunner；派发前由 agent-runner 在本步工具实体数组里校验）。 */
    private get toolRunner(): ToolRunner { return CoreContainer.get("toolRunner"); }

    /** 已保存模型（仓储行）。 */
    private get modelRepository() { return CoreContainer.get("modelRepository"); }

    /** 服务商（管理器行）。 */
    private get providerManager() { return CoreContainer.get("providerManager"); }

    /** 协议分发（管理器行）。 */
    private get llmProtocolManager() { return CoreContainer.get("llmProtocolManager"); }

    /** 事件总线（条目）。 */
    private get eventBus() { return CoreContainer.get("eventBus"); }

    /** token 估算累加器写口（管理器行，登记由读取链落）：每轮成功返回后观测一次。 */
    private get tokenEstimatorStateManager(): TokenEstimatorStateManager { return CoreContainer.get("tokenEstimatorStateManager"); }

    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get promptInput() { return CoreContainer.get("promptInputManager"); }

    /** 思考上下文偏好窄切片（preferences 行，PersistentPreferences 结构满足切片；两轨装配恒传，与原行为一致）。 */
    private get preferences() { return CoreContainer.get("persistentPreferences"); }

    /** 用量账本写口（管理器行）；模型消息落库后记一行账本。 */
    private get usageRecords(): UsageRecordManager { return CoreContainer.get("usageRecordManager"); }

    run(options: AgentRunOptions): AgentRunHandle {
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
        return {
            result: Promise.resolve().then(() => this.runLoop(options, stop)),
            abort: () => { stopped = true; inner?.abort(); wake?.(); },
        };
    }

    private async runLoop(options: AgentRunOptions, stop: RunStop): Promise<Result<AgentRunResult, AppError>> {
        const { sessionId, projectId } = options;
        // 压缩条件评估器（对话轨可取；事件轨 undefined——原 compactionConditions() 私有方法内联，取值随 includeCompactionOrchestrator 参数定）。
        const compactionConditions = options.includeCompactionOrchestrator ? CoreContainer.get("compactionConditionsService") : undefined;
        const persistMessages = options.persistMessages !== false;
        const publishRunLifecycle = options.publishRunLifecycle !== false;
        const bus = this.eventBus;
        const session = persistMessages ? options.session : new EphemeralOverlayAgentSession(options.session, sessionId);

        const runId = Random.uuid();

        // 注意：EVENT_AGENT_RUN_STARTED 的 publish 位置已下移到主 try 紧前。
        // 若在 `runId` 生成后立刻发，本段到主 try 之间（savedModels.findById /
        // preferences 读 / wt 解析）抛错时「STARTED 已发、终态一个都没有」
        // ——desktop 侧 refcount 永久泄漏、后续全部 AGENT_BUSY。
        // 下移后这条窗口里的抛错不发 STARTED，由入口壳 run-agent-turn 的收口
        // try 补 FAILED(runId:'')——STARTED 与终态天然配对。

        const rounds: ModelRoundSummary[] = [];
        let stepsExecuted = 0;
        let finished = false;
        let stopReason: AgentRunResult["stopReason"] = "max_steps";
        /** 本轮 run 是否已有 assistant 消息落库（含流式插行与 abort partial）；空回复占位据此避免重复落条。 */
        let assistantAppendedInRun = false;
        /** 当前 step 流式行的收尾前冲刷（失败 / 取消早退时停掉定时器并等已排队写入落地）；无流式行时为 null。 */
        let stopStreamingRowOnStop: (() => Promise<void>) | null = null;
        let vfsMutatedInRun = false;

        const maxSteps = options.maxSteps ?? options.definition.runtime?.maxSteps ?? DEFAULT_AGENT_MAX_STEPS;
        // 死循环检测器按 run 建一个：跨轮窗口状态收在实例里，runner 不再手动维护。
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
        // 不走 request() 的双轨。主 try 之前的前置失败沿返回值交入口壳
        // （STARTED 未发，入口壳补 FAILED('')）。
        const savedModelFound = await this.modelRepository.queryById({ id: options.savedModelId, enabled: true });
        if (!savedModelFound.ok) {
            return Result.err(savedModelFound.error);
        }
        if (savedModelFound.value == null) {
            return Result.err(new AppError("PROVIDER_MODEL_UNAVAILABLE", { modelId: options.savedModelId, model_label: options.savedModelId }));
        }
        const savedModel = savedModelFound.value;
        // 发请求要用的服务商、密钥、采样与思考参数一轮只解析一次；循环里每一步只换消息。
        const providerFound = await this.providerManager.queryById(savedModel.providerId);
        if (!providerFound.ok) {
            return Result.err(providerFound.error);
        }
        if (providerFound.value == null) {
            return Result.err(new AppError("PROVIDER_NOT_FOUND", { detail: `Provider not found: ${savedModel.providerId}`, providerId: savedModel.providerId }));
        }
        const provider = providerFound.value;
        const apiKeyFound = await this.providerManager.queryApiKeyByProvider(provider);
        if (!apiKeyFound.ok) {
            return Result.err(apiKeyFound.error);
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
        // KKV 存了坏值（如手工写入 not-a-bool）时 PREFERENCES_INVALID_VALUE 不炸 run：
        // 回退 false（跟随默认关，与旧版「思考不进上下文」行为一致、无兼容风险）
        // 并记标签日志；GUI 无自愈入口，用户重置偏好后自然恢复。
        let thinkingContextEnabled = false;
        if (this.preferences != null) {
            const pref = await this.preferences.getThinkingContextEnabled();
            if (!pref.ok) {
                if (!AppErrorOps.is(pref.error, "PREFERENCES_INVALID_VALUE")) {
                    return Result.err(pref.error);
                }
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
        // - 失败分支：失败消息落库（幂等守卫）→ KKV 失效 → FAILED 事件 → AppError 沿
        //   Result.err 交回；非 AppError 的未知异常保持 throw（转码矩阵「未知 throw」行，策略不动）。
        // 两条分支互斥，终态事件恰好一条。
        const finishRunFailure = async (e: unknown): Promise<Result<AgentRunResult, AppError>> => {
            if (stop.isStopped() || (e instanceof Error && e.name === "AbortError")) {
                await stopStreamingRowOnStop?.();
                stopStreamingRowOnStop = null;
                await handleAbort("catch_abort");
                if (publishRunLifecycle) {
                    bus.publish(EVENT_AGENT_RUN_FINISHED, { sessionId, projectId, runId, stopReason, vfsMutated: vfsMutatedInRun });
                }
                return Result.ok({ stepsExecuted, finished, stopReason, rounds });
            }
            const runError = e instanceof Error ? e.message : String(e);
            // 失败不落假消息：已吐过的半截内容留在库里，一个字没吐就什么都不落；
            // 两端输入框守卫改读「上一次运行是否失败」，不再靠尾部 assistant 解锁。
            await stopStreamingRowOnStop?.();
            stopStreamingRowOnStop = null;
            if (publishRunLifecycle) {
                bus.publish(EVENT_AGENT_RUN_FAILED, {
                    sessionId,
                    projectId,
                    runId,
                    error: runError,
                });
            }
            // 已知失败沿返回值交入口壳（五期门⑦）：收尾（FAILED 事件）已在上完成；
            // 非 AppError 的未知异常保持 throw（转码矩阵「未知 throw」行）。
            if (e instanceof AppError) {
                return Result.err(e);
            }
            // nm-throw: keep — 主收尾出口的未知异常按转码矩阵保持 reject（Result 的 E 只装业务失败，不谎报），由 IPC 入口壳收口。
            throw e;
        };

        // STARTED 下移落点：紧贴主 try 之前，与主 try 的 FAILED /
        // FINISHED 构成「要么都发、要么都不发」的配对（细因见上方 runId 生成
        // 处的注释）。紧邻 try 也保证 publish 与随后的失败处理之间没有其他 await
        // 缝隙——事件到达时下游一定还能看到紧随其后的终态。
        if (publishRunLifecycle) {
            bus.publish(EVENT_AGENT_RUN_STARTED, { sessionId, projectId, runId });
        }

        try {
            for (let step = 0; step < maxSteps; step++) {
                if (stop.isStopped()) {
                    await handleAbort("loop_start");
                    break;
                }
                let stepCompactionEmitted = false;

                let visible = await session.list();
                // 压缩评估要的只是「可见条数」；VisibleFloorTrigger 自己再 list() 一次
                // 就是每 step 的第二次全会话读。条数在此处定死并透传，触发器零读取。
                const visibleMessageCount = visible.length;
                if (stop.isStopped()) {
                    await handleAbort("after_session_list");
                    break;
                }

                // 提示词输入（system + messages + tools）与能直接执行的工具实体，与预览 / token 读口同一个入口：
                // 会话行、agent、可见消息、工作区归属、工具名单与实体都由 promptInput 按会话解析（子 agent 顺着父会话链归到父工作区；file_cache 按 session 自身，子会话缓存隔离）。
                // 时间与工具实体按会话记成回合快照（第 0 步换新），让每步请求成为前一步的纯追加。
                // 运行器终止时连带掐断这一步拼装，取值函数在文件边界自己停下——非完成分支在此显式路由进
                // handleAbort，不能依赖下方 catch 的停止状态兜底判定。
                // fingerprint 随 renderContext 进压缩评估：token-ratio 触发器靠它命中估算记忆。
                const building = this.promptInput.build(sessionId, step, options.taskWiring != null ? { taskWiring: options.taskWiring } : undefined);
                const built: Outcome<Result<SessionPromptInputBundle, AppError>> = await stop.hold(building).result;
                if (built.kind !== "completed") {
                    await handleAbort("after_prompt_input_build");
                    break;
                }
                if (!built.value.ok) {
                    return finishRunFailure(built.value.error);
                }
                const { layout, renderContext: promptRenderCtx, input: promptInput, tools: turnTools } = built.value.value;

                if (persistMessages && compactionConditions != null) {
                    const compactionEvaluation: CompactionEvaluationContext = {
                        sessionId,
                        model: savedModel,
                        layout,
                        ctx: promptRenderCtx,
                        // 处理前的请求内容（消息尚未经导出归一 / 思考剥离 / 孤儿归一），tools 段计入，
                        // 与 API 口径可比；sessionKkv 不进评估入参（仓储不当参数传）：token-ratio 触发器
                        // 经内部行 sessionKkv 自取，同代同实例，读口照旧命中落库 API 值。
                        request: promptInput,
                        // 本 step 开头那次 session.list() 的条数，供 VisibleFloorTrigger 零读取复用。
                        visibleMessageCount,
                    };
                    const evaluated = await compactionConditions!.shouldRequestCompaction(options.session, compactionEvaluation);
                    if (!evaluated.ok) {
                        return finishRunFailure(evaluated.error);
                    }
                    const shouldCompact = evaluated.value;
                    if (stop.isStopped()) {
                        await handleAbort("after_compaction_eval");
                        break;
                    }
                    if (shouldCompact && !stepCompactionEmitted) {
                        // 条件压缩直调化：不再经 eventOrchestrator.emit，改调构造体绑定的压缩 ops。
                        // ops 由构造体在 deps.messageRuntimeService 注入时绑定；messages 由 assembleAgentRunnerDeps
                        // 在 includeCompactionOrchestrator:true 时与 compactionConditions 同注入。
                        // 压缩 ops 现造（CompactionOps 无状态协作类，sessionKkv / messages 在其类内取值属性取，行实例一代一套——绑定语义与原「deps 绑死闭包」一致）；
                        // messages 切片（hide + 截断入口）对话轨可取，事件轨 undefined——原 includeCompactionOrchestrator:false 装配同款；未注入时压缩路径由 assert 拦截（子代理不注入）。
                        const compactionMessages = options.includeCompactionOrchestrator ? CoreContainer.get("messageRuntimeService") : undefined;
                        const compaction = compactionMessages == null ? null : CoreContainer.get("compactionOps");
                        assert(compaction != null, "compaction requires messages");
                        const hiddenDepth = await compactionConditions!.getHideStartDepth();
                        if (!hiddenDepth.ok) {
                            return finishRunFailure(hiddenDepth.error);
                        }
                        const hideStartDepth = hiddenDepth.value;
                        await compaction.run({ sessionId, hideStartDepth });
                        stepCompactionEmitted = true;
                    }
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
                const streamRow = new AgentStreamRowCoalescer(session, { sessionId, projectId }, () => { assistantAppendedInRun = true; }, protocol);
                stopStreamingRowOnStop = () => streamRow.settle(true);

                // 计时采集（spec 指标口径）：requestStartedAtMs 为请求发起时刻；
                // 首个内容事件（CHAT:TEXT_DELTA / CHAT:THINKING_DELTA）到达时记 firstContentAtMs。
                // 非流式（无 onStream）时 firstContentAtMs 保持 null，TTFT 取完成时刻。
                const requestStartedAtMs = Date.now();
                let firstContentAtMs: number | null = null;
                let innerOnStream: StreamEventListener | undefined;
                if (options.stream) {
                    if (publishRunLifecycle) {
                        innerOnStream = AgentRunner.wrapStreamForBus({ bus, sessionId, runId, usageBase: runUsageBase, userOnStream: options.onStream });
                    } else {
                        innerOnStream = options.onStream;
                    }
                }
                // 在 bus 分发层之外再包一层 timing onStream：只记首个内容事件时刻，
                // 不改变事件流向内层回调；wrapStreamForBus 本身不动。
                // 这一步的结果从 CHAT:END 事件上取（流被终止时它照样会到）；
                // 返回值只在非流式、没有事件时使用。
                let stepResult: LlmChatResult | undefined;
                let onStream: StreamEventListener | undefined;
                if (options.stream) {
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
                            stream: options.stream,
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
                    if (options.stream && publishRunLifecycle) {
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
                // 空回复、无 usage 都不观测；persistMessages=false 的 overlay run 同样
                // 贡献样本。写入是旁路（best-effort），await 但失败不抛、不影响运行。
                if (!aborted && meaningful && result.usage != null) {
                    const inputTokens = TokenEstimatorSolver.normalizeInputTokens(protocol, result.usage);
                    if (inputTokens != null) {
                        await this.tokenEstimatorStateManager.observe(savedModel, requestContent, inputTokens);
                    }
                }

                stepsExecuted += 1;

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
                    // 来源快照（modelName）不再由运行器传：MessageManager 在
                    // append / begin / complete 落库时按会话自己解析。运行器只带正文、
                    // 用量与 extra。耗时随 usage 一并落库；result.usage 缺失时仅含两个
                    // 耗时字段，token 统计仍由 USAGE_NOT_NULL_SQL 把关（缺失行不计入）。
                    // 取消时的半截内容：complete 已插行、不带用量。
                    const assistantUsage = aborted ? undefined : { ...result.usage, firstTokenMs, durationMs };
                    const completeChanges: MessageStreamChanges = {
                        content: assistantContent,
                        ...(assistantUsage !== undefined ? { usage: assistantUsage } : {}),
                        ...(result.extra !== undefined ? { extra: result.extra } : {}),
                    };
                    if (streamRow.id != null) {
                        const completed = await session.updateByParams(streamRow.id, completeChanges);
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
                        const appended = await session.append(assistantMessage);
                        if (!appended.ok) {
                            return finishRunFailure(appended.error);
                        }
                        assistantStored = appended.value;
                    }
                    const assistantMessageId = assistantStored.id;
                    // 用量账本与写消息分开：消息落库后再记，直接把落库后的那条消息交给账本（不按 id 回读）。协议 / 服务商配置 id / 模型名
                    // 取本轮运行解析出的快照（不走已删的 chat_message.provider，服务商后续改名/删除不回写历史行）。不落库的会话不记。
                    if (persistMessages) {
                        const usageRecorded = await this.usageRecords.record(assistantStored, {
                            provider: provider.protocol,
                            providerId: savedModel.providerId,
                            modelName: savedModel.vendorModelId,
                        });
                        if (!usageRecorded.ok) {
                            return finishRunFailure(usageRecorded.error);
                        }
                    }
                    assistantAppendedInRun = true;
                    if (publishRunLifecycle) {
                        bus.publish(EVENT_AGENT_STEP_COMMITTED, {
                            sessionId,
                            projectId,
                            runId,
                            phase: "assistant",
                            // 落库行 id 已在手：宿主据此直接完成流式行 DB 接管，不再靠 tail
                            // reload 猜「哪条新增 assistant 是本 step 的」。
                            messageId: assistantMessageId,
                        });
                    }
                } else {
                    await streamRow.settle(false);
                    stopStreamingRowOnStop = null;
                    if (!aborted && persistMessages && streamRow.id != null) {
                        const completed = await session.updateByParams(streamRow.id, { content: [new TextBlock("（本次生成无内容输出）", { protocol: protocol })], extra: result.extra });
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
                // 占位消息让尾部变 assistant，守卫自然解锁。豁免与失败落消息同款：
                // ① persistMessages=false（EphemeralOverlay run 落了不可见）；
                // ② 本轮已有 assistant 落库（assistantAppendedInRun——多步 run 中途
                //    空回合时尾部是 tool_results user，本就不锁，再落会双条）。
                // 占位不带 usage——模型没有产出可统计的内容，避免脏统计行。
                // 能走到这里且未置位，本 step 必无 tool_use，后继必然 finished。
                if (persistMessages && !assistantAppendedInRun) {
                    try {
                        const appended = await session.append(NovelMasterChatMessage.builder()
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

                const toolUses = result.blocks.filter((b): b is ToolUseBlock => b.type === "tool_use");

                if (toolUses.length === 0) {
                    finished = true;
                    stopReason = "completed";
                    rounds.push({
                        step,
                        hadToolUse: false,
                        finished: true,
                        usage: result.usage,
                    });
                    break;
                }

                rounds.push({
                    step,
                    hadToolUse: true,
                    finished: false,
                    usage: result.usage,
                });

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
                const appendedResults = await session.append(NovelMasterChatMessage.builder().role("user").content(toolResults).build());
                if (!appendedResults.ok) {
                    return finishRunFailure(appendedResults.error);
                }
                if (publishRunLifecycle) {
                    bus.publish(EVENT_AGENT_STEP_COMMITTED, {
                        sessionId,
                        projectId,
                        runId,
                        phase: "tool_results",
                        vfsMutated,
                    });
                }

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

        if (publishRunLifecycle) {
            bus.publish(EVENT_AGENT_RUN_FINISHED, {
                sessionId,
                projectId,
                runId,
                stopReason,
                vfsMutated: vfsMutatedInRun,
            });
        }

        return Result.ok({
            stepsExecuted,
            finished,
            stopReason,
            rounds,
        });
    }
}

/** {@link AgentRunner.wrapStreamForBus} 的参数对象（>4 参收口）：原 StreamBusDeps 字段展平，userOnStream 并列同对象。 */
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

/**
 * agent-runner helper 集合（run 主循环外的流式事件合批包装；原 `AgentRunner`
 * 对象字面量补成静态方法类——纯函数集合无依赖无状态，调用形态
 * `AgentRunner.wrapStreamForBus(...)` 与原对象属性访问一致；同 CompactionOps
 * 先例：被持有者现造/直调的协作类，不进登记表）。
 */
/** 一次运行的句柄：等结果、按停。结果直接是 `Result`——被停时是 stopReason 为 cancelled 的值，不套四分支。 */
export interface AgentRunHandle {
    result: Promise<Result<AgentRunResult, AppError>>;
    abort(): void;
}

export class AgentRunner {
    /**
   * @internal Exposed for stream-bus deferral unit tests.
   *
   * nm-style: keep-public — 本函数独立承载「单 microtask 合批」状态机
   * （pendingQueue / flushScheduled）与跨批次顺序不变量，6 条 stream-bus 测试
   * 直接钉住该语义；内联进 run() 会把状态机与 step 循环耦合，顺序测试也不得不
   * 驱动整个 runner，故保留导出作为测试支持 API。
   *
   * 这里不再为每个 stream event 各自 `queueMicrotask`：那样 N 个 event 会插进 N 条微任务，
   * 中间可能被其它微任务（订阅者倒序调用、scheduler 等）插入，跨批次顺序不稳。
   *
   * 改成单个"合并刷新"：同一同步批次的全部 stream event 先压进 `pendingQueue`，只调度一次
   * `queueMicrotask(flush)`。flush 里按 FIFO 顺序逐条 publish，保证批次内顺序确定、
   * 批次间也只有一个微任务槽位，跨批次顺序不会被随机插入打乱。bus.publish 仍然不在调用方
   * 同步执行（避免订阅者中途回访 runner 产生的重入）。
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
