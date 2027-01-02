/**
 * 一轮聊天运行的完整链路：用户消息落库 → 前奏（解析智能体与模型、三道停止检查点）→ 运行器 → 失败收口，
 * 外加子代理运行的派生（task 工具经接线回调进来）。
 *
 * 服务层的 AgentTurnService 只把三端的发送选项原样交给本管理器。受理门禁、起跑/收尾都住
 * 这里的单张内存登记表：每个会话一个条目，记在途请求句柄（子运行同样只登记在途请求）。
 * 运行状态不落持久层，重启后一律视为停止态。
 *
 * 实例状态只有一张在途运行表（会话 id → 条目）：读写它的方法都从非事务实例进入，不进事务范围名单。
 *
 * @module internal/domain/manager/agent/agent-turn
 */

import type {AgentDefinition} from "@/api/model/agent/agent-definition.js";
import type {RunChildAgentOptions, TaskRunWiring} from "@/internal/domain/model/tool/tool-context.js";
import {AppError, AppErrorOps} from "@/api/common/errors/app-error.js";
import {Cancelled, Completed, Failed, type Outcome} from "@/api/common/errors/outcome.js";
import type {InFlightRequest} from "@/api/common/cancel/in-flight-request.js";
import type {CoreMessageKey} from "@/api/common/i18n/keys.js";
import {Result} from "@/api/common/errors/result.js";
import {TextBlock} from "@/api/model/message/content-block.js";
import {NovelMasterChatMessage} from "@/api/model/message/message.js";
import {
    EVENT_AGENT_RUN_FAILED,
    EVENT_AGENT_RUN_FINISHED,
    PreludeRunFinishedEvent,
    TurnRunFailedEvent,
} from "@/api/model/events/event-types.js";
import type {AgentRunResult} from "@/api/model/agent/agent-run-result.js";
import {DEFAULT_AGENT_MAX_STEPS} from "@/internal/domain/model/agent/agent-run-max-steps.js";
import type {UserInput} from "@/api/model/agent/user-input.js";
import {LogFactory} from "@/api/common/log/log-factory.js";
import {BaseManager} from "@/internal/domain/manager/common/base.manager.js";

const log = LogFactory.create("agent.turn");


/** 子运行派生的入参（task 接线闭包递进来）。 */
interface RunChildAgentArgs {
    readonly def: AgentDefinition;
    /** task 点名的智能体的文件 id：子会话行按它绑定（定义清单那一行上取，不是展示名）。 */
    readonly agentId: string;
    readonly childSessionId: string;
    readonly opts: RunChildAgentOptions;
}

/**
 * 子代理模型 pin 解析（域校验）：子 pin → 父级 savedModelId → 失败 Result。
 *
 * 不走 workspace fallback；主 / 子两个装配点共用同一条校验，error key 由调用点给。
 * 闭包调用点按边界转 `throw`（`task` 工具的 run 是抛错边界）。
 */
// nm-style: keep-public — 子代理模型 pin 的域校验规则，有自己的名字和含义（nm-tmp-rule 3.2）；返回 Result，调用点在接线的闭包里。
// nm-style: keep-bare: §8.2 C 组负责人裁决的模块级导出形态（纯 helper / impl 工厂），core api 层先例同款（create-kkv-service.ts 的 export function createKkvService）。
function resolveChildModel(def: AgentDefinition, fallbackModelId: string, missingKey: CoreMessageKey): Result<string, AppError<"AGENT_MODEL_NOT_SET">> {
    const savedModelId = def.model ?? fallbackModelId;
    if (savedModelId == null || savedModelId === "") {
        // missingKey（subagent/grandchild_model_missing）走 descriptor 通道接管 messageKey，码表文案模板保持既有。
        return Result.err(new AppError("AGENT_MODEL_NOT_SET", {descriptor: {key: missingKey}}));
    }
    return Result.ok(savedModelId);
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
    private get agentRunner() { return this.container.get("agentRunner"); }
    private get sessionRunRepository() { return this.container.get("sessionRunRepository"); }
    /** 查询该会话登记着的在途运行，没有就交回 null：「在不在途」由调用方自己判，要等结果的从这里拿 `result`。 */
    queryRun(sessionId: string): InFlightRequest<AgentRunResult> | null {
        return this.sessionRunRepository.queryRunById(sessionId);
    }

    /** 中断该会话的在途运行：按下它的停止按钮，运行在下一个检查点自己停下；未登记时什么都不做。 */
    cancelRun(sessionId: string): void {
        this.sessionRunRepository.queryRunById(sessionId)?.abort();
    }

    // nm-style: keep-public — task 接线闭包握住的子运行在途请求：承载登记 / 反注册生命周期（try / finally）与一百多行前奏，内联会把闭包撑成两百行。
    runChildAgent(args: RunChildAgentArgs): InFlightRequest<AgentRunResult> {
        const {def, agentId, childSessionId, opts} = args;
        const controller = new AbortController();
        // 占位排在任何慢操作之前：同一子会话同一时刻只允许一条在途运行；派发期间的按停（父运行级联、子会话屏幕的停止）不会丢。
        const busy = this.sessionRunRepository.queryRunById(childSessionId) != null;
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
                            .content(TextBlock.fromText(opts.prompt ?? ""))
                            // fileAttachment 预算内物化的附件（spec G5）：与主会话附件同链路——
                            // `content:null` 落库、view-time hydrate、alreadyReferenced 去重都复用既有
                            // prepare 链，子代理开箱即得全文，省掉自己 read 一遍。
                            .attachments(opts.attachments)
                            .build();
                        const appended = await this.messageManager.append(childSessionId, childMessage);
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
                    // 只是显示方式，读失败（坏值或读口报错）一律回退默认流式并记日志，不炸 run。
                    let childStream = true;
                    if (this.persistentPreferences != null) {
                        const pref = await this.persistentPreferences.getSubagentStreamEnabled();
                        if (!pref.ok) {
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
                        includeCompactionOrchestrator: true,
                        maxSteps,
                        // run 期：publishRunLifecycle=true 发事件供子会话浏览页实时刷新（主会话按 sessionId 过滤不会串）；流式与否由 chat.subagentStream 偏好决定，默认流式；非流式时子会话浏览页无实时增量，靠 STEP_COMMITTED 整步刷新。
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
                        this.sessionRunRepository.deleteRunById(childSessionId);
                    }
                }
            }),
            abort: () => controller.abort(),
        };
        if (!busy) {
            this.sessionRunRepository.insertRun(childSessionId, request);
        }
        return request;
    }

    /** 发起一轮运行，交回在途请求：结果在检查点或运行器停下时落定——跑完是 Completed、按停是 Cancelled("user-stop")、已知失败是 Failed；`abort()` 按下这一轮的停止信号。 */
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

    // nm-style: keep-public — 回合运行正文三百余行（含前奏检查点、任务接线、事件订阅与统一失败收尾），独立成方法才可读；内联会把提交闭包撑爆。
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
        // 收口 try：已知失败在各处直接发 FAILED(runId:'') 后以返回值交回；这个 catch 只兜真正的未知异常
        // （前奏或运行器 await 到一半 reject）——那时核心还没发过终态，手机端单元无人收口
        // （输入框锁住、运行计数不归零），同样补一条 FAILED(runId:'') 收口。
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
            const streamPref = await this.persistentPreferences.getLlmStreamEnabled();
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
                const checkpointAnchorMessageId = appended.value.id;

                // 快照挂在消息行的截断点上；拍失败这一轮就失败，消息保留（没有快照的消息回滚时不动文件）。
                const captured = await this.messageCheckpointManager.capture(session.id, session.projectId, checkpointAnchorMessageId);
                if (!captured.ok) {
                    this.eventBus.publish(EVENT_AGENT_RUN_FAILED, new TurnRunFailedEvent(session, captured.error));
                    return new Failed(captured.error);
                }
            }

            // 检查点①：append+capture 已完成（用户消息已落库）——此后的停止不再需要
            // 跑完剩余前奏（校验 / task 接线）才兑现。
            if (signal.aborted) {
                // 同检查点②：先发 FINISHED('') 再返回合成 cancelled。
                // 此处用户消息已落库，但本次 run 没跑过任何 step，delta 一条都没有——
                // desktop 侧靠「runId==='' 强制全量 reload」把这条消息捞回面板。
                this.eventBus.publish(EVENT_AGENT_RUN_FINISHED, new PreludeRunFinishedEvent(session));
                return new Cancelled("user-stop");
            }


            // 根作用域在本函数入口建好并**已登记**（前奏期间的停止不能被丢掉）。task 接线把父子级联与子运行闭包
            // 带给运行器，经组装点递到 task 工具；按会话 id 停止也能随之级联到子运行。
            const taskWiring: TaskRunWiring = {
                // nm-style: keep-public — task 工具闭包契约成员，按字段名消费不能内联。
                isSessionRunActive: (id: string): boolean => this.sessionRunRepository.queryRunById(id) != null,
                // nm-style: keep-public — task 工具闭包契约成员，按字段名消费不能内联。
                resolveChildModelId: (def: AgentDefinition): Result<string, AppError> => resolveChildModel(def, savedModelId, "error.agent.subagent_model_missing"),
                // nm-style: keep-public — task 工具闭包契约成员，按字段名消费不能内联。
                runChildAgent: (def: AgentDefinition, agentId: string, childSessionId: string, opts: RunChildAgentOptions): InFlightRequest<AgentRunResult> => this.runChildAgent({def, agentId, childSessionId, opts}),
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
                taskWiring,
                includeCompactionOrchestrator: true,
                maxSteps,
                stream,
            };
            const runRequest = runner.run(runInput);
            signal.addEventListener("abort", runRequest.abort, { once: true });
            if (signal.aborted) runRequest.abort();
            const runResult = await runRequest.result;
            // 运行器沿返回值交回的已知失败自带终态（STARTED 前后各走各的收尾，FAILED 已发），这里只交回分支。
            if (!runResult.ok) return new Failed(runResult.error);
            // 被停：运行器以 stopReason=cancelled 的值交回，这里落中断分支。
            if (runResult.value.stop === "cancelled") return new Cancelled("user-stop");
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
