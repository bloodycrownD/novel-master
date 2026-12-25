/**
 * Agent runner: model round-trips, tools, doom loop, event bus integration.
 *
 * @module domain/manager/agent/agent-runner
 */

import { assert } from "@/api/common/util/assert.js";
import { Text } from "@/api/common/util/text.js";
import { VfsRoots } from "@/api/model/vfs/vfs-roots.js";
import type { NovelMasterChatMessage, MessageContent } from "@/api/model/message/message.js";
import { RedactedThinkingBlock, TextBlock, ThinkingBlock, ToolResultBlock, ToolUseBlock } from "@/api/model/message/content-block.js";
import type { AgentDefinition } from "@/api/model/agent/agent-definition.js";
import type { AgentSession } from "./chat-agent-session.manager.js";
import { DoomLoopDetector } from "@/internal/domain/component/agent/doom-loop-detector.js";
import { ToolUseMutation } from "@/internal/domain/component/tool/tool-use-workspace-mutation-policy.js";
import type { AgentRunResult, ModelRoundSummary } from "@/api/model/agent/agent-run-result.js";
import type { ToolRegistry } from "@/internal/domain/manager/tool/core/tool-registry.manager.js";
import { ToolRunner, type ParallelToolOutcome, type ToolCall } from "@/internal/domain/manager/tool/core/tool-runner.manager.js";
import type { BuiltinToolContext } from "@/internal/domain/manager/tool/core/builtin-tool-context.manager.js";
import { AppError, AppErrorOps } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { Outcome } from "@/api/common/errors/outcome.js";
import type { MessageCheckpointManager } from "@/internal/domain/manager/message/message-checkpoint.manager.js";
import { LlmChatRequest } from "@/internal/domain/model/llm/llm-chat-request.js";
import { ThinkingLevelPresets } from "@/internal/domain/model/provider/thinking-level-presets.js";
import type { ModelThinkingParams } from "@/internal/domain/model/provider/model-thinking-params.js";
import { ToolDefinitionsRegistry } from "@/internal/domain/component/tool/tool-definitions.registry.js";
import { ThinkingContextFilter } from "@/internal/domain/component/prompt/thinking-context.filter.js";
import { CoreContainer } from "@/api/registry/core-container.js";

import type { Skill, SkillLocationFilter } from "@/api/model/skills/skill.js";
import { LastPromptUsage } from "@/internal/domain/component/tokenizer/last-prompt-usage-selector.js";
import { LogFactory } from "@/api/common/log/log-factory.js";
import { AbortScopeFactory } from "@/internal/domain/component/abort/abort-scope-factory.js";
import type { AbortScope } from "@/api/common/cancel/abort-scope.js";
import { EphemeralOverlayAgentSession } from "./ephemeral-overlay-agent-session.manager.js";
import type {SimpleEventBus} from "@/api/common/events/simple-event-bus.js";;
import type { SessionKkvPort } from "@/api/model/session-kkv/session-kkv.js";
import { WorkplaceDisplayAssembler, type AssembleWorkplaceDisplayDeps, type AssembleWorkplaceDisplayOptions } from "@/internal/domain/manager/workplace/assemble-workplace-display.manager.js";
import type { CompactionEvaluationContext } from "@/internal/domain/model/compaction-conditions/compaction-condition-trigger.js";

import type { MessageUsage } from "@/api/model/message/message-usage.js";
import type { MessageQuery } from "@/api/model/message/message-query.js";
import type { MessageChanges } from "@/internal/domain/repository/message/port/message.port.js";
import type { MessageAppendOptions, MessageCompleteChanges } from "@/internal/domain/manager/message/message.manager.js";
import type { UsageRecordManager } from "@/internal/domain/manager/usage/usage-record.manager.js";
import { AgentStreamRowCoalescer } from "@/internal/domain/component/agent/agent-stream-row.coalescer.js";
import type { MessageAttachment } from "@/api/model/message/message-attachment.schema.js";
import type { MessageExtra } from "@/api/model/message/message-extra.js";
import type { Session } from "@/api/model/session/session.js";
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
import type { LlmChatResult, LlmStreamEvent } from "@/api/model/llm/index.js";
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
    /** 本 run 可用的工具名集合（名单筛选 + mcp 占位展开 + search 可用性的回合产物；生产装配点与 toolCtx.toolNames 传同一份）：定义面按名字回表取实体。 */
    readonly toolNames: ReadonlySet<string>;
    /** 本 run 的工具上下文（toolNames 字段同时是派发准入闸——ToolRunner 按它放行调用）。 */
    readonly toolCtx: BuiltinToolContext;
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
    /**
   * 取消作用域：调用方 UI / runtime 的中断经它级联进本 run。
   *
   * 缺省（CLI / 测试直接调用）视为不可取消；`run-agent-turn` 总会传入根 scope。
   */
    readonly scope?: AbortScope;
}

/**
 * manager 层不引 api/service：以下窄切片承载原服务端口/单例被本类消费的成员
 * （签名照抄原 port；值由 bootstrap 在装配期注入，单例依赖由 createRunner 默认填充）。
 */

/** skillAttach 附件 hydrate 消费的技能读窄切片（SkillService 两读口，签名照抄 service/skills/port）。 */
export interface AgentRunnerSkills {
    queryValidSkillByProjectId(projectId: string): Promise<Result<Skill[], AppError>>;
    queryByLocation(location: SkillLocationFilter): Promise<Result<Skill[], AppError>>;
}

/** 压缩执行所需的消息服务切片（MessageRuntimeService 全部成员，签名照抄）。 */
export interface AgentRunnerMessages {
    queryByParams(params: MessageQuery): Promise<Result<NovelMasterChatMessage[], AppError>>;
    queryById(id: string): Promise<Result<NovelMasterChatMessage | null, AppError>>;
    append(sessionId: string, role: string, content: MessageContent, options?: { provider?: string | null; modelName?: string | null; attachments?: readonly MessageAttachment[]; usage?: MessageUsage; extra?: MessageExtra }): Promise<Result<NovelMasterChatMessage, AppError>>;
    begin(sessionId: string, role: string, content: MessageContent, options?: { provider?: string | null; modelName?: string | null; attachments?: readonly MessageAttachment[]; usage?: MessageUsage; extra?: MessageExtra }): Promise<Result<NovelMasterChatMessage, AppError>>;
    complete(messageId: string, changes: MessageCompleteChanges): Promise<Result<boolean, AppError>>;
    updateByParams(id: string, changes: MessageChanges): Promise<Result<boolean, AppError>>;
    updateContent(messageId: string, content: MessageContent): Promise<Result<NovelMasterChatMessage, AppError>>;
    delete(id: string): Promise<Result<void, AppError>>;
    fork(sessionId: string, upToMessageId: string): Promise<Outcome<Session>>;
    updateHiddenRange(sessionId: string, fromSeq: number, toSeq: number, hidden: boolean): Promise<Result<number, AppError>>;
    truncateAfter(sessionId: string, afterMessageId: string | null): Promise<Result<void, AppError>>;
}

/** 思考上下文偏好窄切片（PersistentPreferences 单成员，签名照抄 service/persistent-preferences/port）。 */
export interface AgentRunnerPreferences {
    getThinkingContextEnabled(): Promise<Result<boolean, AppError>>;
}

/** prompt token 用量写口窄切片（PromptTokenUsage 两写口，签名照抄 domain/manager/tokenizer/prompt-usage.manager）。 */
export interface AgentRunnerPromptTokenUsage {
    recordUsage(sessionId: string, usage: { promptTokens: number; atMs: number; savedModelId?: string; anchorSeq?: number }): void;
    invalidate(sessionId: string): Promise<void>;
}

/** 每 run 终值用量回锚读口窄切片（LastPromptUsage.pick，签名照抄 service/tokenizer/impl/last-prompt-usage.service）。 */
export interface AgentRunnerLastPromptUsage {
    pick(rounds: readonly ModelRoundSummary[]): number | undefined;
}

/**
 * Executes agent loops: conditions → LLM → tools → repeat up to maxSteps.
 *
 * 构造参数整改（登记内部行 agentRunner，构造函数清空）：依赖（eventBus / sessionKkv / promptTokenUsage / skills / preferences /
 * messageCheckpoint / compactionConditions / toolRunner）一律类内取值属性经
 * CoreContainer 行间取；每 run 数据（session / toolNames / toolCtx /
 * includeCompactionOrchestrator）是调用那一刻才知道的值，收成 run 方法的参数
 * （AgentRunOptions 四字段）。原 AgentRunnerDepsAssembler.assemble 的装配职责
 * （含对话轨 / 事件轨 includeCompactionOrchestrator 差异）随之收进本类。
 */
export class DefaultAgentRunner {
    /** 工具登记表管理器（内部行 toolRegistry；全局唯一那张表，定义面按本 run 名单回表取实体）。 */
    private get toolRegistry(): ToolRegistry { return CoreContainer.get("toolRegistry"); }

    /** 并行工具执行器（内部行 toolRunner；准入名单经 ctx.toolNames 调用时上传）。 */
    private get toolRunner(): ToolRunner<BuiltinToolContext> { return CoreContainer.get("toolRunner"); }

    /** 已保存模型（仓储行）。 */
    private get modelRepository() { return CoreContainer.get("modelRepository"); }

    /** 服务商（管理器行）。 */
    private get providerManager() { return CoreContainer.get("providerManager"); }

    /** 协议分发（管理器行）。 */
    private get llmProtocolManager() { return CoreContainer.get("llmProtocolManager"); }

    /** 事件总线（条目）。 */
    private get eventBus() { return CoreContainer.get("eventBus"); }

    /** 会话 KKV（内部行 sessionKkv）。 */
    private get sessionKkv(): SessionKkvPort { return CoreContainer.get("sessionKkv"); }

    /** prompt token 用量写口（内部行 promptTokenUsage，常驻行）。 */
    private get promptTokenUsage(): AgentRunnerPromptTokenUsage { return CoreContainer.get("promptUsageManager"); }

    /** skillAttach 附件 hydrate（`$技能` 首次引用附 SKILL.md 全文）的技能服务；与 toolCtx.skills 同一 SkillService 实例，但不随 D4（skill 被 policy deny）置空——显式引用不受工具禁用影响。 */
    private get skillManager(): AgentRunnerSkills { return CoreContainer.get("skillManager"); }

    /** 思考上下文偏好窄切片（preferences 行，PersistentPreferences 结构满足切片；两轨装配恒传，与原行为一致）。 */
    private get preferences(): AgentRunnerPreferences { return CoreContainer.get("persistentPreferences"); }

    /** mutating 工具并行 settled 后同步 checkpoint；失败会中断当前 agent run（messageCheckpoint 行切片；两轨装配恒传，与原行为一致）。 */
    private get messageCheckpoint(): Pick<MessageCheckpointManager, "capture" | "release"> { return CoreContainer.get("messageCheckpointManager"); }

    /** 用量账本写口（管理器行）；模型消息落库后记一行账本。 */
    private get usageRecords(): UsageRecordManager { return CoreContainer.get("usageRecordManager"); }

    async run(options: AgentRunOptions): Promise<Result<AgentRunResult, AppError>> {
        const { sessionId, projectId } = options;
        const toolCtx = options.toolCtx;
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
        // 取消 scope：run-agent-turn 传根 scope；CLI / 测试直接调用时缺省为不可取消。
        // 本片桥接 `scope.signal` 给既有检查点与 toolCtx。
        const scope = options.scope ?? AbortScopeFactory.create();
        const signal = scope.signal;
        let vfsMutatedInRun = false;

        const maxSteps = options.maxSteps ?? options.definition.runtime?.maxSteps ?? DEFAULT_AGENT_MAX_STEPS;
        // 死循环检测器按 run 建一个：跨轮窗口状态收在实例里，runner 不再手动维护。
        const doomLoop = new DoomLoopDetector(options.definition.runtime);

        const tools = ToolDefinitionsRegistry.fromRegistry(this.toolRegistry.resolveTools(options.toolNames), toolCtx);
        // 技能索引预算：消费装配期 toolCtx.skills 的生效清单快照（每 run 一次，
        // 回合内技能启停不即时反映）；skill 被 policy 禁用时闭包为空，
        // 索引随之置空（D4：工具与索引同进退）。
        const skillBudget = toolCtx.skills?.effective.filter((s) => s.effective);
        const skillsIndex = skillBudget?.map((s) => ({
            name: s.name,
            displayName: s.displayName ?? s.name,
            description: s.description ?? "",
            domain: s.domain,
        }));
        // 常驻工作区根：从 session 拿归属 id。主 session 等于自身；子 session
        // 指向父 session（子 agent 在父 session 工作区工作，规则评估与文件列表都按
        // 父工作区）。workplace 根与 VFS 归属同一 session 视图。
        const wtRootPath = VfsRoots.sessionWorkplace(projectId, session.workplaceScopeSessionId);

        // 宏展开回合快照：时间戳与 $filetree 在 run 开始时取一次，回合内所有 step 复用。
        // 回合内的变更只来自 agent 自己的工具调用（模型已从工具轮次得知），
        // 固定快照不丢信息，且让回合内每步请求成为前一步的纯追加，提升 provider 前缀缓存命中。
        const turnNow = new Date();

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
        if (!savedModelFound.ok) { return Result.err(savedModelFound.error); }
        if (savedModelFound.value == null) {
            return Result.err(new AppError("PROVIDER_MODEL_UNAVAILABLE", { modelId: options.savedModelId, model_label: options.savedModelId }));
        }
        const savedModel = savedModelFound.value;
        // 发请求要用的服务商、密钥、采样与思考参数一轮只解析一次；循环里每一步只换消息。
        const providerFound = await this.providerManager.queryById(savedModel.providerId);
        if (!providerFound.ok) { return Result.err(providerFound.error); }
        if (providerFound.value == null) {
            return Result.err(new AppError("PROVIDER_NOT_FOUND", { detail: `Provider not found: ${savedModel.providerId}`, providerId: savedModel.providerId }));
        }
        const provider = providerFound.value;
        const apiKeyFound = await this.providerManager.queryApiKeyByProvider(provider);
        if (!apiKeyFound.ok) { return Result.err(apiKeyFound.error); }
        const apiKey = apiKeyFound.value;
        const savedSampling = savedModel.settings.generation.sampling;
        const sampling = savedSampling.enabled && savedSampling.params != null ? savedSampling.params : undefined;
        const thinkingLevel = savedModel.settings.generation.thinkingLevel;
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
        const requestThinkingEnabled = savedModel.settings.generation.thinkingLevel !== "off";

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
        // 的异常——包括失败恰逢用户已点停止——只要 signal 已中止都会被路由进 handleAbort，
        // 走 FINISHED(cancelled) 而非 FAILED；提取后该判定随函数走，全部调用点行为不变。
        // - 取消分支：handleAbort + 内联取消收尾（FINISHED 事件、KKV 失效、Result.ok 取消
        //   形态，与 break 落出主 try 后的正常收尾段逐项等价），不落失败消息、不发 FAILED；
        // - 失败分支：失败消息落库（幂等守卫）→ KKV 失效 → FAILED 事件 → AppError 沿
        //   Result.err 交回；非 AppError 的未知异常保持 throw（转码矩阵「未知 throw」行，策略不动）。
        // 两条分支互斥，终态事件恰好一条。
        const finishRunFailure = async (e: unknown): Promise<Result<AgentRunResult, AppError>> => {
            if (signal?.aborted || (e instanceof Error && e.name === "AbortError")) {
                await stopStreamingRowOnStop?.();
                stopStreamingRowOnStop = null;
                await handleAbort("catch_abort");
                if (publishRunLifecycle) {
                    bus.publish(EVENT_AGENT_RUN_FINISHED, { sessionId, projectId, runId, stopReason, vfsMutated: vfsMutatedInRun });
                }
                void this.promptTokenUsage.invalidate(sessionId);
                return Result.ok({ stepsExecuted, finished, stopReason, rounds });
            }
            const runError = e instanceof Error ? e.message : String(e);
            // 失败不落假消息：已吐过的半截内容留在库里，一个字没吐就什么都不落；
            // 两端输入框守卫改读「上一次运行是否失败」，不再靠尾部 assistant 解锁。
            await stopStreamingRowOnStop?.();
            stopStreamingRowOnStop = null;
            // FAILED / 非 Abort throw 不到达 FINISHED：必清 API 占用（进程内热层 +
            // session KKV 行双删），避免重启后从 KKV 读回旧值。
            // run 收尾不等 IO：这里刻意保持 fire-and-forget（不 await KKV 删除）。
            void this.promptTokenUsage.invalidate(sessionId);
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

        // 每 step usage 回锚的镜像：「最后一次写入携带的锚点」（含 undefined），run 收尾终值写沿用；写入点必须在本 step 全部消息落库之后（见 anchorStepUsage 注释）。
        let lastAnchorSeq: number | undefined;

        // STARTED 下移落点：紧贴主 try 之前，与主 try 的 FAILED /
        // FINISHED 构成「要么都发、要么都不发」的配对（细因见上方 runId 生成
        // 处的注释）。紧邻 try 也保证 publish 与随后的失败处理之间没有其他 await
        // 缝隙——事件到达时下游一定还能看到紧随其后的终态。
        if (publishRunLifecycle) {
            bus.publish(EVENT_AGENT_RUN_STARTED, { sessionId, projectId, runId });
        }

        try {
            // wt 提升到循环外（仅取一次）：工作区管理器经内部行 workplaceManager 取（零参行，
            // §5.4 核心内部链直用管理器不走应用侧门面——与 run-agent-turn 同款），run 内根
            // 路径 wtRootPath 作为方法参数逐调用上传；每步重建会让评估链 inFlight 并发去重
            // 跨 step 失效，提升语义不变。
            const wt = CoreContainer.get("workplaceManager");
            // 回合快照预取：文本含 `$filetree` 时渲染一次供回合内全部 step 复用，
            // 否则不渲染（回退实时渲染，等价旧行为——不含该宏时也不会走到渲染）。
            const macroLayout = options.definition.prompts;
            const macroParts: string[] = [];
            if (typeof macroLayout.customAttach === "string") {
                macroParts.push(macroLayout.customAttach);
            }
            if (macroLayout.dynamicEnabled === true) {
                macroParts.push(...macroLayout.dynamic.map((block) => block.content));
            }
            const wantsTree = macroParts.join("\n").includes("$filetree");
            let turnFiletree: string | undefined;
            if (wantsTree) {
                const rendered = await wt.renderFileTree(wtRootPath);
                if (!rendered.ok) { return finishRunFailure(rendered.error); }
                turnFiletree = rendered.value;
            }
            for (let step = 0; step < maxSteps; step++) {
                if (signal?.aborted) {
                    await handleAbort("loop_start");
                    break;
                }
                let stepCompactionEmitted = false;

                let visible = await session.list();
                // 压缩评估要的只是「可见条数」；VisibleFloorTrigger 自己再 list() 一次
                // 就是每 step 的第二次全会话读。条数在此处定死并透传，触发器零读取。
                // 必须在下方 prepare 覆盖 visible 之前取：那份数组已不是 message 列表。
                const visibleMessageCount = visible.length;
                if (signal?.aborted) {
                    await handleAbort("after_session_list");
                    break;
                }

                // assemble 先于 prepare：常驻前缀 S0 计入 seen，与最终提示词可见序一致。
                // 规则评估按 wtRootPath（子 agent 时=父工作区）；file_cache 的 KKV 存取按
                // session.kkvScopeSessionId（永远=自身，子会话缓存隔离）。
                // checkpoint（LongTaskHooks）：组装段是无观察点的长原子块，
                // 停止要等它跑完才能兑现；按文件粒度检查 signal。中止沿
                // Outcome.cancelled/replaced 返回值到达，必须在此显式路由进
                // handleAbort——不能再依赖下方 catch 的 signal?.aborted 兜底判定。
                // fingerprint：组装顺产的内容指纹不能丢——压缩评估链
                // （token-ratio trigger 消费 evaluation.ctx）靠它命中估算记忆、走增量
                // 分解；丢掉则 run 侧全程无指纹（既不命中记忆也不分解，①②批收益在
                // 评估链归零）。与 desktop build 的 ctx 同款透传（见
                // session-prompt-input.service.ts 的 `workplaceFingerprint: fingerprint`）。
                // sessionKkv 依赖随 WorkplaceDisplayAssembler 改造收进该类内取值属性（对象装配拍板②），装配入参不再携带。
                const assembleDeps: AssembleWorkplaceDisplayDeps = { workplace: wt, workplaceRootPath: wtRootPath, vfs: toolCtx.vfs, allowedPaths: toolCtx.allowedPaths, layout: options.definition.prompts };
                const assembleOptions: AssembleWorkplaceDisplayOptions = {
                    kkvSessionId: session.kkvScopeSessionId,
                    checkpoint: () => AbortScopeFactory.interruptOf(signal),
                };
                const assembled = await WorkplaceDisplayAssembler.assemble(session.workplaceScopeSessionId, assembleDeps, assembleOptions);
                if (assembled.kind === "cancelled" || assembled.kind === "replaced") {
                    await handleAbort("after_assemble_workplace");
                    break;
                }
                if (assembled.kind === "failed") {
                    // 组装内的已知失败（如路径解析）：交统一失败收尾（FAILED 事件 +
                    // 失败消息落库 + Result.err 交回），不吞成中断。
                    return finishRunFailure(assembled.error);
                }
                const { workplaceDisplay, files, prefixPaths, visiblePaths, fingerprint } = assembled.value;
                if (signal?.aborted) {
                    await handleAbort("after_assemble_workplace");
                    break;
                }

                const prepareRuntime = {
                    sessionId,
                    sessionKkv: this.sessionKkv,
                    vfs: toolCtx.vfs,
                    allowedPaths: toolCtx.allowedPaths,
                    // seenPaths 只吃 full 档（attach 去重 S0）；workplaceSeenPaths 吃全量可见档
                    // （workplace 省略判定）——两者分家是 S0 对齐的关键。
                    seenPaths: prefixPaths,
                    workplaceSeenPaths: visiblePaths,
                    extraInfo: options.definition.prompts.customAttach,
                    now: turnNow,
                    workplaceRootPath: wtRootPath,
                    filetree: turnFiletree,
                    // skillAttach hydrate：`$技能` 首次引用附 SKILL.md 全文。
                    // 用 skills 服务而非 toolCtx.skills——后者在 skill 被 policy
                    // deny（D4）时置空，而显式引用不受工具禁用影响。
                    skills: this.skillManager,
                    projectId,
                };
                const prepared = await CoreContainer.get("promptAssembler").prepare(visible, prepareRuntime);
                if (!prepared.ok) { return finishRunFailure(prepared.error); }
                visible = prepared.value;
                if (signal?.aborted) {
                    await handleAbort("after_prepare_user_messages");
                    break;
                }

                // API 占用增量锚点：本 step 请求的提示词以这批可见消息为尾，usage
                // 回锚时记下末条 seq，读口据此把「此后追加的消息」折成增量估算。
                const stepAnchorSeq = visible.length > 0 ? visible[visible.length - 1]!.seq : undefined;

                // skill load seen 共享（方向 A）：把本请求可见窗口内 `$` 引用过的
                // 技能名回填进 skills 闭包，load 工具据此返回短提示（与 $ 附件
                // 同一可见窗口口径；压缩隐藏后自动重置，下次 load 重新附全文）。
                const skillsSeenCtx = toolCtx.skills;
                if (skillsSeenCtx?.referencedNames != null) {
                    const names = skillsSeenCtx.referencedNames;
                    names.clear();
                    for (const m of visible) {
                        for (const a of m.attachments ?? []) {
                            if (a.action === "skillAttach" && typeof a.skillName === "string" && a.skillName !== "") {
                                names.add(a.skillName);
                            }
                        }
                    }
                }

                const promptRenderCtx = {
                    workplaceDisplay,
                    messages: visible,
                    vfs: toolCtx.vfs,
                    now: turnNow,
                    workplaceRootPath: wtRootPath,
                    filetree: turnFiletree,
                    skillsIndex,
                    // 结构化文件清单（预览侧 workplace 二级卡数据源）：组装顺产直通。
                    workplaceFiles: files,
                    // 组装指纹随 ctx 进压缩评估：只被 token 读口
                    // （记忆键 / 增量分解的按指纹缓存）消费，渲染侧忽略——零行为影响。
                    workplaceFingerprint: fingerprint,
                };
                const promptInputBuilt = await CoreContainer.get("promptBuilder").llmInput(options.definition.prompts, promptRenderCtx, { agentStepIndex: step });
                if (!promptInputBuilt.ok) { return finishRunFailure(promptInputBuilt.error); }
                const promptInput = promptInputBuilt.value;

                if (persistMessages && compactionConditions != null) {
                    const compactionEvaluation: CompactionEvaluationContext = {
                        sessionId,
                        modelContext: { workspaceModelId: options.workspaceModelId, savedModelId: options.savedModelId },
                        promptInput,
                        layout: options.definition.prompts,
                        ctx: promptRenderCtx,
                        // 压缩评估的本地估算必须含 tools 段（与 API 口径可比）；
                        // sessionKkv 不进评估入参（仓储不当参数传）：token-ratio 触发器
                        // 经内部行 sessionKkv 自取，同代同实例，读口照旧命中落库 API 值。
                        tools,
                        // 本 step 开头那次 session.list() 的条数（prepare 覆盖 visible
                        // 之前取的），供 VisibleFloorTrigger 零读取复用。
                        visibleMessageCount,
                    };
                    const evaluated = await compactionConditions!.shouldRequestCompaction(options.session, compactionEvaluation);
                    if (!evaluated.ok) { return finishRunFailure(evaluated.error); }
                    const shouldCompact = evaluated.value;
                    if (signal?.aborted) {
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
                        if (!hiddenDepth.ok) { return finishRunFailure(hiddenDepth.error); }
                        const hideStartDepth = hiddenDepth.value;
                        await compaction.run({ sessionId, hideStartDepth });
                        stepCompactionEmitted = true;
                    }
                }

                const llmInput = promptInput;
                const zones = CoreContainer.get("promptBuilder").zones(options.definition.prompts, {
                    agentStepIndex: step,
                    workplaceDisplay,
                    skillsIndex,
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
                        const interrupt = scope.checkpoint();
                        if (interrupt != null) { requested = interrupt; break; }
                        attempt += 1;
                        attemptEmitted = false;
                        assert(llmMessages.length > 0, "llm request requires at least one message");
                        const chatRequest = new LlmChatRequest({
                            baseUrl: provider.baseUrl,
                            apiKey,
                            vendorModelId: savedModel.vendorModelId,
                            history: llmMessages,
                            system: llmInput.system,
                            tools: tools.length > 0 ? tools : undefined,
                            stream: options.stream,
                            onStream: onStream == null ? undefined : (ev) => { if (VISIBLE_STREAM_EVENT_TYPES.has(ev.type)) { attemptEmitted = true; } onStream(ev); },
                            sampling,
                            thinking,
                            extraBody: provider.bodyParams,
                            extraHeaders: provider.headers,
                        });
                        const inFlight = this.llmProtocolManager.chat(protocol, chatRequest);
                        // 运行被终止时连带掐断这一次尝试；请求自己结束，或被掐断，都从它身上等结果。
                        const detach = scope.onCancel(() => inFlight.abort());
                        try {
                            requested = await inFlight.result;
                        } finally {
                            detach();
                        }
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
                                    await new Promise<void>((resolve) => {
                                        let stopWaiting = () => {};
                                        const timer = setTimeout(() => { stopWaiting(); resolve(); }, delayMs);
                                        stopWaiting = scope.onCancel(() => { clearTimeout(timer); resolve(); });
                                    });
                                }
                                continue;
                            }
                        }
                        break;
                    }
                    // 失败交统一失败收尾；流式时结果从结束事件上取，被取消也带着已输出的内容，存下来之后再退出。
                    if (requested.kind === "failed") { return finishRunFailure(requested.error); }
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
                    if (signal?.aborted || (e instanceof Error && e.name === "AbortError")) {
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
                const aborted = signal?.aborted === true || interrupted;
                if (aborted) {
                    await handleAbort("post_model");
                }

                stepsExecuted += 1;

                let assistantMessageId: string | undefined;
                if (result.blocks.length > 0 && meaningful) {
                    // 落库前先停掉节流定时器、等在途写落地，最终内容以 result.blocks 为准。
                    await streamRow.settle(false);
                    stopStreamingRowOnStop = null;
                    const assistantContent: MessageContent = {
                        blocks: result.blocks.map((block) => {
                            if (block.type === "text") return new TextBlock(block.text, { protocol });
                            if (block.type === "thinking") return new ThinkingBlock(block.text, { protocol, signature: block.signature });
                            if (block.type === "redacted_thinking") return new RedactedThinkingBlock(block.data, { protocol });
                            if (block.type === "tool_use") return new ToolUseBlock(block.id, block.name, block.input, { protocol, signature: block.signature, invalidArguments: block.invalidArguments });
                            return block;
                        }),
                    }
                    // 统计页协议分桶依据：provider 记协议（anthropic/openai/gemini），
                    // 与 saved model 的服务商解耦。
                    const assistantAppendOptions = {
                        provider: protocol,
                        modelName: savedModel.vendorModelId,
                        // 耗时随 usage 一并落库；result.usage 缺失时仅含两个耗时字段，
                        // token 统计仍由 USAGE_NOT_NULL_SQL 把关（缺失行不计入）。
                        usage: { ...result.usage, firstTokenMs, durationMs },
                        extra: result.extra,
                    };
                    // 取消时的半截内容：complete 已插行、不带用量。
                    let finalAppendOptions: MessageAppendOptions = assistantAppendOptions;
                    if (aborted) {
                        finalAppendOptions = {
                            provider: protocol,
                            modelName: savedModel.vendorModelId,
                            extra: result.extra,
                        };
                    }
                    if (streamRow.id != null) {
                        const completed = await session.complete(streamRow.id, { content: assistantContent, ...finalAppendOptions });
                        if (!completed.ok) { return finishRunFailure(completed.error); }
                        if (completed.value) {
                            assistantMessageId = streamRow.id;
                        }
                    }
                    if (assistantMessageId == null) {
                        const appended = await session.append("assistant", assistantContent, finalAppendOptions);
                        if (!appended.ok) { return finishRunFailure(appended.error); }
                        assistantMessageId = appended.value.id;
                    }
                    // 用量账本与写消息分开：消息落库后再记。服务商配置 id 只在这里用
                    // （写入时快照，服务商后续改名/删除不回写历史行）。不落库的会话查不到这条消息，不记。
                    if (persistMessages) {
                        const usageRecorded = await this.usageRecords.record(assistantMessageId, savedModel.providerId);
                        if (!usageRecorded.ok) { return finishRunFailure(usageRecorded.error); }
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
                        const completed = await session.complete(streamRow.id, { content: { blocks: [new TextBlock("（本次生成无内容输出）", { protocol: protocol })] }, extra: result.extra });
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
                        const appended = await session.append("assistant", { blocks: [new TextBlock("（本次生成无内容输出）", { protocol: protocol })] }, { extra: result.extra });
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
                    // chokepoint ①：完成/空回复路径的全部落库已结束，回锚本 step 的
                    // usage（下一步评估与 chip 刷新命中 api 档；见 anchorStepUsage 注释）。
                    lastAnchorSeq = this.anchorStepUsage({persistMessages, sessionId, savedModelId: options.savedModelId, usage: result.usage, anchorSeq: stepAnchorSeq, prevAnchorSeq: lastAnchorSeq});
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

                if (signal?.aborted) {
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
                    runnableCalls.push({ name: tu.name, input: tu.input });
                    outcomes.push(null);
                }

                const parallelResults = await this.toolRunner.runParallel(runnableCalls, toolCtx);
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

                if (vfsMutated && persistMessages && assistantMessageId != null && this.messageCheckpoint != null) {
                    const captured = await this.messageCheckpoint.capture(sessionId, projectId, assistantMessageId);
                    if (!captured.ok) {
                        log.error("checkpoint_capture_failed", {
                            stage: "checkpoint_capture",
                            sessionId,
                            projectId,
                            messageId: assistantMessageId,
                            error: captured.error,
                        });
                        // capture 失败交统一失败收尾（FAILED 事件 / 失败消息落库 / AppError
                        // 分流）；capture 失败恰逢 signal 已中止时由收尾入口的取消优先路由
                        // 按取消处理（与改前冒到主 catch 的 handleAbort("catch_abort") 同款）。
                        return finishRunFailure(captured.error);
                    }
                }

                if (signal?.aborted) {
                    await handleAbort("after_tool_checkpoint");
                    break;
                }
                const appendedResults = await session.append("user", { blocks: toolResults });
                if (!appendedResults.ok) { return finishRunFailure(appendedResults.error); }
                // chokepoint ②：tool_results 落库后回锚本 step 的 usage（锚点与
                // usage 对齐到同一批可见消息——纯追加不失效基线，下一步评估走
                // api 档零计数、锚点后增量由读口覆盖）。
                lastAnchorSeq = this.anchorStepUsage({persistMessages, sessionId, savedModelId: options.savedModelId, usage: result.usage, anchorSeq: stepAnchorSeq, prevAnchorSeq: lastAnchorSeq});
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
            if (signal?.aborted || (e instanceof Error && e.name === "AbortError")) {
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

        // 仅 completed ∧ pick 有值（含合法 0）写缓存；FINISHED 旁路其他一律失效。
        // 写侧落 session KKV（进程内热层 + KKV 双写）：重启后仍读到同一份 API
        // 口径的占用，不再出现「重启前报 API、重启后跌本地估算」的跳表。
        // anchorSeq 沿用本 run 最后一次回锚的锚点（picked 与锚点同源同 step；
        // 终 step usage 缺 promptTokens 而 picked 取自前步时，锚点也是前步的）。
        // persistMessages=false（overlay run）的终值同样不落——锚点口径属持久
        // 会话，与 anchorStepUsage / 失败消息落库同一条豁免，走 else 连旧值失效。
        const picked = LastPromptUsage.pick(rounds);
        if (persistMessages && stopReason === "completed" && picked !== undefined) {
            const usageRecord = {promptTokens: picked, atMs: Date.now(), savedModelId: options.savedModelId, ...(lastAnchorSeq != null ? {anchorSeq: lastAnchorSeq} : {})};
            this.promptTokenUsage.recordUsage(sessionId, usageRecord);
        } else {
            // run 收尾不等 IO：这里刻意保持 fire-and-forget（不 await KKV 删除）。
            void this.promptTokenUsage.invalidate(sessionId);
        }

        return Result.ok({
            stepsExecuted,
            finished,
            stopReason,
            rounds,
        });
    }

    /**
   * 每 step usage 回锚（统计优先口径）：请求完成的 usage 带着精确 promptTokens，落进热层/KKV 后，
   * 下一步的压缩评估与 chip 刷新直接命中 api 档——run 内不再为读数付
   * 本地整串计数。
   *
   * 写入点必须在**本 step 全部消息落库之后**（完成/空回复分支与
   * tool_results 落库后，共两个 chokepoint）：`anchorSeq` 是提示词末条
   * 消息的 seq，必须与 usage 对应**同一批可见消息**——锚点后追加的消息
   * 由读口的增量估算覆盖（纯追加不失效基线），锚定
   * 早了会把已计入基线的消息再算一遍增量。返回值是「本次写入携带的锚点」
   * 镜像，调用点写回 `lastAnchorSeq`；无效 usage / overlay 会话返回 prev
   * 原值（镜像保持上一次写入的锚点）——picked 与锚点出自同一步，不会错位。
   */
    private anchorStepUsage(args: {persistMessages: boolean; sessionId: string; savedModelId?: string; usage?: {promptTokens?: number}; anchorSeq?: number; prevAnchorSeq?: number}): number | undefined {
        // overlay 内存会话（persistMessages=false）的 usage 不落持久层：
        // append 不落库也不触发失效，写进 KKV 会与 overlay 语义错位。
        if (!args.persistMessages) {
            return args.prevAnchorSeq;
        }
        const promptTokens = args.usage?.promptTokens;
        if (typeof promptTokens !== "number" || !Number.isFinite(promptTokens)) {
            return args.prevAnchorSeq;
        }
        const usageRecord = {promptTokens, atMs: Date.now(), savedModelId: args.savedModelId, ...(args.anchorSeq != null ? {anchorSeq: args.anchorSeq} : {})};
        this.promptTokenUsage.recordUsage(args.sessionId, usageRecord);
        return args.anchorSeq;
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
