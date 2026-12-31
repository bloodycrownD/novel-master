/**
 * 提示词上下文收集：一步请求要拼进提示词的数据都在这里取——常驻工作区前缀（评估规则、读文件）、
 * 时间与文件树（run 侧按回合取一次）、附件水合（`PromptAssembler.prepare`）。产出 {@link PromptContext}，
 * 里面全是取好的数据；拼接由 SessionPromptInputManager 做，它不碰文件。
 * agent-runner 每个 step 经 {@link PromptContextManager.collect} 调它（在途请求，可中止）；
 * 预览与 token 读口经 {@link PromptContextManager.build} 调它（由本类解析 agent、读可见消息、取生效技能）。
 *
 * @module domain/manager/chat/prompt-context
 */

import type { Session } from "@/api/model/session/session.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import { assert } from "@/api/common/util/assert.js";
import { VfsRoots } from "@/api/model/vfs/vfs-roots.js";
import { WorkplaceDisplayAssembler, type AssembleWorkplaceDisplayResult } from "@/internal/domain/manager/workplace/assemble-workplace-display.manager.js";
import type { AgentPromptLayout } from "@/api/model/prompt/agent-prompt-layout.js";
import type { NovelMasterChatMessage } from "@/api/model/message/message.js";
import type { Skill } from "@/api/model/skills/skill.js";
import type { VfsPathPrefixes } from "@/internal/domain/component/vfs/vfs-path-scope.policy.js";
import { SKILL_TOOL_NAME } from "@/internal/domain/model/tool/tool.js";
import type { Interrupt, Outcome } from "@/api/common/errors/outcome.js";
import { Cancelled, Completed } from "@/api/common/errors/outcome.js";
import type { AbortScope } from "@/api/common/cancel/abort-scope.js";
import { AbortScopeFactory } from "@/api/common/cancel/abort-scope-factory.js";
import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { SessionPromptInputBundle } from "@/api/model/chat/session-prompt-input-bundle.js";

/** 一步请求的提示词上下文：全部是取好的数据，拼接不再碰文件。 */
export interface PromptContext {
    /** 常驻工作区前缀：展示文本、结构化文件清单、去重路径、指纹。 */
    readonly workplace: AssembleWorkplaceDisplayResult;
    /** 水合后的可见消息（附件与技能全文已回填）。 */
    readonly messages: readonly NovelMasterChatMessage[];
    /** 要列进技能索引段的生效技能（技能对象本身）；缺省或为空不产生技能索引段。 */
    readonly skills?: readonly Skill[];
    /** 宏展开用的时间：run 侧是回合快照，读口是现取。 */
    readonly now: Date;
    /** 布局用到 `$filetree` 时的文件树：run 侧是回合快照，读口是现取；布局没用到则缺省。 */
    readonly filetree?: string;
}

/** 收集入参：会话、工作区在哪、可见范围、本步可见消息、所属回合。 */
export interface PromptContextParams {
    /** file_cache 归属的会话。 */
    readonly sessionId: string;
    readonly projectId: string;
    /** 规则评估与文件读取的会话工作区根；子 agent 时是父会话的工作区。 */
    readonly workplaceRootPath: string;
    /** agent 链的可见范围：工作区回填与附件回填先过路径闸；不传不限制。 */
    readonly allowedPaths?: VfsPathPrefixes;
    readonly layout: AgentPromptLayout;
    /** 本步可见消息（读口已在 SQL 层滤掉 hidden）。 */
    readonly visible: readonly NovelMasterChatMessage[];
    readonly skills?: readonly Skill[];
    /**
     * 所属回合（run 的 id）。传了：时间与 `$filetree` 在本回合第一次用到时取一次、回合内复用
     * （每步请求是上一步的纯追加，provider 前缀缓存才命中）；读口不传，每次现取。
     */
    readonly runId?: string;
}

export class PromptContextManager extends BaseManager {
    protected readonly row = "promptContextManager";

    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get messageRepository() { return this.container.get("messageRepository"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get agentManager() { return this.container.get("agentManager"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get agentTools() { return this.container.get("agentTools"); }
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
    private get promptEngine() { return this.container.get("sessionPromptInputManager"); }

    /** 回合快照，按 runId 记：时间与（用到的）文件树各一份；run 结束由 agent-runner 调 {@link releaseRun} 清掉。 */
    private readonly turnNow = new Map<string, Date>();
    private readonly turnFiletree = new Map<string, string>();

    /** 本回合的时间：第一次调用时取一次，回合内复用。 */
    // nm-style: keep-public — 负责人拍板：回合快照的两个计算函数单列、各带缓存语义，不内联。
    private getNow(runId: string): Date {
        let now = this.turnNow.get(runId);
        if (now == null) {
            now = new Date();
            this.turnNow.set(runId, now);
        }
        return now;
    }

    /** 文件树：给了 runId 就是本回合的快照（第一次用时渲染一次、回合内复用）；没给就现取。 */
    // nm-style: keep-public — 同 getNow：负责人拍板单列，不内联。
    private async getFiletree(runId: string | undefined, workplaceRootPath: string): Promise<Result<string, AppError>> {
        let rendered = runId == null ? undefined : this.turnFiletree.get(runId);
        if (rendered == null) {
            const result = await this.workplaceManager.renderFileTree(workplaceRootPath);
            if (!result.ok) {
                return Result.err(result.error);
            }
            if (runId != null) {
                this.turnFiletree.set(runId, result.value);
            }
            rendered = result.value;
        }
        return Result.ok(rendered);
    }

    /** run 结束时清掉该回合的快照。 */
    // nm-style: keep-public — 负责人拍板：回合快照的清理入口，agent-runner 在 run 结束时跨类调用，无法内联。
    releaseRun(runId: string): void {
        this.turnNow.delete(runId);
        this.turnFiletree.delete(runId);
    }

    /**
     * 读口入口（预览 / 占用读数）：解析 agent、读可见消息、取生效技能、收集上下文，再交引擎拼接。
     * 读口看到的是会话自己的工作区、不限路径，每一步都现取（不传 runId、没有中止点，产物一定非空）。
     * 调用方手里已有会话行。
     */
    async build(session: Session): Promise<Result<SessionPromptInputBundle, AppError>> {
        // nm-style: keep-branch — 前置检查：其后是整个读口主体，倒挂没有意义，主体保持平铺。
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
        // 技能索引与 skill 工具同进退：agent 的工具名单里没有 skill 就不列；名单里有则列全部生效技能。
        let skills: readonly Skill[] | undefined;
        if (this.agentTools.resolveNames(found.value).has(SKILL_TOOL_NAME)) {
            const effective = await this.skillManager.queryValidSkillByProjectId(session.projectId);
            if (!effective.ok) {
                return Result.err(effective.error);
            }
            skills = effective.value.filter((skill) => skill.effective);
        }
        const request = this.collect({
            sessionId: session.id,
            projectId: session.projectId,
            workplaceRootPath: VfsRoots.sessionWorkplace(session.projectId, session.id),
            layout: found.value.prompts,
            visible: visibleRead.value,
            skills,
        });
        const collected = await request.result;
        // build 从不 abort：在途请求只会落完成分支。
        assert(collected.kind === "completed", "[invariant] context collection aborted although build never aborts");
        if (!collected.value.ok) {
            return Result.err(collected.value.error);
        }
        const assembled = await this.promptEngine.assemble({ layout: found.value.prompts, context: collected.value.value });
        if (!assembled.ok) {
            return Result.err(assembled.error);
        }
        return Result.ok({ definition: found.value, layout: assembled.value.layout, renderContext: assembled.value.renderContext, input: assembled.value.input });
    }

    /**
     * 收集一步请求的提示词上下文。同步交出在途请求：已知失败是 `Result.err`；调用方 `abort()` 后结果
     * 立刻落「已取消」，收集体在下一个文件边界自行停下（自己的本地作用域，不从入参接收中止判据）。
     */
    collect(params: PromptContextParams): InFlightRequest<Result<PromptContext, AppError>> {
        const controller = new AbortController();
        const cancelled = new Promise<Outcome<Result<PromptContext, AppError>>>((resolve) => controller.signal.addEventListener("abort", () => resolve(new Cancelled("user-stop")), { once: true }));
        const computed = this.collectInput(params, AbortScopeFactory.fromController(controller)).then((value): Outcome<Result<PromptContext, AppError>> => "kind" in value ? value : new Completed(value));
        return { result: Promise.race([computed, cancelled]), abort: () => controller.abort() };
    }

    // nm-style: keep-public — 在途请求必须同步交出，收集体只能另成一个异步方法，内联不了（同 PromptUsageManager.read）。
    /** 收集体；`scope` 是本地作用域：被 abort 后在下一个文件边界停下，返回中断。 */
    private async collectInput(params: PromptContextParams, scope: AbortScope): Promise<Result<PromptContext, AppError> | Interrupt> {
        const { sessionId, projectId, layout, visible, workplaceRootPath, allowedPaths, skills, runId } = params;
        const now = runId == null ? new Date() : this.getNow(runId);
        // 文件树只有布局用到 `$filetree` 才需要：先看附加信息，再看动态块。
        const macroParts: string[] = [layout.customAttach ?? "", ...layout.dynamic.map((block) => block.content)];
        let filetree: string | undefined;
        if (macroParts.join("\n").includes("$filetree")) {
            const rendered = await this.getFiletree(runId, workplaceRootPath);
            if (!rendered.ok) {
                return Result.err(rendered.error);
            }
            filetree = rendered.value;
        }
        // 规则评估按 workplaceRootPath（子 agent 时 = 父工作区）；file_cache 按 session 自身（子会话缓存隔离）。
        const display = await WorkplaceDisplayAssembler.assemble(sessionId, { workplace: this.workplaceManager, workplaceRootPath, vfs: this.vfsManager, allowedPaths, layout }, { checkpoint: () => scope.checkpoint() });
        // 组装内的已知失败（如路径解析）沿 Result 返回，不吞成中止。
        if (display.kind === "failed") {
            return Result.err(display.error);
        }
        if (display.kind !== "completed") {
            return display;
        }
        const stoppedBeforeHydrate = scope.checkpoint();
        // nm-style: keep-branch — 中止观察点：被 abort 就早退，主体（水合）保持平铺，倒挂没有意义。
        if (stoppedBeforeHydrate != null) {
            return stoppedBeforeHydrate;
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
            seenPaths: display.value.prefixPaths,
            workplaceSeenPaths: display.value.visiblePaths,
            extraInfo: layout.customAttach,
            now,
            workplaceRootPath,
            filetree,
            // 技能读口不经过工具上下文：显式 `$技能` 引用不受工具禁用影响。
            skills: this.skillManager,
        });
        if (!prepared.ok) {
            return Result.err(prepared.error);
        }
        return Result.ok({ workplace: display.value, messages: prepared.value, skills, now, filetree });
    }
}
