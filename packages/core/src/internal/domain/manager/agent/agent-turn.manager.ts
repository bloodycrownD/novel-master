/**
 * 一轮聊天运行的完整链路：用户消息落库 → 前奏（解析智能体与模型、三道停止检查点）→ 运行器 → 失败收口，
 * 外加子代理运行的派生（task 工具经接线回调进来）。
 *
 * 服务层的 AgentTurnService 只把三端的发送选项原样交给本管理器；运行生命周期的受理门禁、状态机、写通、
 * 水合不在这里，住 run 单元管理器（sessionRunUnitManager）。
 *
 * 实例状态只有一张在途运行表（会话 id → 在途请求）：读写它的方法都从非事务实例进入，不进事务范围名单。
 *
 * @module internal/domain/manager/agent/agent-turn
 */

import type {Session} from "@/api/model/session/session.js";
import {AbortRegistry} from "@/internal/domain/component/abort/abort-registry.js";
import {AgentDefinitionValidator} from "@/internal/domain/component/agent/agent-definition-validator.js";
import type {AgentDefinition} from "@/api/model/agent/agent-definition.js";
import type {AgentRunResult} from "@/api/model/agent/agent-run-result.js";
import {BUILTIN_TOOL_NAMES} from "@/internal/domain/model/tool/tool.js";
import type {RunChildAgentOptions, TaskRunWiring} from "@/internal/domain/model/tool/tool-context.js";
import {AppError, AppErrorOps} from "@/api/common/errors/app-error.js";
import {InFlightRequest} from "@/api/common/cancel/in-flight-request.js";
import type {CoreMessageKey} from "@/api/common/i18n/keys.js";
import {Completed} from "@/api/common/errors/outcome.js";
import {Result} from "@/api/common/errors/result.js";
import {TextBlocks} from "@/api/model/message/text-blocks.js";
import {NovelMasterChatMessage} from "@/api/model/message/message.js";
import {EVENT_AGENT_RUN_FAILED, EVENT_AGENT_RUN_FINISHED} from "@/api/model/events/event-types.js";
import type {AnnotateDraft} from "@/api/model/chat/annotate-draft.schema.js";
import type {ComposerDraftTokenRange} from "@/api/model/chat/composer-draft.schema.js";
import {AttachmentXmlCodec} from "@/internal/domain/component/chat/attachment/attachment-xml-codec.js";
import {AttachmentScanner} from "@/internal/domain/component/chat/attachment/attachment-scanner.js";
import {ChatAgentSession} from "@/internal/domain/manager/agent/chat-agent-session.manager.js";
import {DEFAULT_AGENT_MAX_STEPS} from "@/internal/domain/model/agent/agent-run-max-steps.js";
import type {RunAgentTurnOptions} from "@/api/model/agent/run-agent-turn-options.js";
import {LogFactory} from "@/api/common/log/log-factory.js";
import {BaseManager} from "@/internal/domain/manager/common/base.manager.js";

const log = LogFactory.create("agent.turn");

/** 子代理模型解析结果（`task` 工具解析子 agent 模型的返回形状）。 */
type ChildModelIds = {
    readonly savedModelId: string;
    readonly workspaceModelId: string;
};


/** 一次运行在这份代码里的停止状态：一个布尔，加上当前握着的内层请求（步循环）。 */
interface TurnStop {
    isStopped(): boolean;
    /** 握住一个内层请求：本侧已停就立刻按下它；它落定前本侧被停，就按下它。 */
    hold<T>(request: InFlightRequest<T>): InFlightRequest<T>;
}

// nm-style: keep-public — 主运行与子运行各建一份停止状态，逻辑相同；内联会把两处各撑出十行。
function createTurnStop(): { stop: TurnStop; abort(): void } {
    let stopped = false;
    let inner: InFlightRequest<unknown> | null = null;
    return {
        stop: {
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
        },
        abort: () => { stopped = true; inner?.abort(); },
    };
}

/** 前奏停止检查点：这次运行已被按停 → 合成 cancelled 结果，否则 undefined（主 run 与子 run 前奏检查点共用）。 */
// nm-style: keep-public — 主运行与子运行的前奏检查点共用；内联成三元会超过 160 列，且每次命中要新建结果对象。
const preludeAbortResult = (stopped: boolean): AgentRunResult | undefined => (stopped ? syntheticCancelledResult() : undefined);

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

/** 0-based 字符偏移 → 1-based 行列；用于批注行号补算。 */
// nm-style: keep-bare: §8.2 C 组负责人裁决的模块级导出形态（纯 helper / impl 工厂），core api 层先例同款（create-kkv-service.ts 的 export function createKkvService）。
function offsetToSourceLineCol(sourceText: string, offset: number): { readonly line: number; readonly col: number } {
    let line = 1;
    let col = 1;
    for (let i = 0; i < offset; i++) {
        const ch = sourceText[i]!;
        if (ch === "\r") {
            if (sourceText[i + 1] === "\n") {
                i++;
            }
            line++;
            col = 1;
        } else if (ch === "\n") {
            line++;
            col = 1;
        } else {
            col++;
        }
    }
    return {line, col};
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

/**
 * 「检查点命中」的合成 cancelled 结果（主 run 的 ⓪/①/② 与子 run 的两道共用）。
 *
 * 与 runner 内部 `loop_start` 取消路径同款形状：stepsExecuted=0、无 rounds。
 * 每次调用都新建对象——结果会被调用方与 task 工具回流逻辑读，共享实例没有
 * 好处却多一处可变状态。
 */
// nm-style: keep-public — 合成取消结果的唯一构造点，头注释说明它为何每次新建对象。
// nm-style: keep-bare: §8.2 C 组负责人裁决的模块级导出形态（纯 helper / impl 工厂），core api 层先例同款（create-kkv-service.ts 的 export function createKkvService）。
function syntheticCancelledResult(): AgentRunResult {
    return {
        stepsExecuted: 0,
        finished: false,
        stopReason: "cancelled",
        rounds: [],
    };
}

export class AgentTurnManager extends BaseManager {
    protected readonly row = "agentTurnManager";

    // —— 依赖取值属性：条目与行在用的时候才经容器取 ——
    private get sessionRepository() { return this.container.get("sessionRepository"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get sessionRuntimeService() { return this.container.get("sessionRuntimeService"); }
    private get messageRuntimeService() { return this.container.get("messageRuntimeService"); }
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
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get sessionRunUnitManager() { return this.container.get("sessionRunUnitManager"); }

    /** 在途运行登记表，按会话 id 记；主运行与子运行记在同一张表上。 */
    private readonly activeRuns = new AbortRegistry();

    /** 该会话当前是否登记着在途运行（服务层的占用判定与受理门禁经它读）。 */
    isRunActive(sessionId: string): boolean {
        return this.activeRuns.has(sessionId);
    }

    /** 中断该会话的在途运行：按下它的停止按钮，运行在下一个检查点自己停下；未登记时什么都不做。 */
    async abortRun(sessionId: string): Promise<Result<void, AppError>> {
        this.activeRuns.abort(sessionId);
        return Result.ok(undefined);
    }

    private safePublish(type: string, payload: Record<string, unknown>): void {
    try {
        this.eventBus?.publish(type, payload);
    } catch (err) {
        log.error("prelude_terminal_publish_failed", {
            type,
            error: err,
        });
    }
    }

    private publishPreludeRunFinished(session: Session): void {
    this.safePublish(EVENT_AGENT_RUN_FINISHED, {
        sessionId: session.id,
        projectId: session.projectId,
        runId: "",
        stopReason: "cancelled",
        vfsMutated: false,
    });
    }

    private subscribeQuietly(type: string, handler: (payload: unknown) => void): {
        unsubscribe: () => void
    } {
    try {
        const sub = this.eventBus?.subscribe(type, handler);
        if (sub == null) {
            return {
                unsubscribe: () => {
                }
            };
        }
        // 老 mock 的 subscribe 返回裸退订函数，按 SimpleEventBus 契约取 unsubscribe。
        const unsubscribe = typeof sub === "function" ? (sub as () => void) : sub.unsubscribe;
        return {
            unsubscribe: () => {
                try {
                    unsubscribe.call(sub);
                } catch {
                    // 退订失败无可挽回，也不值得为它抛——run 已经在收尾了
                }
            },
        };
    } catch {
        return {
            unsubscribe: () => {
            }
        };
    }
    }

    // nm-style: keep-public — task 接线闭包调用的子运行派生：承载中止登记的登记 / 反注册生命周期（try / finally），内联会把闭包撑成两百行。
    private async runChildAgent(args: RunChildAgentArgs): Promise<Result<AgentRunResult, AppError>> {
    const {parentSessionId, def, agentId, childSessionId, opts} = args;
    const foundChild = await this.sessionRepository.queryById(childSessionId, { deleted: false });
    if (!foundChild.ok) {
        return Result.err(foundChild.error);
    }
    if (foundChild.value == null) {
        return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${childSessionId}`, kind: "session", id: childSessionId }));
    }
    const childSession = foundChild.value;

    // 子运行的停止状态：task 工具句柄被按停（单个调用被中止）时一并停下；父运行停止经工具批、task 请求一路传到这里。
    const {stop, abort} = createTurnStop();
    const handle = { abort };
    opts.signal.addEventListener("abort", abort, { once: true });

    /**
     * 子 run 的前奏检查点（主 run 的同款，判据是子运行的停止信号有没有被按下）。
     *
     * 与主 run 的差别只有一处：**没有**「用户消息已落库 / 未落库」之分——子 run
     * 唯一的落库动作是 `session.append(prompt)`，它排在两道检查点**之后**，所以
     * 两道命中时子会话里连 task prompt 都还没写，语义比主 run ①②更接近主 run ⓪
     * （「这次派发根本没发生」）。这也正是它们必须**早于** append 的原因。
     */

    // 登记从「所有前奏 IO 之前」起就纳入 try / finally：中间任何一个 await 抛错，finally 都会把这条登记摘掉，不留孤儿作用域。
    try {
        // 同一子会话同一时刻只允许一条在途运行（典型是同一步里两个 task 并发续用同一个子会话），一成一败。
        // 抢位置排在下面的 `session.append(prompt)` **之前**：失败的一方提前返回时，子会话里连 task prompt 都还没写。
        // nm-style: keep-branch — 抢占失败的返回必须早于后面整段 try/finally（登记的生命周期），改成肯定条件会把整个子运行缩进一层。
        if (!this.activeRuns.tryRegister(childSessionId, handle)) {
            // 沿 `Result.err` 交回，task 工具按 `!ok` 转给模型（child_session_busy 可重试）。
            return Result.err(new AppError("TOOL_FAILED", {toolName: "task", descriptor: {key: "error.agent.child_session_busy", params: {child_session_id: childSessionId}}}));
        }

        // 子检查点①：register 之后、下一条慢读取 `sessions.updateByParams` 之前。
        //
        // 为什么要先发事件再返回：子会话页的 in-flight 计数、
        // 停止按钮状态、只读态都靠事件收口，不发 = 子会话页永久卡在「运行中」。
        const childPreUpdateCancelled = preludeAbortResult(stop.isStopped());
        if (childPreUpdateCancelled != null) {
            this.publishPreludeRunFinished(childSession);
            return Result.ok(childPreUpdateCancelled);
        }

        // ChatAgentSession 的消息落子 session（独立历史）；工作区归属指向父 session
        // （子 agent 在父 session 工作区工作，规则评估按父工作区）；KKV 归属走默认值
        // =自身（file_cache 存子 session 自己的 KKV，仅缓存隔离）。
        const chatSession = new ChatAgentSession(childSessionId, parentSessionId);

        // 消息落库按子会话行解析模型，行上没有智能体会报未配置；建子会话时只落了会话行。
        // 绑的是 task 点名的智能体（文件 id）和 resolveChildModelId 算出的模型；续用时同一子会话以这次为准。
        const bound = await this.sessionRuntimeService.updateByParams({ id: childSessionId, agentId, modelId: opts.savedModelId });
        if (!bound.ok) return Result.err(bound.error);

        // 子检查点②：`sessions.updateByParams` 之后、`session.append(prompt)` 之前。
        // 与①同款：命中即发 FINISHED('') 再返回合成 cancelled；此时子会话里连 task prompt 都还没写。
        const childPreAppendCancelled = preludeAbortResult(stop.isStopped());
        if (childPreAppendCancelled != null) {
            this.publishPreludeRunFinished(childSession);
            return Result.ok(childPreAppendCancelled);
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
            // 沿 Result 交回 task 工具，经 ToolRunner.call 的 normalizeToolFailure 同一
            // 出口收编（与改前异常通道同口），finally 反注册照跑。
            if (!appended.ok) return Result.err(appended.error);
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
                if (!AppErrorOps.is(pref.error, "PREFERENCES_INVALID_VALUE")) return Result.err(pref.error);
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
        const childResult = await InFlightRequest.completedValue(stop.hold(runner.run(childRunInput)));
        // 子 run 已知失败沿 Result 交回 task 工具：经 ToolRunner.call 的
        // normalizeToolFailure 同一出口收编（TOOL_* 直通判定相同）——与改前
        // 「reject 穿 task 工具被 call 的 catch 收编」最终 outcome 逐字相同
        // （error-channel-debt D-3）；finally 反注册两形态都照跑，孙代理递归同理逐层透传。
        if (!childResult.ok) return Result.err(childResult.error);
        return Result.ok(childResult.value);
    } finally {
        opts.signal.removeEventListener("abort", abort);
        // 只摘自己那一条：抢位置失败的一方不删赢家的登记。
        this.activeRuns.unregister(childSessionId, handle);
    }
    }

    run(sessionId: string, userContent: string, options?: RunAgentTurnOptions): InFlightRequest<Result<AgentRunResult, AppError>> {
        const {stop, abort} = createTurnStop();
        const request: InFlightRequest<Result<AgentRunResult, AppError>> = {
            result: Promise.resolve().then(async () => {
                try {
                    return new Completed(await this.runTurn(sessionId, userContent, options, stop));
                } finally {
                    this.activeRuns.unregister(sessionId, request);
                }
            }),
            abort,
        };
        // 登记排在任何慢操作之前：发送期间的停止不会丢。
        this.activeRuns.register(sessionId, request);
        return request;
    }

    private async runTurn(sessionId: string, userContent: string, options: RunAgentTurnOptions | undefined, stop: TurnStop): Promise<Result<AgentRunResult, AppError>> {
    const found = await this.sessionRepository.queryById(sessionId, { deleted: false });
    if (!found.ok) {
        return Result.err(found.error);
    }
    if (found.value == null) {
        return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${sessionId}`, kind: "session", id: sessionId }));
    }
    const session = found.value;
    this.sessionRunUnitManager.recordStartingRunState(session);
        let stage = "start";
        /**
         * runner 是否已起步（`await runner.run(...)` 紧前置真）。
         *
         * 用途：区分「前奏期失败」与「runner 期失败」——只有后者才调
         * {@link RunAgentTurnOptions.onRunFailed}（它的语义是 runner 期失败的前奏
         * 快照）。**不**用于判断要不要补发 FAILED，见下面的 `runnerEmittedTerminal`。
         *
         * 声明在收口 try **之外**——catch 与 finally 都要读它。
         */
        let runnerEntered = false;
        /**
         * 本次 run 期间 core 是否已发过**真实 runId** 的终态事件（FINISHED/FAILED）。
         *
         * 这是 catch 里「要不要补发 FAILED(runId:'')」的**唯一**判据，比 spec 的
         * `!runnerEntered` 守卫更强一档：`runnerEntered=true` 与「STARTED 真的发出去了」
         * 之间还夹着一小段 runner 自身的前置 IO（`savedModels.findById` / preferences 读）。
         * 那段抛错时 STARTED 与 FAILED 都还没发，若只看 `runnerEntered` 就会一个终态都不发
         * ——refcount 永久泄漏换个位置复发。
         *
         * 判据用「有没有发过」而不是「有没有发 STARTED」：STARTED 与终态在
         * agent-runner 内部是同生共死的（主 try 的 catch 必发 FAILED），而
         * FINISHED 分支后半段（token 缓存落库）若抛错也属于「已发过 FINISHED，
         * 不该再补 FAILED」。
         *
         * 订阅只在本 run 的 runner 调用窗口内存在，且按 sessionId 过滤（子 run 的
         * 终态带 childSessionId，不会误判为父 run 的）；事件总线同步分发，读到的
         * 永远是本 run 窗口内的事实。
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
        /**
         * 已解析的 savedModelId 镜像（供 catch 的 onRunFailed 入参，见 resolve 处的注释）。
         */
        let failureModelId: string | undefined;
        const stream = options?.stream !== false;
        const trimmed = userContent.trim();
        const annotateDrafts = options?.annotateDrafts ?? [];
        const hasAnnotateDrafts = annotateDrafts.length > 0;
        // 有批注草稿时本轮禁止空续跑 re-append（prepare 不得删末条）
        const allowResumeWithoutInput = options?.allowResumeWithoutInput === true && !hasAnnotateDrafts;

        // 入参清洗：误传的 user_ops 预览一律丢弃，只保留 attach（workplace 为历史只读兼容，新数据不再产生）
        const composerAttachOnly = (options?.attachments ?? []).filter((a) => a.source === "attach");

        /**
         * 已知失败的统一收尾（自收口 catch 提取；主 catch 与 try 内 return 共用，
         * 同步函数无 await）。原文语义逐字保留：
         *
         * 判据一（终态补发，看 `runnerEmittedTerminal`）：core 全程没发过真实 runId
         * 的终态——前奏抛错、或 runner 自身的前置 IO 在 STARTED 之前就炸了
         * （STARTED 下移后新开的那一小段窗口）——都补发 FAILED(runId:'')
         * 让双端走既有收口链路（composer 解锁 / 错误提示 / refcount 收敛）。
         * 反之 agent-runner 主 try 的 catch 已发过一条**真实 runId** 的 FAILED，
         * 此处绝不补发——否则同一次失败出两条 FAILED、双端双弹 toast。
         *
         * 判据二（onRunFailed，看 `runnerEntered`）：只有已经踏进 runner.run 的失败
         * 才回调。前奏失败时 savedModelId 等快照字段尚未解析完毕，语义不成立，
         * 保持既有行为（不调）。注意这一条与判据一是**正交**的——runner 前置 IO
         * 抛错属于「已进 runner 但无终态」，它要补 FAILED('') 且不调 onRunFailed。
         *
         * 终态事件恰好一条：补发 FAILED('') 只在 core 全程没发过真实终态时发生。
         */
        const finishTurnFailure = (error: unknown): Result<AgentRunResult, AppError> => {
            if (!runnerEmittedTerminal) {
                this.safePublish(EVENT_AGENT_RUN_FAILED, {
                    sessionId: session.id,
                    projectId: session.projectId,
                    runId: "",
                    error: error instanceof Error ? error.message : String(error),
                });
            }
            if (runnerEntered) {
                options?.onRunFailed?.({stage, error, session, savedModelId: failureModelId ?? "", stream});
            }
            // 已知失败沿 Result 交回（四期门⑦）；未知异常保持 throw（转码矩阵「未知 throw」行）。
            if (error instanceof AppError) {
                return Result.err(error);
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
        // 重复同一段 publish 逻辑，双发风险反而更高（两处都要写 runnerEntered 守卫，
        // 漏一处就双发）。合到一个 catch 后，`!runnerEntered` 成为**唯一**的补发
        // 判据——不变式「抛错 ⇒ 恰好一条 FAILED」在结构上就只剩一个出口。
        // 行为与 spec 的两段式等价：前奏抛错不发 onRunFailed、runner 期抛错发
        // onRunFailed 且不补发 FAILED('')。子 run 侧（runChildAgent）有同款包装。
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
            const entryCancelled = preludeAbortResult(stop.isStopped());
            if (entryCancelled != null) {
                this.publishPreludeRunFinished(session);
                return Result.ok(entryCancelled);
            }

            stage = "resolve-agent";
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

            const hasInput = trimmed !== "" || composerAttachOnly.length > 0 || hasAnnotateDrafts;

            if (!hasInput && !allowResumeWithoutInput) {
                // nm-throw: keep — 喂本函数 catch 的统一收口漏斗（总纲 §五例外 7a，FAILED('') 补发依赖）。
                throw new AppError("AGENT_MESSAGE_EMPTY");
            }
            if (!hasInput && allowResumeWithoutInput) {
                stage = "resume-check-last-message";
                // 只判末条角色：tail(1) 降序单行读（含 hidden，与全量末条同义）。不用全量
                // 全表读——含 hidden 整表解压，压缩会话上秒级。
                const tailRead = await this.messageRuntimeService.queryByParams({ sessionId: session.id, limit: 1, descending: true });
                // p26 门⑦边界登记（总纲 §五例外 7a）：throw 喂本函数 catch 的统一收口漏斗
                // （前奏期唯一终态事件出口）——直接改 return Result.err 会跳过 catch 的
                // FAILED('') 补发，双端 composer 解锁链断；走漏斗才保终态事件语义。
                // nm-throw: keep — 同上漏斗（p26 门⑦边界登记）。
                if (!tailRead.ok) throw tailRead.error;
                const tail = tailRead.value;
                // WHY: only resume on trailing user turn to avoid consecutive assistant runs.
                if (tail[0]?.role !== "user") {
                    // nm-throw: keep — 同上漏斗。
                    throw new AppError("AGENT_MESSAGE_EMPTY");
                }
            }

            stage = "resolve-agent";
            const modelResolved = await this.agentResolveManager.resolveApplicationModelIdForRun(session);
            // nm-throw: keep — 同上漏斗。
            // nm-style: keep-branch — 同上：只把错交还给收口漏斗。
            if (!modelResolved.ok) throw modelResolved.error;
            const {savedModelId, workspaceModelId} = modelResolved.value;
            // 镜像到 try 之外的变量：catch 块要把它当 onRunFailed 的入参，而它声明在
            // try 内、与 catch 不同作用域。catch 只在 runnerEntered 为真时才读它，
            // 那时该值必然已赋值（`` ?? "" `` 是纯类型兜底，不可达）。
            failureModelId = savedModelId;

            await options?.onAfterResolveModel?.({
                session,
                definition,
                savedModelId,
                workspaceModelId,
                stream,
            });

            // Scan typed @path / $skill into attach; dedupe with chips; keep tokens in body text.
            // D9：确认胶囊区间先掩码成等长空白再全量扫描——区间内触发符（`$A$B` /
            // `@path$技能`）不再污染/重复扫描；区间结果由发送侧预扫后经 attachments
            // 传入（composerAttachOnly 在合并时位于 existing 位 = 区间结果优先）。
            const excludedScanRanges = options?.excludedScanRanges ?? [];
            const clampedScanRanges: ComposerDraftTokenRange[] = [];
            for (const range of excludedScanRanges) {
                if (!Number.isInteger(range.start) || !Number.isInteger(range.end)) {
                    continue;
                }
                const start = Math.max(0, range.start);
                const end = Math.min(trimmed.length, range.end);
                if (start < end) {
                    clampedScanRanges.push({start, end});
                }
            }
            clampedScanRanges.sort((a, b) => a.start - b.start || a.end - b.end);
            const disjointScanRanges: ComposerDraftTokenRange[] = [];
            let coveredUntil = 0;
            for (const range of clampedScanRanges) {
                if (range.start >= coveredUntil) {
                    disjointScanRanges.push(range);
                    coveredUntil = range.end;
                }
            }
            let scanText = trimmed;
            if (disjointScanRanges.length > 0) {
                let masked = "";
                let cursor = 0;
                for (const range of disjointScanRanges) {
                    masked += trimmed.slice(cursor, range.start);
                    masked += " ".repeat(range.end - range.start);
                    cursor = range.end;
                }
                scanText = masked + trimmed.slice(cursor);
            }
            const withAtPaths = AttachmentScanner.mergeScannedAtPaths(scanText, composerAttachOnly);
            const scannedComposer = AttachmentScanner.mergeScannedSkills(scanText, withAtPaths);

            let checkpointAnchorMessageId: string | undefined;

            // annotate：concat 追加（禁止 mergeAttachmentsByPath / path 去重，以免同 path 丢条）
            // 上游划词创建草稿时只传了 renderStart/renderEnd，没填 startLine/endLine，
            // 这里在落库前用 VFS 读源文本 + originalText 反查，补上精确行号
            // 给模型读附件时多一个「第 N 行」的位置提示；匹配不到或读盘失败就静默跳过。
            const annotateVfs = this.vfsManager;
            const annotatePending = annotateDrafts.map(async (draft) => {
                if (draft.startLine != null && draft.endLine != null) {
                    return AttachmentXmlCodec.encodeAnnotateAttachment(draft);
                }
                let sourceText: string | undefined;
                const source = await annotateVfs.read(draft.path);
                if (source.ok) {
                    sourceText = source.value.content;
                }
                // 文件不存在 / 权限 / 伪 path 等：拿不到源文本就跳过行号补算
                if (typeof sourceText !== "string" || sourceText.length === 0) {
                    return AttachmentXmlCodec.encodeAnnotateAttachment(draft);
                }
                const needle = draft.originalText.replace(/\u00a0/g, " ");
                if (needle.length === 0) {
                    return AttachmentXmlCodec.encodeAnnotateAttachment(draft);
                }
                let at = sourceText.indexOf(needle);
                let matchLen = needle.length;
                let haystack = sourceText;
                if (at < 0) {
                    const normSource = sourceText.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
                    const normNeedle = needle.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
                    at = normSource.indexOf(normNeedle);
                    if (at < 0) {
                        return AttachmentXmlCodec.encodeAnnotateAttachment(draft);
                    }
                    matchLen = normNeedle.length;
                    haystack = normSource;
                }
                const start = offsetToSourceLineCol(haystack, at);
                const end = offsetToSourceLineCol(haystack, at + matchLen - 1);
                const enriched: AnnotateDraft = {
                    ...draft,
                    startLine: start.line,
                    endLine: end.line,
                    startCol: start.col,
                    endCol: end.col,
                };
                return AttachmentXmlCodec.encodeAnnotateAttachment(enriched);
            });
            const annotateAttachments = await Promise.all(annotatePending);

            // 新 append：scannedComposer ∪ annotate 直 concat（禁 path 去重）
            const mergedAttachments = [...scannedComposer, ...annotateAttachments];

            const shouldAppendNewUser = trimmed !== "" || scannedComposer.length > 0 || hasAnnotateDrafts;

            // 每条新 user 消息都写 baseline checkpoint，确保后续步骤失败时 undo_send 仍有可回滚点；若仅在 user_ops
            // 附件非空时才 capture，普通纯文本 chat 路径无 baseline，undo_send 时 targetTree 空 → 删光工作区。
            if (shouldAppendNewUser) {
                stage = "append-user-message";
                const userMessage = NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText(trimmed)).attachments(mergedAttachments).build();
                const appended = await this.messageRuntimeService.append(session.id, userMessage);
                if (!appended.ok) {
                    return finishTurnFailure(appended.error);
                }
                checkpointAnchorMessageId = appended.value.id;
                await options?.onUserMessageAppended?.();

                // 快照只挂在消息行的截断点上：拍失败就把刚追加的消息删掉，不留一条没有回滚点的 user 消息。
                // 删失败只告警、仍上报原始失败。
                stage = "capture-baseline-checkpoint";
                const captured = await this.messageCheckpointManager.capture(session.id, session.projectId, checkpointAnchorMessageId).catch((error: unknown) => Result.err(new AppError("INFRA_UNEXPECTED_ERROR", {}, { cause: error })));
                if (!captured.ok) {
                    const removed = await this.messageRuntimeService.delete(checkpointAnchorMessageId).catch((error: unknown) => Result.err(error));
                    if (!removed.ok) {
                        log.warn("baseline checkpoint 失败后删除刚追加的 user 消息也失败（会话里留下一条无回滚点的消息）", { sessionId: session.id, messageId: checkpointAnchorMessageId, error: removed.error });
                    }
                    return finishTurnFailure(captured.error);
                }
            }

            // 检查点①：append+capture 已完成（用户消息已落库）——此后的停止不再需要
            // 跑完剩余前奏（校验 / task 接线）才兑现。
            const afterAppendCancelled = preludeAbortResult(stop.isStopped());
            if (afterAppendCancelled != null) {
                // 同检查点②：先发 FINISHED('') 再返回合成 cancelled。
                // 此处用户消息已落库，但本次 run 没跑过任何 step，delta 一条都没有——
                // desktop 侧靠「runId==='' 强制全量 reload」把这条消息捞回面板。
                this.publishPreludeRunFinished(session);
                return Result.ok(afterAppendCancelled);
            }

            stage = "validate-agent-definition";
            // agent 定义保存校验的 policy 名单 = 内置名单（静态常量，与注册序一致）。
            const validation = await AgentDefinitionValidator.validate(definition, new Set(BUILTIN_TOOL_NAMES));
            if (!validation.ok) {
                // 前奏期校验已知失败（四期门⑦沿 Result 到达）：终态记账与下方 catch 同款。
                this.safePublish(EVENT_AGENT_RUN_FAILED, {
                    sessionId: session.id,
                    projectId: session.projectId,
                    runId: "",
                    error: validation.error instanceof Error ? validation.error.message : String(validation.error),
                });
                return Result.err(validation.error);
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
                runChildAgent: async (def: AgentDefinition, agentId: string, childSessionId: string, opts: RunChildAgentOptions): Promise<Result<AgentRunResult, AppError>> => {
                    return this.runChildAgent({parentSessionId: session.id, def, agentId, childSessionId, opts});
                },
                depth: 0,
            };
            // runner 取内部行 agentRunner（构造参数整改：构造函数清空，登记表托管）；每 run
            // 数据（session / taskWiring）与对话轨/事件轨差异布尔都收进 run 的参数
            //（主 agent run 走压缩编排 → true）。
            const runner = this.agentRunner;

            // 检查点②：runner 起步前的最后一道——校验这段尾部也有秒级窗口（大会话），
            // 命中即在此收尾（零清理负担）。
            const preRunnerCancelled = preludeAbortResult(stop.isStopped());
            if (preRunnerCancelled != null) {
                // 先发 FINISHED('') 再返回合成 cancelled——双端据此收口。顺序不能反：事件同步分发，返回前事件必须已落到订阅方。
                this.publishPreludeRunFinished(session);
                return Result.ok(preRunnerCancelled);
            }


            stage = "runner.run";
            const maxSteps = definition.runtime?.maxSteps ?? DEFAULT_AGENT_MAX_STEPS;
            // 终态观测窗：只覆盖 runner.run 调用期间。装上之后 core 发出的任何本 session
            // 真实终态事件都会把 runnerEmittedTerminal 置真，catch 据此决定补不补
            // FAILED('')（细因见该变量的声明注释）。subscribe 本身也走空安全——CLI /
            // 老 mock 的 this.eventBus 是占位对象，观测窗装不上只是「看不到终态」，
            // 退化成「可能多补一条 FAILED('')」，绝不会把 run 本身带崩。
            const offTerminalWatch = this.subscribeQuietly(EVENT_AGENT_RUN_FINISHED, markRunnerTerminal);
            const offFailedWatch = this.subscribeQuietly(EVENT_AGENT_RUN_FAILED, markRunnerTerminal);
            // 紧前置真：置真之后的失败才调 onRunFailed（见该变量声明）。
            runnerEntered = true;
            let result: AgentRunResult;
            try {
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
                    onStream: options?.onStream
                };
                const runResult = await InFlightRequest.completedValue(stop.hold(runner.run(runInput)));
                // runner 已知失败沿返回值到达（五期门⑦）：交统一失败收尾 finishTurnFailure——
                // runnerEmittedTerminal 已因 runner 内发过终态置真（不会重复补 FAILED('')），
                // 判据二 onRunFailed 与 AppError→Result.err 分流照旧。
                if (!runResult.ok) return finishTurnFailure(runResult.error);
                result = runResult.value;
            } finally {
                // 同步分发下这里退订不会漏事件；退订后 runnerEmittedTerminal 冻结为本 run 的事实。
                offTerminalWatch.unsubscribe();
                offFailedWatch.unsubscribe();
            }
            return Result.ok(result);
        } catch (error) {
            // 收口 catch 瘦身：失败收尾（终态补发判定 / onRunFailed / AppError 分流）
            // 已提取为上方 finishTurnFailure，判据一/判据二原文语义随闭包保留；
            // 未知异常在其末尾按转码矩阵保持 throw。
            return finishTurnFailure(error);
        }
    }
}
