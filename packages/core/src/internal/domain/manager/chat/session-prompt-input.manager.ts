/**
 * 会话提示词输入组装管理器（R7 · mobile session-prompt-input 与 desktop
 * session-prompt-input.service 的合并单源）：可见会话消息 + worktree/VFS
 * 上下文 → 当前 Agent 的 LLM 输入（real prompt / token count 共用）。
 *
 * 链路与 core runner 同源（run-agent-turn.service.ts:7-9 头注释）：
 * resolveForProject → 可见消息 → workplace 组装 → PromptAssembler.prepare →
 * PromptBuilder.llmInput。零件全部现成（internal manager 直调，不引服务）。
 *
 * 弃权是空值不是异常：六处弃权点（resolve 后 / 可见读中断 / 读后 / 组装中断 /
 * 组装后 / prepare 后）沿 `Result.ok(null)` 返回——调用方判 null 保留旧标签
 * （error-matrix-final R3：异常哨兵退役）。两端 impl 的弃权分支逐字迁移。
 *
 * @module domain/manager/chat/session-prompt-input
 */

import { AbortScopeFactory } from "@/internal/domain/component/abort/abort-scope-factory.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import { VfsRoots } from "@/api/model/vfs/vfs-roots.js";
import { WorkplaceDisplayAssembler } from "@/internal/domain/manager/workplace/assemble-workplace-display.manager.js";
import type { AgentDefinition } from "@/api/model/agent/agent-definition.js";
import type { PromptRenderContext } from "@/api/model/prompt/prompt-render-context.js";
import type { VfsManager } from "@/internal/domain/manager/vfs/vfs.manager.js";
import type { WorkplaceManager } from "@/internal/domain/manager/workplace/workplace.manager.js";
import type { HydratorSkillServiceSlice } from "@/internal/domain/manager/chat/attachment-hydrator.manager.js";
import type { Interrupt } from "@/api/common/errors/outcome.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { SessionPromptInputBundle } from "@/api/model/chat/session-prompt-input-bundle.js";

/** 会话提示词输入组装的产物（形状类型真源在 api/model/chat，此处按原路径再导出保既有 import 方）。 */
export type { SessionPromptInputBundle };

/** build 的分段弃权判据：真值即返回 null 哨兵（run 在途，调用方保留旧标签）。 */
export interface SessionPromptBuildOptions {
    readonly shouldBail?: () => boolean;
}

/** null = build 分段弃权（run 在途，调用方保留旧标签）；弃权走返回值不走异常。 */
export type SessionPromptInputResult = Promise<Result<SessionPromptInputBundle | null, AppError>>;

/** 会话提示词输入组装管理器（编排体；分段弃权判据 shouldBail 逐段挂拦）。 */
export class SessionPromptInputManager {
    /** 可见消息读口（SQL 层滤 hidden；分片判停经 hooks）。 */
    private get messages() { return CoreContainer.get("messageRuntimeService"); }

    /** 会话级 KKV（workplace 组装与 prepare 消费）。 */
    private get sessionKkv() { return CoreContainer.get("sessionKkv"); }

    /** 单树 VFS 读口（vfsManager 行）。 */
    private get vfs(): VfsManager { return CoreContainer.get("vfsManager"); }

    /** workplace 管理器（内部行 workplaceManager；rootPath 是每个用到它的方法的首个参数，调用点按根上传）。 */
    private get workplaceManager(): Pick<WorkplaceManager, "evaluateRuleView"> { return CoreContainer.get("workplaceManager"); }

    /** 技能读窄切片（skillAttach hydrate 用；skills 行，SkillService 结构满足本切片）。 */
    private get skillManager(): HydratorSkillServiceSlice { return CoreContainer.get("skillManager"); }

    /**
   * 组装当前 Agent + 会话的 LLM 输入。已知失败沿 `Result.err`；分段弃权
   * （run 在途）返回 `Result.ok(null)`——弃权是数据不是错误（error-matrix-final R3）。
   */
    async build(scope: { projectId: string; sessionId: string }, definition?: AgentDefinition, options?: SessionPromptBuildOptions): SessionPromptInputResult {
        // 分段弃权：每段之间看一眼「run 是不是已经起步了」。mobile 真机实锤过
        // 这条链会把 POST 派发从 +1.2s 拖到 +19.6s（build 与发送链抢同一条 SQLite
        // 连接），desktop main 是同进程同连接，问题一模一样。
        const shouldBail = options?.shouldBail;

        // 未预传入 definition 时才走 resolver（与双端同款的短路逻辑），
        // 透传 scope.sessionId 让 core 解析链读到会话级绑定。
        let resolved: AgentDefinition;
        if (definition != null) {
            resolved = definition;
        } else {
            const resolvedAgent = await CoreContainer.get("agentRunShared").resolveDefinitionForSession(scope.projectId, scope.sessionId);
            if (!resolvedAgent.ok) { return Result.err(resolvedAgent.error); }
            resolved = resolvedAgent.value.definition;
        }
        if (AbortScopeFactory.bailedInterrupt(shouldBail) != null) { return Result.ok(null); }

        // 只拉可见消息（SQL 层滤 hidden）：chip 的 prompt 组装只消费可见历史，
        // 大会话里 hidden（压缩/置位产物）往往占多数，全量拉回并逐条解压正文
        // 在大会话上是秒级卡顿（与 mobile 同款修法）。
        // 分片判停复用 build 的弃权判据（shouldBail）：run 起步后读口在第一个分片
        // 边界就死，不必等整份可见历史 parse 完；中断返回 null 哨兵。
        const readOptions = shouldBail == null ? undefined : { checkpoint: (): Interrupt | null => AbortScopeFactory.bailedInterrupt(shouldBail) };
        const visibleRead = await this.messages.queryByParams({ sessionId: scope.sessionId, hidden: false }, readOptions);
        if (visibleRead.kind === "failed") { return Result.err(visibleRead.error); }
        if (visibleRead.kind !== "completed") { return Result.ok(null); }
        const visibleMessages = visibleRead.value;
        if (AbortScopeFactory.bailedInterrupt(shouldBail) != null) { return Result.ok(null); }
        const wtRootPath = VfsRoots.sessionWorkplace(scope.projectId, scope.sessionId);
        const wt = this.workplaceManager;
        const vfs = this.vfs;
        // assemble → prepare(S0)，与 agent-runner 同源。workplace 段内部按文件粒度
        // 挂分段弃权判据（2026-09-30 mobile「16s 原子组装段」治本的同款下沉）：
        // run 起步后本刷新在第一个文件边界就死；中止沿 Outcome.cancelled/replaced
        // 返回，此处映射 null 哨兵，读口判 null 的口径不变（error-matrix-final R3）。
        // fingerprint 透传给 ctx——token 估算读数的记忆缓存靠它免掉
        // 重复序列化/计数。
        const workplaceArgs = { sessionKkv: this.sessionKkv, workplace: wt, workplaceRootPath: wtRootPath, vfs, layout: resolved.prompts };
        const assembleOptions = { checkpoint: (): Interrupt | null => AbortScopeFactory.bailedInterrupt(shouldBail) };
        const assembled = await WorkplaceDisplayAssembler.assemble(scope.sessionId, workplaceArgs, assembleOptions);
        if (assembled.kind === "failed") {
            // 组装内的已知失败（如路径解析）沿 Result 返回，
            // 不吞成弃权；收口在 token 读口的 resilient（err → fallback 降级）与
            // preview 的 IPC err 转码。
            return Result.err(assembled.error);
        }
        if (assembled.kind !== "completed") {
            return Result.ok(null);
        }
        const { workplaceDisplay, files: workplaceFiles, prefixPaths, visiblePaths, fingerprint } = assembled.value;
        if (AbortScopeFactory.bailedInterrupt(shouldBail) != null) { return Result.ok(null); }
        const prepareRuntime = {
            sessionId: scope.sessionId,
            sessionKkv: this.sessionKkv,
            vfs,
            seenPaths: prefixPaths,
            // S0 双读（v1.5.30）：attach 去重只吃 full 档，workplace 省略判定吃全量可见档。
            workplaceSeenPaths: visiblePaths,
            extraInfo: resolved.prompts.customAttach,
            now: new Date(),
            workplaceRootPath: wtRootPath,
            // skillAttach hydrate（`$技能` 首次引用附全文），与 agent-runner 同源。
            skills: this.skillManager,
            projectId: scope.projectId,
        };
        const prepared = await CoreContainer.get("promptAssembler").prepare(visibleMessages, prepareRuntime);
        if (!prepared.ok) { return Result.err(prepared.error); }
        const messages = prepared.value;
        if (AbortScopeFactory.bailedInterrupt(shouldBail) != null) { return Result.ok(null); }
        const ctx: PromptRenderContext = {
            workplaceDisplay,
            messages,
            workplaceRootPath: wtRootPath,
            // 结构化文件清单（预览侧 workplace 二级卡数据源）：组装顺产直通。
            workplaceFiles,
            workplaceFingerprint: fingerprint,
        };
        // 预览与 token 计数默认 agentStepIndex 为 0，含 once dynamic 块。
        const built = await CoreContainer.get("promptBuilder").llmInput(resolved.prompts, ctx);
        if (!built.ok) { return Result.err(built.error); }
        return Result.ok({ definition: resolved, layout: resolved.prompts, ctx, input: built.value });
    }
}
