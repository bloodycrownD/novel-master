/**
 * 提示词输入引擎：一步请求的逻辑输入只在这里组装——常驻工作区前缀（workplace）→
 * 附件水合（`PromptAssembler.prepare`）→ 渲染（`PromptBuilder.llmInput`）。
 * agent-runner 每个 step 经 {@link SessionPromptInputManager.assemble} 调它（消息自己带进来）；
 * 预览与 token 读口经 {@link SessionPromptInputManager.build} 调它（由本类解析 agent、读可见消息）。
 *
 * 中止走返回值不走异常：`assemble` 的 `checkpoint` 命中即返回 `null`，由调用方按各自口径收尾。
 * 只有 run 侧会中止；读口（预览 / token 标签）没有中止点，组装只有几毫秒，不要这次读数时
 * 由调用方把结果丢掉。
 *
 * @module domain/manager/chat/session-prompt-input
 */

import type { LlmRequestContent } from "@/api/model/llm/index.js";
import type { SessionScope } from "@/api/model/session/session-scope.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import { assert } from "@/api/common/util/assert.js";
import { VfsRoots } from "@/api/model/vfs/vfs-roots.js";
import { WorkplaceDisplayAssembler } from "@/internal/domain/manager/workplace/assemble-workplace-display.manager.js";
import type { AgentDefinition } from "@/api/model/agent/agent-definition.js";
import type { AgentPromptLayout } from "@/api/model/prompt/agent-prompt-layout.js";
import type { PromptRenderContext, PromptSkillIndexEntry } from "@/api/model/prompt/prompt-render-context.js";
import type { NovelMasterChatMessage } from "@/api/model/message/message.js";
import type { VfsPathPrefixes } from "@/internal/domain/component/vfs/vfs-path-scope.policy.js";
import type { Interrupt } from "@/api/common/errors/outcome.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { SessionPromptInputBundle } from "@/api/model/chat/session-prompt-input-bundle.js";

/** 一步请求的组装入参：会话与工作区、本步可见消息、回合快照。 */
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
    /** 回合快照：宏展开用的时间与 `$filetree` 预渲染结果；不传则渲染时现取。 */
    readonly now?: Date;
    readonly filetree?: string;
    readonly skillsIndex?: readonly PromptSkillIndexEntry[];
    /** 本步在回合里的序号，决定 once 类动态块是否渲染；缺省 0。 */
    readonly agentStepIndex?: number;
    /** 组装段之间的中止检查：返回非空即中止。 */
    readonly checkpoint: () => Interrupt | null;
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
    private get agentResolveManager() { return this.container.get("agentResolveManager"); }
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

    /** 解析 agent、读可见消息，再走 {@link assemble}（无中止点，产物一定非空）。 */
    async build(scope: SessionScope, definition?: AgentDefinition): Promise<Result<SessionPromptInputBundle, AppError>> {
        let resolved = definition;
        if (resolved == null) {
            const found = await this.agentResolveManager.resolveDefinitionForSession(scope.projectId, scope.sessionId);
            if (!found.ok) { return Result.err(found.error); }
            resolved = found.value.definition;
        }
        // 只拉可见消息：大会话里 hidden（压缩 / 置位产物）往往占多数，全量拉回并逐条解压是秒级卡顿。
        const visibleRead = await this.messageRepository.queryByParams({ sessionId: scope.sessionId, hidden: false });
        if (!visibleRead.ok) { return Result.err(visibleRead.error); }
        const assembled = await this.assemble({
            sessionId: scope.sessionId,
            projectId: scope.projectId,
            workplaceRootPath: VfsRoots.sessionWorkplace(scope.projectId, scope.sessionId),
            layout: resolved.prompts,
            visible: visibleRead.value,
            checkpoint: () => null,
        });
        // build 的检查点恒为「不中止」，assemble 不会返回 null。
        assert(assembled != null, "[invariant] assemble aborted without a checkpoint source");
        if (!assembled.ok) { return Result.err(assembled.error); }
        const { layout, renderContext, input } = assembled.value;
        return Result.ok({ definition: resolved, layout, renderContext, input });
    }

    /**
     * 组装一步请求的逻辑输入。已知失败沿 `Result.err`；`checkpoint` 命中返回 `null`（中止是数据不是错误）。
     * workplace 段内部按文件粒度调 `checkpoint`，中止后第一个文件边界就停。
     */
    async assemble(params: PromptInputParams): Promise<Result<SessionPromptInput, AppError> | null> {
        const { sessionId, projectId, layout, visible, checkpoint } = params;
        const workplaceDeps = { workplace: this.workplaceManager, workplaceRootPath: params.workplaceRootPath, vfs: this.vfsManager, allowedPaths: params.allowedPaths, layout };
        const workplace = await WorkplaceDisplayAssembler.assemble(sessionId, workplaceDeps, { checkpoint });
        // 组装内的已知失败（如路径解析）沿 Result 返回，不吞成中止。
        if (workplace.kind === "failed") { return Result.err(workplace.error); }
        if (workplace.kind !== "completed") { return null; }
        const { workplaceDisplay, files, prefixPaths, visiblePaths, fingerprint } = workplace.value;
        if (checkpoint() != null) { return null; }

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
            now: params.now ?? new Date(),
            workplaceRootPath: params.workplaceRootPath,
            filetree: params.filetree,
            // 技能读口不经过工具上下文：显式 `$技能` 引用不受工具禁用影响。
            skills: this.skillManager,
        });
        if (!prepared.ok) { return Result.err(prepared.error); }
        if (checkpoint() != null) { return null; }

        const renderContext: PromptRenderContext = {
            workplaceDisplay,
            messages: prepared.value,
            workplaceRootPath: params.workplaceRootPath,
            // 结构化文件清单（预览侧 workplace 二级卡数据源）。
            workplaceFiles: files,
            // 组装指纹：token 估算读数的记忆缓存靠它免掉重复序列化 / 计数。
            workplaceFingerprint: fingerprint,
            now: params.now,
            filetree: params.filetree,
            skillsIndex: params.skillsIndex,
        };
        const built = await this.promptBuilder.llmInput(layout, renderContext, { agentStepIndex: params.agentStepIndex ?? 0 });
        if (!built.ok) { return Result.err(built.error); }
        return Result.ok({ layout, renderContext, input: built.value });
    }
}
