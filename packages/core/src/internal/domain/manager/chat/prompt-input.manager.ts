/**
 * 提示词输入：一步请求发给模型的最终输入（system + messages + tools）从这里出，入口 {@link PromptInputManager.build}；
 * 提示词预览要的渲染上下文走 {@link PromptInputManager.render}。
 * 会话行、可见消息、工作区归属、协议与思考设置都按会话自己解析；定义与工具实体由调用方备好经参数传入（工具经 TurnToolManager.queryTurnTools 查）。
 * 一轮运行每步多给本步的步序号；读口（预览 / 占用读数）连步序号都不给。
 * 本类按会话把取值函数造出来——常驻工作区前缀、水合消息、文件树、时间——渲染上下文的备料交给 PromptInputBuilder；
 * 备齐后渲染成模型输入，再按提示词区域做导出归一、按协议剥掉历史思考块、归一孤儿工具结果，交出去的就是能直接发给模型的那一份。
 *
 * @module domain/manager/chat/prompt-input
 */

import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import { VfsRoots } from "@/api/model/vfs/vfs-roots.js";
import type { NovelMasterChatMessage } from "@/api/model/message/message.js";
import { WorkplaceDisplayAssembler, type AssembleWorkplaceDisplayResult } from "@/internal/domain/manager/workplace/assemble-workplace-display.manager.js";
import { PromptInputBuilder } from "@/internal/domain/component/prompt/prompt-input.builder.js";
import { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import type { Interrupt, Outcome } from "@/api/common/errors/outcome.js";
import { Cancelled, Completed } from "@/api/common/errors/outcome.js";
import { AppError, AppErrorOps } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { PromptInputSource } from "@/internal/domain/component/prompt/prompt-input.builder.js";
import { ThinkingContextFilter } from "@/internal/domain/component/prompt/thinking-context.filter.js";
import type { TurnTool } from "@/internal/domain/model/tool/tool.js";
import type {Session} from "@/api/model/session/session.js";
import type {LlmRequestContent, LlmToolDefinition} from "@/api/model/llm/index.js";
import {DEFAULT_LLM_PROTOCOL} from "@/api/model/llm/index.js";
import type {AgentDefinition} from "@/api/model/agent/agent-definition.js";
import type {PromptRenderContext} from "@/api/model/prompt/prompt-render-context.js";

/** 回合快照，按会话 id 记（同一会话同时最多一个 run）：取值函数包里整回合不变的那两样（时间、文件树）；下次运行的第 0 步覆盖。 */
type TurnSnapshot = Pick<PromptInputSource, "getNow" | "getFiletree">;

// nm-style: keep-tmp-rule — 本管理器不开事务，不进事务范围名单；行已登记在 core-rows。
export class PromptInputManager extends BaseManager {
    protected readonly row = "promptInputManager";

    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get messageRepository() { return this.container.get("messageRepository"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get skillManager() { return this.container.get("skillManager"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get sessionKkv() { return this.container.get("sessionKkv"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get vfsManager() { return this.container.get("vfsManager"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get workplaceManager() { return this.container.get("workplaceManager"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get promptAssembler() { return this.container.get("promptAssembler"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get promptBuilder() { return this.container.get("promptBuilder"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get llmExport() { return this.container.get("llmExport"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get orphanToolResults() { return this.container.get("orphanToolResults"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get modelManager() { return this.container.get("modelManager"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get llmProtocolManager() { return this.container.get("llmProtocolManager"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get persistentPreferences() { return this.container.get("persistentPreferences"); }

    private readonly turns = new Map<string, TurnSnapshot>();

    /** 运行侧的工具声明快照，按会话 id 记：描述按会话求值一次，后续步复用；下次运行的第 0 步换新的一份。 */
    private readonly toolDescriptions = new Map<string, Promise<readonly LlmToolDefinition[]>>();

    /** 运行侧每步回填的技能引用集合，按会话对象记；skill 工具运行时按会话来取（读口拼装不碰它）。 */
    private readonly referencedSkillsBySession = new WeakMap<Session, Set<string>>();

    // nm-style: keep-public — 提示词侧的技能引用集合只有 skill 工具管理器消费（跨管理器的公开查询），不内联。
    /** 这个会话最近一步提示词里已 `$` 引用过的技能名；skill 工具 load 命中它们时返回短提示，免得同一技能全文注入两遍。 */
    queryReferencedSkillNames(session: Session): ReadonlySet<string> {
        return this.referencedSkillsBySession.get(session) ?? new Set();
    }

    /**
     * 一步请求发给模型的最终输入，同步交出在途请求：已知失败是 `Result.err`；调用方 `abort()` 把本侧置为已停、
     * 按下正握着的内层请求，正在跑的取值函数在各自的检查点停下、本侧结果随之落中断分支。
     *
     * @param agentStepIndex 本步在回合里的序号（决定 once 类动态块是否渲染）。运行侧每步给，读口不给（undefined）。
     *   给了即运行侧：时间与 `$filetree` 按会话记成回合快照——第 0 步换新的一份（一次运行 = 用户发了一次），
     *   后续步复用（每步请求是上一步的纯追加，provider 前缀缓存才命中）。不给即读口：每次现取，不碰运行中的快照。
     * 定义与工具实体由调用方备好，每步传同一份。
     */
    build(session: Session, agentStepIndex: number | undefined, definition: AgentDefinition, tools: readonly TurnTool[]): InFlightRequest<Result<LlmRequestContent, AppError>> {
        const prepared = this.render(session, agentStepIndex, definition);
        let stopped = false;
        return {
            // 先交句柄再起工：调用方拿到句柄前按下，备料请求立刻被按下。
            result: Promise.resolve().then(async (): Promise<Outcome<Result<LlmRequestContent, AppError>>> => {
                const outcome = await prepared.result;
                if (stopped) {
                    return new Cancelled("user-stop");
                }
                if (outcome.kind !== "completed") {
                    return outcome;
                }
                if (!outcome.value.ok) {
                    return new Completed(Result.err(outcome.value.error));
                }
                const renderContext = outcome.value.value;
                const step = agentStepIndex ?? 0;
                const layout = definition.prompts;
                const built = await this.promptBuilder.llmInput(layout, renderContext, { agentStepIndex: step });
                // nm-style: keep-branch — 渲染失败原样早退；其后是渲染成功后的后处理主体（二十多行），翻成肯定条件会把整段缩进一层。
                if (!built.ok) {
                    return new Completed(Result.err(built.error));
                }
                // 工具描述按会话现求（技能、站点、可派生的 agent）：运行侧记进回合快照、整回合只求一次；读口每次现求。
                let describing = agentStepIndex != null ? this.toolDescriptions.get(session.id) : undefined;
                if (describing == null) {
                    describing = Promise.all(tools.map(async (tool) => ({ name: tool.name, description: await tool.description(session), inputSchema: { ...tool.inputSchema } })));
                    if (agentStepIndex != null) {
                        this.toolDescriptions.set(session.id, describing);
                    }
                }
                const described = await describing;
                // 协议与思考设置按会话现查：模型（智能体定义钉的优先）定协议与请求侧思考开关，思考上下文偏好读失败回退默认开；
                // 会话没配模型按默认协议、思考全开（提示词预览在没有模型的会话上也要能出）。
                const pref = await this.persistentPreferences.getThinkingContextEnabled();
                const thinkingContextEnabled = pref.ok ? pref.value : true;
                const model = await this.modelManager.queryBySession(session);
                // nm-style: keep-branch — 模型查询失败分两种：没配模型走下面的默认设置，其余失败在这里早退；翻成肯定条件要把默认分支写两遍。
                if (!model.ok && !AppErrorOps.is(model.error, "AGENT_MODEL_NOT_SET")) {
                    return new Completed(Result.err(model.error));
                }
                const protocol = model.ok ? await this.llmProtocolManager.fromModelId(model.value.id) : DEFAULT_LLM_PROTOCOL;
                const requestThinkingEnabled = !model.ok || model.value.settings.thinkingLevel !== "off";
                // nm-style: keep-branch — 渲染与工具描述求值没有检查点：按停落在里面的，等它跑完在这里交还中断、不交结果。
                if (stopped) {
                    return new Cancelled("user-stop");
                }
                // 渲染出来的还不能直接发：按提示词区域做导出归一，再按协议剥掉历史思考块（保留协议要求的最少保留量），最后归一孤儿工具结果。
                const zones = this.promptBuilder.zones(layout, { agentStepIndex: step, workplaceDisplay: renderContext.workplaceDisplay });
                const stripped = ThinkingContextFilter.applyForLlm(this.llmExport.normalize(built.value.messages, zones), { enabled: thinkingContextEnabled, protocol, retainProtocolMinimum: true, requestThinkingEnabled });
                return new Completed(Result.ok({ system: built.value.system, messages: this.orphanToolResults.normalizeForLlm(stripped), tools: described }));
            }),
            abort: () => {
                stopped = true;
                prepared.abort();
            },
        };
    }

    /**
     * 渲染上下文（workplace 展示文本、水合后的可见消息、结构化文件清单与组装指纹）：提示词预览用它出分轮展示，
     * {@link build} 也从这里起步。步序号的含义同 {@link build}（运行侧给、读口不给）。
     * 同步交出在途请求：已知失败是 `Result.err`；调用方 `abort()` 把本侧置为已停、
     * 按下正握着的内层请求，正在跑的取值函数在各自的检查点停下、本侧结果随之落中断分支。
     */
    render(session: Session, agentStepIndex: number | undefined, definition: AgentDefinition): InFlightRequest<Result<PromptRenderContext, AppError>> {
        let stopped = false;
        let inner: InFlightRequest<unknown> | null = null;
        // 先交句柄再起工：调用方拿到句柄前按下，结果落中断、不读任何东西。
        const computed = Promise.resolve().then(async (): Promise<Result<PromptRenderContext, AppError> | Interrupt> => {
            // nm-style: keep-branch — 起工前的取消检查点：已按停就原样交还中断，不读任何东西。
            if (stopped) {
                return new Cancelled("user-stop");
            }
            const { id: sessionId, projectId } = session;
            const { prompts: layout } = definition;
            // 只有两层：主会话的工作区是自己；子会话归父会话的工作区。子智能体手里没有 task，不会再往下派生。
            const { parentSessionId } = session;
            const rootSessionId = parentSessionId ?? sessionId;
            const workplaceRootPath = VfsRoots.sessionWorkplace(projectId, rootSessionId);
            const allowedPaths = VfsRoots.sessionAllowedPaths(projectId, rootSessionId);
            // 只拉可见消息：大会话里 hidden（压缩 / 置位产物）往往占多数，全量拉回并逐条解压是秒级卡顿。
            const visibleRead = await this.messageRepository.queryByParams({ sessionId, hidden: false });
            if (!visibleRead.ok) {
                return Result.err(visibleRead.error);
            }
            const visible = visibleRead.value;
            let turn = agentStepIndex != null && agentStepIndex !== 0 ? this.turns.get(sessionId) : undefined;
            if (turn == null) {
                let now: Date | undefined;
                let filetree: InFlightRequest<Result<string, AppError>> | undefined;
                turn = {
                    getNow: () => {
                        if (now == null) {
                            now = new Date();
                        }
                        return now;
                    },
                    getFiletree: () => {
                        if (filetree == null) {
                            // 文件树渲染没有检查点、停不了：不装样子，abort() 对它无效；按停后等它跑完，由取用方的检查点丢弃结果。
                            filetree = InFlightRequest.wrap(this.workplaceManager.renderFileTree(workplaceRootPath));
                        }
                        return filetree;
                    },
                };
                if (agentStepIndex != null) {
                    this.turns.set(sessionId, turn);
                    this.toolDescriptions.delete(sessionId);
                }
            }
            const snapshot = turn;
            // 取值函数包：工作区前缀本步取一次，消息水合复用它的去重路径。
            let workplaceRequest: InFlightRequest<Result<AssembleWorkplaceDisplayResult, AppError>> | undefined;
            const getWorkplace = (): InFlightRequest<Result<AssembleWorkplaceDisplayResult, AppError>> => {
                if (workplaceRequest == null) {
                    let workplaceStopped = false;
                    workplaceRequest = {
                        result: (async (): Promise<Outcome<Result<AssembleWorkplaceDisplayResult, AppError>>> => {
                            // 规则评估按 workplaceRootPath（子 agent 时 = 父工作区）；file_cache 按 session 自身（子会话缓存隔离）。
                            // 按停读函数交给组装器：按停后它在下一个文件边界停下并交还中断。
                            const display = await WorkplaceDisplayAssembler.assemble(sessionId, { workplace: this.workplaceManager, workplaceRootPath, vfs: this.vfsManager, allowedPaths, layout }, { isStopped: () => workplaceStopped });
                            // 组装内的已知失败（如路径解析）沿 Result 返回，不吞成中止。
                            if (display.kind === "failed") {
                                return new Completed(Result.err(display.error));
                            }
                            if (display.kind === "completed") {
                                return new Completed(Result.ok(display.value));
                            }
                            return display;
                        })(),
                        abort: () => {
                            workplaceStopped = true;
                        },
                    };
                }
                return workplaceRequest;
            };
            const referencedSkills = new Set<string>();
            const preparing = PromptInputBuilder.prepare({
                layout,
                source: {
                    ...snapshot,
                    getWorkplace,
                    getMessages: () => {
                        let messagesStopped = false;
                        let messagesInner: InFlightRequest<unknown> | null = null;
                        // 握住并等内层请求落定：完成分支拆出 Result，失败分支转成 Result.err，取消 / 替换分支原样交还；
                        // 落定后本侧已停就不交它的结果。
                        const settleMessages = async <T>(request: InFlightRequest<Result<T, AppError>>): Promise<Result<T, AppError> | Interrupt> => {
                            if (messagesStopped) {
                                request.abort();
                            } else {
                                messagesInner = request;
                                const release = () => { if (messagesInner === request) messagesInner = null; };
                                request.result.then(release, release);
                            }
                            const outcome = await request.result;
                            if (messagesStopped) {
                                return new Cancelled("user-stop");
                            }
                            if (outcome.kind === "completed") {
                                return outcome.value;
                            }
                            if (outcome.kind === "failed") {
                                return Result.err(outcome.error);
                            }
                            return outcome;
                        };
                        const computed = (async (): Promise<Result<readonly NovelMasterChatMessage[], AppError> | Interrupt> => {
                            // nm-style: keep-branch — 起工前的取消检查点：已按停就原样交还中断，不读任何东西。
                            if (messagesStopped) {
                                return new Cancelled("user-stop");
                            }
                            const workplace = await settleMessages(getWorkplace());
                            // nm-style: keep-branch — 取值函数被取消的分支原样交还，同纯传错；其后是水合主体。
                            if ("kind" in workplace) {
                                return workplace;
                            }
                            if (!workplace.ok) {
                                return Result.err(workplace.error);
                            }
                            let filetree: string | undefined;
                            if (PromptInputBuilder.usesFiletree(layout)) {
                                const rendered = await settleMessages(snapshot.getFiletree());
                                // nm-style: keep-branch — 同上：取消分支原样交还。
                                if ("kind" in rendered) {
                                    return rendered;
                                }
                                if (!rendered.ok) {
                                    return Result.err(rendered.error);
                                }
                                filetree = rendered.value;
                            }
                            // 常驻前缀先于附件水合：前缀里的全文计入 seen，附件去重与最终提示词的可见序一致。
                            // seenPaths 只吃 full 档（attach 去重）。
                            const prepared = await this.promptAssembler.prepare(visible, {
                                sessionId,
                                projectId,
                                sessionKkv: this.sessionKkv,
                                vfs: this.vfsManager,
                                // agent 链的可见范围更窄：越界的附件按读失败 / 空清单处理。
                                allowedPaths,
                                seenPaths: workplace.value.prefixPaths,
                                extraInfo: layout.customAttach,
                                now: snapshot.getNow(),
                                workplaceRootPath,
                                filetree,
                                // 技能读口不经过工具上下文：显式 `$技能` 引用不受工具禁用影响。
                                skills: this.skillManager,
                            }, referencedSkills);
                            // 水合本身没有检查点：按停落在它里面的，等它跑完在这里交还中断、不交结果。
                            if (messagesStopped) {
                                return new Cancelled("user-stop");
                            }
                            return prepared;
                        })();
                        return {
                            result: computed.then((value): Outcome<Result<readonly NovelMasterChatMessage[], AppError>> => "kind" in value ? value : new Completed(value)),
                            abort: () => {
                                messagesStopped = true;
                                messagesInner?.abort();
                            },
                        };
                    },
                },
            });
            if (stopped) {
                preparing.abort();
            } else {
                inner = preparing;
                const release = () => { if (inner === preparing) inner = null; };
                preparing.result.then(release, release);
            }
            const preparedOutcome = await preparing.result;
            // 落定后本侧已停就不交它的结果。
            if (stopped) {
                return new Cancelled("user-stop");
            }
            if (preparedOutcome.kind === "failed") {
                return Result.err(preparedOutcome.error);
            }
            // nm-style: keep-branch — 内层备料被取消的分支原样交还，同纯传错；其后是打包主体。
            if (preparedOutcome.kind !== "completed") {
                return preparedOutcome;
            }
            const prepared = preparedOutcome.value;
            if (!prepared.ok) {
                return Result.err(prepared.error);
            }
            if (agentStepIndex !== undefined) {
                const referenced = this.referencedSkillsBySession.get(session) ?? new Set<string>();
                referenced.clear();
                for (const name of referencedSkills) {
                    referenced.add(name);
                }
                this.referencedSkillsBySession.set(session, referenced);
            }
            return prepared;
        });
        return {
            result: computed.then((value): Outcome<Result<PromptRenderContext, AppError>> => "kind" in value ? value : new Completed(value)),
            abort: () => {
                stopped = true;
                inner?.abort();
            },
        };
    }
}
