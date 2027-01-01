/**
 * 提示词输入：一步请求发给模型的全部输入（system + messages + tools）和本轮可执行的工具实体从这里出，只有一个入口 {@link PromptInputManager.build}。
 * 会话行、agent、可见消息、工作区归属、工具名单、技能、工具实体全部按「会话 → agent → 工具」自己解析；
 * agent-runner 每步只多给本步的步序号和 task 接线。读口（预览 / 占用读数）连步序号都不给。
 * 本类按会话把取值函数造出来——常驻工作区前缀、水合消息、文件树、时间、工具实体——拼装交给 PromptInputBuilder。
 *
 * @module domain/manager/chat/prompt-input
 */

import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import { VfsRoots } from "@/api/model/vfs/vfs-roots.js";
import { SKILL_TOOL_NAME } from "@/internal/domain/model/tool/tool.js";
import type { Skill } from "@/api/model/skills/skill.js";
import type { NovelMasterChatMessage } from "@/api/model/message/message.js";
import { WorkplaceDisplayAssembler, type AssembleWorkplaceDisplayResult } from "@/internal/domain/manager/workplace/assemble-workplace-display.manager.js";
import { PromptInputBuilder } from "@/internal/domain/component/prompt/prompt-input.builder.js";
import { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import type { Interrupt, Outcome } from "@/api/common/errors/outcome.js";
import { Cancelled, Completed } from "@/api/common/errors/outcome.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { SessionPromptInputBundle } from "@/api/model/chat/session-prompt-input-bundle.js";
import type { PromptInputSource } from "@/internal/domain/component/prompt/prompt-input.builder.js";
import type { TaskRunWiring } from "@/internal/domain/model/tool/tool-context.js";

/** 回合快照，按会话 id 记（同一会话同时最多一个 run）：取值函数包里整回合不变的那几个；下次运行的第 0 步覆盖。 */
type TurnSnapshot = Pick<PromptInputSource, "getTools" | "getNow" | "getFiletree"> & {
    /** 整回合共用的技能引用集合（skill 进名单时才有）；每步按可见附件重填。 */
    readonly skillsReferencedNames: Set<string> | undefined;
};

// nm-style: keep-tmp-rule — 本管理器不开事务，不进事务范围名单；行已登记在 core-rows。
export class PromptInputManager extends BaseManager {
    protected readonly row = "promptInputManager";

    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get sessionRepository() { return this.container.get("sessionRepository"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get messageRepository() { return this.container.get("messageRepository"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get agentManager() { return this.container.get("agentManager"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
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

    private readonly turns = new Map<string, TurnSnapshot>();

    /**
     * 一步请求的模型输入。同步交出在途请求：已知失败是 `Result.err`；调用方 `abort()` 把本侧置为已停、
     * 按下正握着的内层请求，正在跑的取值函数在各自的检查点停下、本侧结果随之落中断分支。
     *
     * @param agentStepIndex 本步在回合里的序号（决定 once 类动态块是否渲染）。运行器每步给，读口不给。
     *   给了即运行侧：工具定义、技能、时间与 `$filetree` 按会话记成回合快照——第 0 步换新的一份（一次运行 = 用户发了一次），
     *   后续步复用（每步请求是上一步的纯追加，provider 前缀缓存才命中）。不给即读口：每次现取，不碰运行中的快照。
     */
    build(sessionId: string, agentStepIndex?: number, options?: { readonly taskWiring?: TaskRunWiring }): InFlightRequest<Result<SessionPromptInputBundle, AppError>> {
        let stopped = false;
        let inner: InFlightRequest<unknown> | null = null;
        // 先交句柄再起工：调用方拿到句柄前按下，结果落中断、不读任何东西。
        const computed = Promise.resolve().then(async (): Promise<Result<SessionPromptInputBundle, AppError> | Interrupt> => {
            // nm-style: keep-branch — 起工前的取消检查点：已按停就原样交还中断，不读任何东西。
            if (stopped) {
                return new Cancelled("user-stop");
            }
            const row = await this.sessionRepository.queryById(sessionId, { deleted: false });
            if (!row.ok) {
                return Result.err(row.error);
            }
            if (row.value == null || row.value.agentId == null) {
                return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found or unconfigured: ${sessionId}`, kind: "session", id: sessionId }));
            }
            const { projectId } = row.value;
            const found = await this.agentManager.queryMergedById(projectId, row.value.agentId);
            if (!found.ok) {
                return Result.err(found.error);
            }
            const { prompts: layout } = found.value;
            // 只有两层：主会话的工作区是自己；子会话归父会话的工作区。子智能体手里没有 task，不会再往下派生。
            const { parentSessionId } = row.value;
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
                // 与运行前奏（执行侧）同一份装备：这里只多取工具定义。
                const agents = await this.agentManager.queryMergedByProjectId(projectId);
                if (!agents.ok) {
                    return Result.err(agents.error);
                }
                const { toolNames, siteSnapshot } = await this.agentManager.getToolNames(found.value, { isChild: parentSessionId != null });
                let effectiveSkills: readonly Skill[] | undefined;
                if (toolNames.has(SKILL_TOOL_NAME)) {
                    const effective = await this.skillManager.queryValidSkillByProjectId(projectId);
                    if (!effective.ok) {
                        return Result.err(effective.error);
                    }
                    effectiveSkills = effective.value;
                }
                const { tools, skillsReferencedNames } = await this.agentManager.getTurnTools(found.value, { toolNames, session: row.value, rootSessionId, siteSnapshot, effectiveSkills, agents: agents.value.filter((agent) => agent.valid && agent.definition != null).map((agent) => agent.definition!), taskWiring: options?.taskWiring });
                let now: Date | undefined;
                let filetree: InFlightRequest<Result<string, AppError>> | undefined;
                turn = {
                    // nm-style: keep-public — 取值函数包 PromptInputSource 的成员：名字由接口规定，调用点在 PromptInputBuilder。
                    getTools: () => tools,
                    skillsReferencedNames,
                    getNow: () => {
                        if (now == null) {
                            now = new Date();
                        }
                        return now;
                    },
                    getFiletree: () => {
                        if (filetree == null) {
                            // 文件树渲染没有检查点、停不了：不装样子，abort() 对它无效；按停后等它跑完，由取用方的检查点丢弃结果。
                            filetree = InFlightRequest.completed(this.workplaceManager.renderFileTree(workplaceRootPath));
                        }
                        return filetree;
                    },
                };
                if (agentStepIndex != null) {
                    this.turns.set(sessionId, turn);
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
            const building = PromptInputBuilder.build({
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
                            // seenPaths 只吃 full 档（attach 去重）；workplaceSeenPaths 吃全量可见档（workplace 省略判定）。
                            const prepared = await this.promptAssembler.prepare(visible, {
                                sessionId,
                                projectId,
                                sessionKkv: this.sessionKkv,
                                vfs: this.vfsManager,
                                // agent 链的可见范围更窄：越界的附件按读失败 / 空清单处理。
                                allowedPaths,
                                seenPaths: workplace.value.prefixPaths,
                                workplaceSeenPaths: workplace.value.visiblePaths,
                                extraInfo: layout.customAttach,
                                now: snapshot.getNow(),
                                workplaceRootPath,
                                filetree,
                                // 技能读口不经过工具上下文：显式 `$技能` 引用不受工具禁用影响。
                                skills: this.skillManager,
                            });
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
                render: (layout, renderContext, options) => this.promptBuilder.llmInput(layout, renderContext, options),
                agentStepIndex: agentStepIndex ?? 0,
            });
            if (stopped) {
                building.abort();
            } else {
                inner = building;
                const release = () => { if (inner === building) inner = null; };
                building.result.then(release, release);
            }
            const builtOutcome = await building.result;
            // 落定后本侧已停就不交它的结果。
            if (stopped) {
                return new Cancelled("user-stop");
            }
            if (builtOutcome.kind === "failed") {
                return Result.err(builtOutcome.error);
            }
            // nm-style: keep-branch — 内层拼装被取消的分支原样交还，同纯传错；其后是打包主体。
            if (builtOutcome.kind !== "completed") {
                return builtOutcome;
            }
            const built = builtOutcome.value;
            if (!built.ok) {
                return Result.err(built.error);
            }
            if (snapshot.skillsReferencedNames != null) {
                const names = snapshot.skillsReferencedNames;
                names.clear();
                for (const m of built.value.renderContext.messages) {
                    for (const a of m.attachments ?? []) {
                        if (a.action === "skillAttach" && typeof a.skillName === "string" && a.skillName !== "") {
                            names.add(a.skillName);
                        }
                    }
                }
            }
            return Result.ok({ layout, renderContext: built.value.renderContext, input: built.value.input, tools: snapshot.getTools() });
        });
        return {
            result: computed.then((value): Outcome<Result<SessionPromptInputBundle, AppError>> => "kind" in value ? value : new Completed(value)),
            abort: () => {
                stopped = true;
                inner?.abort();
            },
        };
    }
}
