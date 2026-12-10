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

import { AbortScopeFactory } from "@/internal/domain/component/abort/create-abort-scope.js";
import { AgentProjectResolver } from "@/internal/domain/manager/agent/resolve-agent-for-project.manager.js";
import type { AgentRunDeps } from "@/internal/domain/manager/agent/agent-run-shared.manager.js";
import { VfsRoots } from "@/api/model/vfs/vfs-roots.js";
import { WorkplaceDisplayAssembler } from "@/internal/domain/manager/workplace/assemble-workplace-display.manager.js";
import { PromptAssembler } from "@/internal/domain/manager/chat/prompt-assembler.manager.js";
import { PromptBuilder } from "@/internal/domain/manager/prompt/render-prompt.manager.js";
import type { AgentDefinition } from "@/api/model/agent/agent-definition.js";
import type { AgentPromptLayout } from "@/api/model/prompt/agent-prompt-layout.js";
import type { PromptLlmInput, PromptRenderContext } from "@/api/model/prompt/prompt-render-context.js";
import type { ChatMessageData } from "@/api/model/chat/message.js";
import type { LongTaskHooks } from "@/api/model/abort/abort-scope.js";
import type { Outcome } from "@/api/common/errors/outcome.js";
import type { VfsService } from "@/internal/domain/model/vfs/vfs-service.js";
import type { WorkplaceService } from "@/internal/domain/model/workplace/workplace.js";
import type { SessionKkvService } from "@/internal/domain/repo/session-kkv/port/session-kkv.port.js";
import type { HydratorSkillServiceSlice } from "@/internal/domain/manager/chat/attachment-hydrator.manager.js";
import type { Interrupt } from "@/api/common/errors/outcome.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";

/** 会话提示词输入组装的产物（real prompt / token count 共用）。 */
export interface SessionPromptInputBundle {
    readonly definition: AgentDefinition;
    readonly layout: AgentPromptLayout;
    readonly ctx: PromptRenderContext;
    readonly input: PromptLlmInput;
}

/** 组装管理器依赖（装配面注入：工厂从 conn/repo 组装，窄切片不引服务端口）。 */
export interface SessionPromptInputManagerDeps {
    /** 项目域 Agent 解析依赖（AgentProjectResolver.resolve 的入参形状）。 */
    readonly agentRun: AgentRunDeps;
    /** 可见消息读口（SQL 层滤 hidden；分片判停经 hooks）。 */
    readonly messages: {
        listBySession(sessionId: string, options?: { includeHidden?: boolean }, hooks?: LongTaskHooks): Promise<Outcome<ChatMessageData[]>>;
    };
    /** 会话级 KKV（workplace 组装与 prepare 消费）。 */
    readonly sessionKkv: SessionKkvService;
    /** 单树 VFS 读口。 */
    readonly vfs: () => VfsService;
    /** 按根路径现建 workplace 服务（desktop runtime.workplace(root) 同款）。 */
    readonly workplaceAt: (root: string) => WorkplaceService;
    /** 技能读窄切片（skillAttach hydrate 用；缺省 = 不 hydrate）。 */
    readonly skills?: () => HydratorSkillServiceSlice;
}

/** build 的分段弃权判据：真值即返回 null 哨兵（run 在途，调用方保留旧标签）。 */
export interface SessionPromptBuildOptions {
    readonly shouldBail?: () => boolean;
}

/** null = build 分段弃权（run 在途，调用方保留旧标签）；弃权走返回值不走异常。 */
export type SessionPromptInputResult = Promise<Result<SessionPromptInputBundle | null, AppError>>;

/** 会话提示词输入组装管理器（编排体；分段弃权判据 shouldBail 逐段挂拦）。 */
export class SessionPromptInputManager {
    constructor(private readonly deps: SessionPromptInputManagerDeps) {}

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
            const resolvedAgent = await AgentProjectResolver.resolve(this.deps.agentRun, scope.projectId, scope.sessionId);
            if (!resolvedAgent.ok) return Result.err(resolvedAgent.error);
            resolved = resolvedAgent.value.definition;
        }
        if (AbortScopeFactory.bailedInterrupt(shouldBail) != null) return Result.ok(null);

        // 只拉可见消息（SQL 层滤 hidden）：chip 的 prompt 组装只消费可见历史，
        // 大会话里 hidden（压缩/置位产物）往往占多数，全量拉回并逐条解压正文
        // 在大会话上是秒级卡顿（与 mobile 同款修法）。
        // 分片判停复用 build 的弃权判据（shouldBail）：run 起步后读口在第一个分片
        // 边界就死，不必等整份可见历史 parse 完；中断返回 null 哨兵。
        const readOptions = shouldBail == null ? undefined : { checkpoint: (): Interrupt | null => AbortScopeFactory.bailedInterrupt(shouldBail) };
        const visibleRead = await this.deps.messages.listBySession(scope.sessionId, { includeHidden: false }, readOptions);
        if (visibleRead.kind === "failed") return Result.err(visibleRead.error);
        if (visibleRead.kind !== "completed") return Result.ok(null);
        const visibleMessages = visibleRead.value;
        if (AbortScopeFactory.bailedInterrupt(shouldBail) != null) return Result.ok(null);
        const wt = this.deps.workplaceAt(VfsRoots.sessionWorkplace(scope.projectId, scope.sessionId));
        const vfs = this.deps.vfs();
        // assemble → prepare(S0)，与 agent-runner 同源。workplace 段内部按文件粒度
        // 挂分段弃权判据（2026-09-30 mobile「16s 原子组装段」治本的同款下沉）：
        // run 起步后本刷新在第一个文件边界就死；中止沿 Outcome.cancelled/replaced
        // 返回，此处映射 null 哨兵，读口判 null 的口径不变（error-matrix-final R3）。
        // fingerprint 透传给 ctx——token 估算读数的记忆缓存靠它免掉
        // 重复序列化/计数。
        const workplaceArgs = { sessionKkv: this.deps.sessionKkv, workplace: wt, vfs, layout: resolved.prompts };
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
        if (AbortScopeFactory.bailedInterrupt(shouldBail) != null) return Result.ok(null);
        const prepareRuntime = {
            sessionId: scope.sessionId,
            sessionKkv: this.deps.sessionKkv,
            vfs,
            seenPaths: prefixPaths,
            // S0 双读（v1.5.30）：attach 去重只吃 full 档，workplace 省略判定吃全量可见档。
            workplaceSeenPaths: visiblePaths,
            extraInfo: resolved.prompts.customAttach,
            now: new Date(),
            workplace: wt,
            // skillAttach hydrate（`$技能` 首次引用附全文），与 agent-runner 同源。
            skills: this.deps.skills?.(),
            projectId: scope.projectId,
        };
        const prepared = await PromptAssembler.prepare(visibleMessages, prepareRuntime);
        if (!prepared.ok) return Result.err(prepared.error);
        const messages = prepared.value;
        if (AbortScopeFactory.bailedInterrupt(shouldBail) != null) return Result.ok(null);
        const ctx: PromptRenderContext = {
            workplaceDisplay,
            messages,
            workplace: wt,
            vfs,
            // 结构化文件清单（预览侧 workplace 二级卡数据源）：组装顺产直通。
            workplaceFiles,
            workplaceFingerprint: fingerprint,
        };
        // 预览与 token 计数默认 agentStepIndex 为 0，含 once dynamic 块。
        const built = await PromptBuilder.llmInput(resolved.prompts, ctx);
        if (!built.ok) return Result.err(built.error);
        return Result.ok({ definition: resolved, layout: resolved.prompts, ctx, input: built.value });
    }
}
