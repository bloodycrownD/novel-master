import { Cancelled, Completed } from "@/api/common/errors/outcome.js";
import { EVENT_SESSION_CREATE } from "@/api/model/events/event-types.js";
import type { AbortHandle, InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import type { AgentRunResult } from "@/api/model/agent/agent-run-result.js";
/**
 * `task` 工具：主 agent 在对话回合内派生子 agent 执行子任务并回收末条回复。
 *
 * 流程：按 subagentName 从 agentManager 找非 primary 的 valid 定义 → 物化 fileAttachment →
 * 续用已有子会话（需过存在、归属、活跃、历史长度校验）或新建子会话 →
 * 解析子代理模型 → 派生子运行 → tail 读子 agent 消息取末条 assistant 文本。
 */
import type { TextBlock } from "@/api/model/message/content-block.js";
import type { MessageAttachment } from "@/api/model/message/message-attachment.schema.js";
import { AttachmentScanner } from "@/internal/domain/component/chat/attachment/attachment-scanner.js";
import { VfsPathScopePolicy } from "@/internal/domain/component/vfs/vfs-path-scope.policy.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { Tool, ToolDefinition } from "@/internal/domain/model/tool/tool.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import type { ToolRunScope } from "@/internal/domain/model/tool/tool-context.js";
import { UserInput } from "@/api/model/agent/user-input.js";

/** 续用已有子会话的消息数上限；超过就引导去掉 sessionId 新开。 */
export const TASK_SESSION_RESUME_MAX_MESSAGES = 300;

/** `task` 工具输入。 */
export interface TaskToolInput {
    /** 3-5 词任务描述，用于子 session title。 */
    readonly description: string;
    /** 给子 agent 的任务正文。 */
    readonly prompt: string;
    /** 目标 subagent 的 name（非 UUID id）；指向 registry 中 `mode !== "primary"` 的 agent。 */
    readonly subagentName: string;
    /** 续用已有子会话 id；留空则新建。归属校验为直接父口径。 */
    readonly sessionId?: string;
    /** 显式交付给子代理的文件路径列表，全量挂载随子会话首条 user 消息落库。 */
    readonly fileAttachment?: readonly string[];
}

/** `task` 工具输出：text 回流给主 agent；subagentSessionId 供 UI 卡片与后续续用。 */
export interface TaskToolOutput {
    readonly text: string;
    readonly subagentSessionId: string;
    /** 子 agent 被用户中断时为 true。 */
    readonly stopped?: boolean;
    /** 中断原因文案（固定为 `SUBAGENT_STOP_REASON_USER`）。 */
    readonly failureReason?: string;
}

/** 子 agent 被用户停止时回流的失败原因文案。 */
export const SUBAGENT_STOP_REASON_USER = "用户停止";

/** 续用失败统一引导：去掉 sessionId 新开。 */
const RESUME_GUIDE = "去掉 sessionId 重新调用即可新开一个子会话。";

export class SubagentTool extends BaseManager implements Tool<TaskToolInput, TaskToolOutput, ToolRunScope> {
    protected readonly row = "subagentTool";

    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get agentManager() { return this.container.get("agentManager"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get sessionManager() { return this.container.get("sessionManager"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get messageManager() { return this.container.get("messageManager"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get eventBus() { return this.container.get("eventBus"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get sessionRunRepository() { return this.container.get("sessionRunRepository"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get agentTurnManager() { return this.container.get("agentTurnManager"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get sessionRepository() { return this.container.get("sessionRepository"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get modelManager() { return this.container.get("modelManager"); }

    readonly definition: ToolDefinition = {
        name: "task",
        description: async (session) => {
            const agents = await this.agentManager.queryMergedByProjectId(session.projectId);
            // 读失败按没有可派生的 agent 写描述（这一步工具名单已经定了，不因为描述读失败让整次拼装失败）。
            const found = agents.ok ? agents.value.filter((agent) => agent.valid && agent.definition != null) : [];
            const callable = found.filter((agent) => agent.definition!.mode !== "primary" && agent.id !== session.agentId).map((agent) => agent.definition!);
            let callableList = "（暂无）";
            if (callable.length > 0) {
                callableList = callable.map((a) => {
                    const desc = a.description?.trim() ?? "";
                    return desc.length > 0 ? `${a.name}：${desc}` : a.name;
                }).join("\n");
            }
            return `派生一个子代理执行子任务，等它跑完后回流结果。适用于把复杂或独立子任务（如查大纲设定、生成角色档案）委派给专门的 agent，避免在主对话中累积过多上下文。

    入参：
    - subagentName：目标子代理 name（你可以调用的 subagent 如下：
    ${callableList}
    ）
    - description：3-5 词任务描述（用作子会话标题）
    - prompt：任务正文，写清要子代理完成什么
    - sessionId（可选）：续用某个已有子会话（传上次回流结果里的 subagentSessionId）。留空则新开。续用时该子会话的历史会被保留、子代理接着上一轮继续干，适合分多步推进同一件事；注意它只属于当前会话，不能拿去续用别的会话的子代理，同一个子会话也不能并发跑。subagentName 仍需填写（决定模型与工具策略），但子代理的实际身份以子会话历史为准。
    - fileAttachment（可选）：要交给子代理的文件路径列表，会像主会话附件一样把全文直接送进子会话，省得子代理再自己 read 一遍。总量过大时超出预算的文件只给文件名与分段读取引导。

    结果格式：本工具回流的是一个 JSON 对象，结构为 { text, subagentSessionId, stopped?, failureReason? }。
    - text：子代理的末条回复正文；若子代理被中断且还未输出文本，text 为占位文案「[用户停止，无已生成文本]」。
    - stopped：为 true 表示子代理被用户中断（部分成功），此时 failureReason 字段给出原因（如「用户停止」）。text 可能是中断前的半成品，需结合 stopped 判断：stopped=true 时不要把 text 当作完整答案。
    - subagentSessionId：子会话 id（UI 跳转用，也是下次 sessionId 续用的入参）。

    并行：本工具非突变工具，单条 assistant 消息里可同时发起多个 task tool_use，会并发执行各自独立子会话（但同一个 sessionId 不能被并发续用）。

    注意：子代理与父会话拥有相同的完整路径访问范围（本会话子树 + 所属项目的 meta 与 workplace + 全局的 meta 与 workplace）；它不会看到主对话的历史，仅看到你在 prompt 中提供的上下文与所附文件。`;
        },
        inputSchema: {
            type: "object",
            properties: {
                description: { type: "string", minLength: 1, description: "3-5 词任务描述（用作子会话标题）" },
                prompt: { type: "string", minLength: 1, description: "任务正文，写清要子代理完成什么" },
                subagentName: { type: "string", minLength: 1, description: "目标子代理 name（非 id），需为 mode 非 primary 的 agent" },
                sessionId: { type: "string", description: "续用已有子会话 id（上次回流的 subagentSessionId）；留空则新开。仅限当前会话派生的子会话，且不可并发续用同一个" },
                fileAttachment: { type: "array", items: { type: "string", minLength: 1 }, description: "要交付给子代理的文件路径列表（正文全文随附件送达）；超出体积预算的部分只给文件名与分段读取引导" },
            },
            required: ["description", "prompt", "subagentName"],
        },
        outputSchema: {
            type: "object",
            properties: {
                text: { type: "string", description: "子代理末条回复正文；被中断且未输出文本时为占位文案" },
                subagentSessionId: { type: "string", description: "子会话 id（UI 跳转用）" },
                stopped: { type: "boolean", description: "true 表示子代理被用户中断，text 可能是半成品" },
                failureReason: { type: "string", description: "中断原因（如「用户停止」），仅在 stopped=true 时出现" },
            },
            required: ["text", "subagentSessionId"],
        },
    };

    /** 交回在途请求：唯一停得了的一步是子运行，`abort()` 按下它；本侧被停过就不交结果——停不了的收尾步骤跑完后在结果里落 Cancelled。 */
    run(input: TaskToolInput, ctx: ToolRunScope): InFlightRequest<Result<TaskToolOutput, AppError>> {
        let stopped = false;
        let child: AbortHandle | null = null;
        const hold = (request: InFlightRequest<AgentRunResult>): InFlightRequest<AgentRunResult> => { if (stopped) request.abort(); child = request; return request; };
        return {
            result: Promise.resolve().then(() => this.executeTask(input, ctx, hold)).then((value) => (stopped ? new Cancelled("user-stop") : new Completed(value))),
            abort: () => { stopped = true; child?.abort(); },
        };
    }

    // nm-style: keep-public — 工具的执行体：run 只负责把它包成在途请求，两者是同一个工具的两半，不是可内联的转手。
    private async executeTask(input: TaskToolInput, ctx: ToolRunScope, hold: (request: InFlightRequest<AgentRunResult>) => InFlightRequest<AgentRunResult>): Promise<Result<TaskToolOutput, AppError>> {
        const entriesResult = await this.agentManager.queryMergedByProjectId(ctx.session.projectId);
        if (!entriesResult.ok) {
            return Result.err(entriesResult.error);
        }
        const defs = entriesResult.value
            .filter((agent) => agent.valid && agent.definition != null)
            .map((agent) => ({ def: agent.definition!, fileName: agent.id }));
        const candidates = defs.filter((d) => d.def.name === input.subagentName && d.def.mode !== "primary");
        if (candidates.length > 1) {
            const files = candidates.map((d) => d.fileName).join(", ");
            return Result.err(new AppError("TOOL_FAILED", { toolName: "task", detail: `子代理名 "${input.subagentName}" 命中多个定义文件（${files}），请让用户在管理页消除重名后重试` }));
        }
        const hit = candidates[0];
        if (hit == null) {
            const callableNames = defs.filter((d) => d.def.mode !== "primary").map((d) => d.def.name);
            return Result.err(new AppError("TOOL_FAILED", { toolName: "task", detail: `未找到名为 "${input.subagentName}" 的子代理；可选：${callableNames.join(", ") || "（暂无）"}` }));
        }
        const def = hit.def;

        const trimmedDesc = input.description.trim();
        const title = trimmedDesc.length > 0 ? trimmedDesc : input.prompt.trim().slice(0, 40);

        // 先物化附件再建会话：路径非法要在落库前挡住，避免留下零消息的孤儿子会话。
        let attachments: MessageAttachment[] | undefined;
        const filePaths = input.fileAttachment;
        if (filePaths != null && filePaths.length > 0) {
            // 附件路径走读口径的范围校验（同文件工具入口）；越界在读盘之前挡住。
            for (const path of filePaths) {
                const scoped = VfsPathScopePolicy.check(path, "read", ctx.allowedPaths);
                if (!scoped.ok) {
                    return Result.err(scoped.error);
                }
            }
            const materialized = AttachmentScanner.fromPaths(filePaths);
            if (!materialized.ok) {
                return Result.err(new AppError("TOOL_FAILED", { toolName: "task", detail: `fileAttachment 路径非法：${materialized.error.message}` }));
            }
            attachments = materialized.value;
        }

        const requestedSessionId = input.sessionId?.trim() ?? "";
        let childSessionId: string;
        if (requestedSessionId.length > 0) {
            const sessionResult = await this.sessionManager.queryById(requestedSessionId);
            if (!sessionResult.ok) {
                return Result.err(sessionResult.error);
            }
            if (sessionResult.value == null) {
                return Result.err(new AppError("TOOL_FAILED", { toolName: "task", detail: `找不到子会话 "${requestedSessionId}"（可能已被删除）。${RESUME_GUIDE}` }));
            }
            if (sessionResult.value.parentSessionId !== ctx.session.id) {
                return Result.err(new AppError("TOOL_FAILED", { toolName: "task", detail: `子会话 "${requestedSessionId}" 不是当前会话派生的子会话，不能跨会话续用。${RESUME_GUIDE}` }));
            }
            if (this.sessionRunRepository.queryRunById(requestedSessionId) != null) {
                return Result.err(new AppError("TOOL_FAILED", { toolName: "task", detail: `子会话 "${requestedSessionId}" 正在运行中，不能同时续用。${RESUME_GUIDE}` }));
            }
            const existingRead = await this.messageManager.queryByParams({ sessionId: requestedSessionId });
            if (!existingRead.ok) {
                return Result.err(existingRead.error);
            }
            const existing = existingRead.value;
            if (existing.length > TASK_SESSION_RESUME_MAX_MESSAGES) {
                return Result.err(new AppError("TOOL_FAILED", { toolName: "task", detail: `子会话 "${requestedSessionId}" 已有 ${existing.length} 条消息（上限 ${TASK_SESSION_RESUME_MAX_MESSAGES}），续用会持续拉长历史。${RESUME_GUIDE}` }));
            }
            childSessionId = requestedSessionId;
        } else {
            const created = await this.sessionManager.createSubSession(ctx.session.id, ctx.session.projectId, title);
            if (!created.ok) {
                return Result.err(created.error);
            }
            childSessionId = created.value.id;
            // 会话创建事件和手动建会话是同一条：会话列表靠它刷新；带父会话 id 与标题，父会话的对话流靠它们挂子任务卡。
            this.eventBus.publish(EVENT_SESSION_CREATE, { sessionId: childSessionId, projectId: ctx.session.projectId, parentSessionId: ctx.session.id, title });
        }

        // 子代理的模型：选中定义 pin 优先，否则用父会话生效的模型（与运行前奏同一个口：定义 pin 优先、会话记录兜底）；都没有报 AGENT_MODEL_NOT_SET。
        const sessionModel = await this.modelManager.queryBySession(ctx.session);
        if (!sessionModel.ok) {
            return Result.err(sessionModel.error);
        }
        const savedModelId = sessionModel.value.id;
        // nm-style: keep-branch — 空串是运行前奏同款的前置校验，挡在子会话创建与模型绑定主体之前。
        if (savedModelId === "") {
            return Result.err(new AppError("AGENT_MODEL_NOT_SET"));
        }
        const childModelId = def.model ?? savedModelId;
        if (childModelId == null || childModelId === "") {
            return Result.err(new AppError("AGENT_MODEL_NOT_SET", {descriptor: {key: "error.agent.subagent_model_missing"}}));
        }
        // 子会话行绑定点名的智能体与解析出的模型：新建和续用都走这里，续用据此跟随父运行当前的模型。
        const bound = await this.sessionRepository.updateById(childSessionId, {agentId: hit.fileName, modelId: childModelId, updatedAtMs: Date.now()}, { deleted: false });
        if (!bound.ok) {
            return Result.err(bound.error);
        }
        if (!bound.value) {
            return Result.err(new AppError("TOOL_FAILED", { toolName: "task", detail: `子会话 "${childSessionId}" 不存在（可能已被删除）。${RESUME_GUIDE}` }));
        }
        const childOutcome = await hold(this.agentTurnManager.submitRun(childSessionId, new UserInput(input.prompt, attachments ?? []))).result;
        // nm-style: keep-branch — 子运行的失败原样交还，提前返回。
        if (childOutcome.kind === "failed") {
            return Result.err(childOutcome.error);
        }
        // 被停（父运行级联 / 子会话屏幕的停止）沿 Cancelled 到达：按工具契约回流 stopped 标记与中断前文本。Replaced 没有生产者，不单独立分支。
        const result: AgentRunResult = childOutcome.kind === "completed" ? childOutcome.value : {stop: "cancelled"};

        // 子会话不压缩，按尾读 assistant 取末条文本（limit 8 给连续无正文 step 留余量）。
        const childMessagesRead = await this.messageManager.queryByParams({ sessionId: childSessionId, role: "assistant", limit: 8, descending: true });
        if (!childMessagesRead.ok) {
            return Result.err(childMessagesRead.error);
        }
        const childMessages = [...childMessagesRead.value].reverse();
        let lastText: string | undefined;
        for (let i = childMessages.length - 1; i >= 0; i--) {
            const msg = childMessages[i]!;
            if (msg.role !== "assistant") {
                continue;
            }
            const textBlocks = msg.content.filter((b): b is TextBlock => b.type === "text");
            if (textBlocks.length === 0) {
                continue;
            }
            const joined = textBlocks.map((b) => b.text).join("");
            if (joined.length > 0) {
                lastText = joined;
                break;
            }
        }

        if (result.stop === "cancelled") {
            return Result.ok({
                text: lastText ?? "[用户停止，无已生成文本]",
                subagentSessionId: childSessionId,
                stopped: true,
                failureReason: SUBAGENT_STOP_REASON_USER,
            });
        }
        const text = result.stop === "completed" && lastText != null ? lastText : `[子代理未完成任务: stop=${result.stop}]`;
        return Result.ok({ text, subagentSessionId: childSessionId });
    }
}
