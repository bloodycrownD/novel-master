/**
 * 提示词输入引擎：一步请求的逻辑输入只在这里组装——常驻工作区前缀（workplace）→
 * 附件水合（`PromptAssembler.prepare`）→ 渲染（`PromptBuilder.llmInput`）。
 * agent-runner 每个 step 经 {@link SessionPromptInputManager.assemble} 调它（消息自己带进来）；
 * 预览与 token 读口经 {@link SessionPromptInputManager.build} 调它（由本类解析 agent、读可见消息）。
 *
 * `assemble` 返回在途请求：run 侧在运行器中止时 `abort()`，组装体在下一个文件边界停下；
 * 读口（预览 / token 标签）从不 abort，等结果落完成分支。
 *
 * @module domain/manager/chat/session-prompt-input
 */

import type { LlmRequestContent } from "@/api/model/llm/index.js";
import type { Session } from "@/api/model/session/session.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import { assert } from "@/api/common/util/assert.js";
import { VfsRoots } from "@/api/model/vfs/vfs-roots.js";
import { WorkplaceDisplayAssembler } from "@/internal/domain/manager/workplace/assemble-workplace-display.manager.js";
import type { AgentPromptLayout } from "@/api/model/prompt/agent-prompt-layout.js";
import type { PromptRenderContext, PromptSkillIndexEntry } from "@/api/model/prompt/prompt-render-context.js";
import type { NovelMasterChatMessage } from "@/api/model/message/message.js";
import type { VfsPathPrefixes } from "@/internal/domain/component/vfs/vfs-path-scope.policy.js";
import type { Interrupt, Outcome } from "@/api/common/errors/outcome.js";
import { Cancelled, Completed } from "@/api/common/errors/outcome.js";
import type { AbortScope } from "@/api/common/cancel/abort-scope.js";
import { AbortScopeFactory } from "@/api/common/cancel/abort-scope-factory.js";
import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { SessionPromptInputBundle } from "@/api/model/chat/session-prompt-input-bundle.js";

/** 一步请求的组装入参：会话与工作区、本步可见消息、所属回合。 */
export interface PromptInputParams {
    /** file_cache 归属的会话。 */
    readonly sessionId: string;
    readonly projectId: string;
    /** 规则评估与文件读取的会话工作区根；子 agent 时是父会话的工作区。 */
    readonly workplaceRootPath: string;
    readonly layout: AgentPromptLayout;
    /** 本步可见消息（读口已在 SQL 层滤掉 hidden）。 */
    readonly visible: readonly NovelMasterChatMessage[];
    /** agent 链传会话可见前缀，workplace 回填读取先过路径闸；不传不限制。 */
    readonly allowedPaths?: VfsPathPrefixes;
    /**
     * 所属回合（run 的 id）。传了：时间与 `$filetree` 在本回合第一次用到时取一次、回合内复用
     * （每步请求是上一步的纯追加，provider 前缀缓存才命中）；读口不传，宏展开时实时计算。
     */
    readonly runId?: string;
    readonly skillsIndex?: readonly PromptSkillIndexEntry[];
    /** 本步在回合里的序号，决定 once 类动态块是否渲染；缺省 0。 */
    readonly agentStepIndex?: number;
}

/** 组装产物；`build` 在此基础上再带 agent 定义。 */
export interface SessionPromptInput {
    readonly layout: AgentPromptLayout;
    readonly renderContext: PromptRenderContext;
    readonly input: LlmRequestContent;
}

export class SessionPromptInputManager extends BaseManager {
    protected readonly row = "sessionPromptInputManager";

    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get messageRepository() { return this.container.get("messageRepository"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get agentManager() { return this.container.get("agentManager"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get sessionKkv() { return this.container.get("sessionKkv"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get vfsManager() { return this.container.get("vfsManager"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get workplaceManager() { return this.container.get("workplaceManager"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get skillManager() { return this.container.get("skillManager"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get promptAssembler() { return this.container.get("promptAssembler"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get promptBuilder() { return this.container.get("promptBuilder"); }

    /** 回合快照，按 runId 记：时间与（用到的）文件树各一份；run 结束由 agent-runner 调 {@link releaseRun} 清掉。 */
    private readonly turnNow = new Map<string, Date>();
    private readonly turnFiletree = new Map<string, string>();

    /** 本回合的时间：第一次调用时取一次，回合内复用。 */
    // nm-style: keep-public — 负责人拍板：回合快照的两个计算函数单列、各带缓存语义，不内联进 assemble。
    private getNow(runId: string): Date {
        let now = this.turnNow.get(runId);
        if (now == null) {
            now = new Date();
            this.turnNow.set(runId, now);
        }
        return now;
    }

    /** 本回合的文件树：第一次调用时渲染一次，回合内复用。 */
    // nm-style: keep-public — 同 getNow：负责人拍板单列，不内联。
    private async getFiletree(runId: string, workplaceRootPath: string): Promise<Result<string, AppError>> {
        let cached = this.turnFiletree.get(runId);
        if (cached == null) {
            const rendered = await this.workplaceManager.renderFileTree(workplaceRootPath);
            if (!rendered.ok) {
                return Result.err(rendered.error);
            }
            this.turnFiletree.set(runId, rendered.value);
            cached = rendered.value;
        }
        return Result.ok(cached);
    }

    /** run 结束时清掉该回合的快照。 */
    // nm-style: keep-public — 负责人拍板：回合快照的清理入口，agent-runner 在 run 结束时跨类调用，无法内联。
    releaseRun(runId: string): void {
        this.turnNow.delete(runId);
        this.turnFiletree.delete(runId);
    }

    /** 解析 agent、读可见消息，再走 {@link assemble}（无中止点，产物一定非空）。调用方手里已有会话行。 */
    async build(session: Session): Promise<Result<SessionPromptInputBundle, AppError>> {
        // nm-style: keep-branch — 前置检查：其后是整个组装主体，倒挂没有意义，主体保持平铺。
        if (session.agentId == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found or unconfigured: ${session.id}`, kind: "session", id: session.id }));
        }
        const found = await this.agentManager.queryMergedById(session.projectId, session.agentId);
        if (!found.ok) {
            return Result.err(found.error);
        }
        // 只拉可见消息：大会话里 hidden（压缩 / 置位产物）往往占多数，全量拉回并逐条解压是秒级卡顿。
        const visibleRead = await this.messageRepository.queryByParams({ sessionId: session.id, hidden: false });
        if (!visibleRead.ok) {
            return Result.err(visibleRead.error);
        }
        const request = this.assemble({
            sessionId: session.id,
            projectId: session.projectId,
            workplaceRootPath: VfsRoots.sessionWorkplace(session.projectId, session.id),
            layout: found.value.prompts,
            visible: visibleRead.value,
        });
        const assembled = await request.result;
        // build 从不 abort：在途请求只会落完成分支。
        assert(assembled.kind === "completed", "[invariant] assemble aborted although build never aborts");
        if (!assembled.value.ok) {
            return Result.err(assembled.value.error);
        }
        const { layout, renderContext, input } = assembled.value.value;
        return Result.ok({ definition: found.value, layout, renderContext, input });
    }

    /**
     * 组装一步请求的逻辑输入。同步交出在途请求：已知失败是 `Result.err`；调用方 `abort()` 后结果
     * 立刻落「已取消」，组装体在下一个文件边界自行停下（引擎自己的本地作用域，不从入参接收中止判据）。
     */
    assemble(params: PromptInputParams): InFlightRequest<Result<SessionPromptInput, AppError>> {
        const controller = new AbortController();
        const cancelled = new Promise<Outcome<Result<SessionPromptInput, AppError>>>((resolve) => controller.signal.addEventListener("abort", () => resolve(new Cancelled("user-stop")), { once: true }));
        const computed = this.assembleInput(params, AbortScopeFactory.fromController(controller)).then((value): Outcome<Result<SessionPromptInput, AppError>> => "kind" in value ? value : new Completed(value));
        return { result: Promise.race([computed, cancelled]), abort: () => controller.abort() };
    }

    // nm-style: keep-public — 在途请求必须同步交出，组装体只能另成一个异步方法，内联不了（同 PromptUsageManager.read）。
    /** 组装体；`scope` 是引擎自己的本地作用域：被 abort 后在下一个文件边界停下，返回中断。 */
    private async assembleInput(params: PromptInputParams, scope: AbortScope): Promise<Result<SessionPromptInput, AppError> | Interrupt> {
        const { sessionId, projectId, layout, visible } = params;
        // 回合快照只对 run 侧生效（传了 runId）；读口不传，时间与文件树在宏展开时实时取。
        const now = params.runId == null ? undefined : this.getNow(params.runId);
        // 文件树只有布局用到 `$filetree` 才需要：先看附加信息，再看启用时的动态块。
        const macroParts: string[] = [];
        if (typeof layout.customAttach === "string") {
            macroParts.push(layout.customAttach);
        }
        if (layout.dynamicEnabled === true) {
            macroParts.push(...layout.dynamic.map((block) => block.content));
        }
        let filetree: string | undefined;
        if (params.runId != null && macroParts.join("\n").includes("$filetree")) {
            const rendered = await this.getFiletree(params.runId, params.workplaceRootPath);
            if (!rendered.ok) {
                return Result.err(rendered.error);
            }
            filetree = rendered.value;
        }
        const workplaceDeps = { workplace: this.workplaceManager, workplaceRootPath: params.workplaceRootPath, vfs: this.vfsManager, allowedPaths: params.allowedPaths, layout };
        const workplace = await WorkplaceDisplayAssembler.assemble(sessionId, workplaceDeps, { checkpoint: () => scope.checkpoint() });
        // 组装内的已知失败（如路径解析）沿 Result 返回，不吞成中止。
        if (workplace.kind === "failed") {
            return Result.err(workplace.error);
        }
        if (workplace.kind !== "completed") {
            return workplace;
        }
        const { workplaceDisplay, files, prefixPaths, visiblePaths, fingerprint } = workplace.value;
        const stoppedAfterWorkplace = scope.checkpoint();
        // nm-style: keep-branch — 中止观察点：被 abort 就早退，主体（水合 + 渲染）保持平铺，倒挂没有意义。
        if (stoppedAfterWorkplace != null) {
            return stoppedAfterWorkplace;
        }

        // assemble 先于 prepare：常驻前缀计入 seen，附件去重与最终提示词的可见序一致。
        // seenPaths 只吃 full 档（attach 去重）；workplaceSeenPaths 吃全量可见档（workplace 省略判定）。
        const prepared = await this.promptAssembler.prepare(visible, {
            sessionId,
            projectId,
            sessionKkv: this.sessionKkv,
            vfs: this.vfsManager,
            // 智能体链传会话可见前缀：越界的附件按读失败 / 空清单处理。
            allowedPaths: params.allowedPaths,
            seenPaths: prefixPaths,
            workplaceSeenPaths: visiblePaths,
            extraInfo: layout.customAttach,
            now,
            workplaceRootPath: params.workplaceRootPath,
            filetree,
            // 技能读口不经过工具上下文：显式 `$技能` 引用不受工具禁用影响。
            skills: this.skillManager,
        });
        if (!prepared.ok) {
            return Result.err(prepared.error);
        }
        const stoppedAfterPrepare = scope.checkpoint();
        // nm-style: keep-branch — 中止观察点，同上。
        if (stoppedAfterPrepare != null) {
            return stoppedAfterPrepare;
        }

        const renderContext: PromptRenderContext = {
            workplaceDisplay,
            messages: prepared.value,
            workplaceRootPath: params.workplaceRootPath,
            // 结构化文件清单（预览侧 workplace 二级卡数据源）。
            workplaceFiles: files,
            // 组装指纹：token 估算读数的记忆缓存靠它免掉重复序列化 / 计数。
            workplaceFingerprint: fingerprint,
            now,
            filetree,
            skillsIndex: params.skillsIndex,
        };
        const built = await this.promptBuilder.llmInput(layout, renderContext, { agentStepIndex: params.agentStepIndex ?? 0 });
        if (!built.ok) {
            return Result.err(built.error);
        }
        return Result.ok({ layout, renderContext, input: built.value });
    }
}
