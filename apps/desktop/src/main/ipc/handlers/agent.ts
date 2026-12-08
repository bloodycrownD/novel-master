/**
 * Agent IPC handlers — run turn, resolve current, picker list/set.
 *
 * @module ipc/handlers/agent
 */

import { SavedModelDisplayName } from "@novel-master/core/model/provider";
import { agentRulesService } from "@novel-master/core/service/agent";
import { EVENT_AGENT_RUN_FAILED, EVENT_AGENT_RUN_FINISHED, EVENT_AGENT_RUN_STARTED, type AgentRunFailedPayload, type AgentRunFinishedPayload, type AgentRunStartedPayload } from "@novel-master/core/model/events";
import { type SimpleEventBus } from "@novel-master/core/common";
import type {
    AgentAbortRequest,
    AgentListPickerResponse,
    AgentResolveCurrentResponse,
    AgentRunIsActiveRequest,
    AgentRunRequest,
    AgentSetCurrentRequest,
    IpcResult,
    ModelListPickerResponse,
    ModelSetCurrentRequest,
} from "../../../../shared/ipc-types.js";
import { coreT } from "../../../../shared/logic/core-i18n.js";
import { DesktopRuntimeSingleton } from "../../runtime/desktop-runtime-singleton.js";
import type { DesktopNovelMasterRuntime } from "../../runtime/desktop-runtime-singleton.js";
import { AgentRunService } from "../../services/agent-run.service.js";
import { agentActivityService as agentActivity } from "@novel-master/core/service/agent";
import { LogFactory } from "@novel-master/core/common";
import { AppError, Result } from "@novel-master/core/common";
import { FormatIpcError } from "../format-ipc-error.js";
import { IpcResults } from "../ipc-result.js";
import { UserMessageAppendedForwarder } from "../forward-user-message-appended.js";

const log = LogFactory.create("desktop.ipc.agent");

/**
 * activeRuns 条目。
 *
 * - `runId`：RUN_STARTED 到达后回填。前奏期（core 还在 backfill/装配）为 null。
 * - `terminalSeen`：已收到过「匹配本 entry 的」终态事件（FINISHED/FAILED）。
 */
type RunEntry = { runId: string | null; terminalSeen: boolean };

const activeRuns = new Map<string, RunEntry>();
/** abort 删除 activeRuns 后仍用于 FINISHED/FAILED 与 runId 匹配。 */
const sessionRunIds = new Map<string, string>();

/** agent 运行时装配槽（模块内 holder，对象管理）：生命周期订阅与 token 补跑注入。 */
const agentRuntime = {
    /** 生命周期订阅（attach 时整体换新，teardown 时逐个 unsubscribe 后清空）。 */
    lifecycleSubs: [] as Array<{ unsubscribe: () => void }>,
};

/**
 * 「run 结束后补跑一次 token 读口」的注入口（r3-dt-align 第 4 层）。
 *
 * 为什么是**注入口**而不是本模块直接 import 读口 service：import 方向写死
 * 单向 `chat-prompt-tokens.service → agent.ts`（第 1 层的判活源在本模块
 * 导出）。若这里再反向 import 读口 service，两个模块就成环——依赖环在
 * 增删导出时极难察觉（ESM 靠函数声明提升侥幸能跑），所以改成读口侧把自己
 * 的补跑实现注册进来，运行时序完全不变。
 */
type RunFinishedTokenStatsRefresh = (payload: {
    readonly sessionId: string;
    readonly projectId: string;
}) => void;

/** run 结束后补跑 token 读口的注入实现槽（模块内 holder，对象管理；null = 未注入）。 */
const tokenStatsRefreshSlot = {
    refresh: null as RunFinishedTokenStatsRefresh | null,
};

// namespace 要求单一连续块：模块级状态从函数区中段上移到文件头（仍为文件私有，语义不变）。
// Object namespace 转换（原 namespace 体内私有成员上移到模块顶层，语义不变）。

/** 展示层模型解析三态（模型开关 spec §5.3）：存在/已关闭/不存在；err 只留给仓储与服务商 IO 失败。 */
type ResolvedModelLabel = { label: string; enabled: boolean; exists: boolean };

async function resolveModelLabel(rt: DesktopNovelMasterRuntime, savedModelId: string): Promise<Result<ResolvedModelLabel, AppError>> {
    const saved = await rt.providerModels.getSavedById(savedModelId);
    if (!saved.ok) return Result.err(saved.error);
    // 不存在（悬空引用）：占位 label + exists:false，展示层一律 Result.ok——报错只在两个执行落点（request / run 前奏）。
    if (saved.value == null) {
        return Result.ok({ label: coreT({key: "ui.provider.model_missing"}), enabled: false, exists: false });
    }
    const provider = await rt.providers.get(saved.value.providerId);
    if (!provider.ok) return Result.err(provider.error);
    return Result.ok({ label: SavedModelDisplayName.format(provider.value.displayName, saved.value.modelName), enabled: saved.value.enabled, exists: true });
}

function finishTrackedRun(sessionId: string, runId: string): void {
    const entry = activeRuns.get(sessionId);
    const trackedRunId = entry?.runId ?? sessionRunIds.get(sessionId);
    // r3-run-1 步骤 3：core 前奏期命中检查点 / 前奏抛错时发的终态事件 runId 是
    // 空串（''）——此刻 RUN_STARTED 还没到，entry.runId 仍是 null，
    // trackedRunId 落成 undefined（或上一轮遗留的真实 id），与 '' 不相等会被
    // 静默丢弃 → refcount 永久泄漏、后续全部 AGENT_BUSY。这里显式放行
    // 「runId 为空串且本 entry 尚无真实 runId」这一种前奏终态形态。
    //
    // 必须要求 entry != null：entry 已经不在表里说明 .finally（或外层 catch）
    // 已经做过一次清理与递减，此时再减就是双递减。
    const isPreludeTerminal = runId === "" && entry != null && entry.runId == null;
    if (trackedRunId !== runId && !isPreludeTerminal) {
        return;
    }
    if (entry != null) {
        entry.terminalSeen = true;
    }
    activeRuns.delete(sessionId);
    sessionRunIds.delete(sessionId);
    agentActivity.decrement();
}

/**
 * 终态之后补跑一次读口（补跑槽的 desktop 等价物）。
 *
 * 放在 `finishTrackedRun(...)` **之后**、与终态处理同一条路径里，是 spec 的
 * 硬要求：另起一个 eventBus 订阅就变成「订阅顺序竞争」，不保证排在收口之后。
 *
 * 语义是 mobile 的 onSettled 补刷：run 期间 chip 一直被抑制（第 2 层），
 * 结束时若没有下一次触发，chip 就永远停在旧读数。这里补的那一拍经读口
 * **防抖入口**走（自带首帧估算 + 后台暖 + 精确档推送），于是和
 * SessionDetailDrawer 在 FINISHED 时自发的那次读口 IPC 合并成一次底层
 * 计算，不会双跑重活。
 *
 * 已知边界（留痕）：① 抽屉那次自发 reload 不在抑制范围内（run 已结束，多
 * 一次读口而已，且走防抖合并）；② stale 终态（runId 与 entry 不匹配、
 * finishTrackedRun 早退）也会补一拍——被防抖合并吃掉，不影响正确性。
 */
function refreshChatTokenStatsAfterRun(payload: {
    readonly sessionId: string;
    readonly projectId: string;
}): void {
    if (tokenStatsRefreshSlot.refresh == null) {
        return;
    }
    try {
        tokenStatsRefreshSlot.refresh(payload);
    } catch (err) {
        // 补拍失败绝不能影响终态收口（refcount / activeRuns 已在上游处理完）。
        log.error("agent/run token stats refresh failed", { sessionId: payload.sessionId, error: err });
    }
}

function detachRunLifecycleListeners(): void {
    for (const sub of agentRuntime.lifecycleSubs) {
        sub.unsubscribe();
    }
    agentRuntime.lifecycleSubs = [];
}

export const Agent = {
    resolveCurrent(): Promise<IpcResult<AgentResolveCurrentResponse>> {
        return IpcResults.from(async (): Promise<Result<AgentResolveCurrentResponse, AppError>> => {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return Result.err(built.error);
            const rt = built.value;
            const resolvedId = await agentRulesService.resolveCurrentId(rt);
            // 错误通道迁移：core 沿 Result 回传，已知失败就地并进本 handler 的 Result 通道。
            if (!resolvedId.ok) return Result.err(resolvedId.error);
            const agentId = resolvedId.value;
            if (agentId == null) {
                return Result.ok({ agentId: undefined, agentName: coreT({key: "ui.session.agent_unconfigured"}), modelLabel: "—", hasDedicatedModel: false });
            }
            // resolve key 走 `AgentTurnError` 抛出通道（`toIpcResult` 的 rejection 分支收口成
            // AGENT_RUN_FAILED）；本 handler 自己的 Result 通道只承载 id 解析的已知失败。
            const { definition } = await AgentRunService.resolveCurrentDefinitionOrThrow(rt);
            const hasDedicatedModel = definition.model != null && definition.model !== "";
            // workspace 层已移除：workspace 级 agent 显示只取 agent pin，不再回退 workspace 模型。
            const savedModelId = definition.model;
            let modelLabel = coreT({key: "ui.chat.no_model_selected"});
            if (savedModelId) {
                const label = await resolveModelLabel(rt, savedModelId);
                if (!label.ok) return Result.err(label.error);
                // 结构化解包只取 label：AgentResolveCurrentResponse 的字段不变（裁定 E）。
                modelLabel = label.value.label;
            }
            return Result.ok({ agentId, agentName: definition.name, modelLabel, hasDedicatedModel });
        });
    },

    listPicker(): Promise<IpcResult<AgentListPickerResponse>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return Result.err(built.error);
            const rt = built.value;
            const currentAgent = await rt.state.getCurrentAgentId();
            if (!currentAgent.ok) return Result.err(currentAgent.error);
            const currentId = currentAgent.value ?? undefined;
            const ids = await rt.agentRegistry.listAgentIds();
            const rows = [];
            for (const agentId of ids) {
                let label = agentId;
                const def = await rt.agentRegistry.get(undefined, agentId);
                if (def.ok) {
                    if (def.value.mode === "subagent") continue;
                    label = def.value.name?.trim() || agentId;
                }
                rows.push({ agentId, label });
            }
            return Result.ok({ rows, currentId });
        });
    },

    setCurrent(req: AgentSetCurrentRequest): Promise<IpcResult<void>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return Result.err(built.error);
            const rt = built.value;
            return rt.state.setCurrentAgentId(req.agentId);
        });
    },

    modelListPicker(): Promise<IpcResult<ModelListPickerResponse>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return Result.err(built.error);
            const rt = built.value;
            const currentModelId = await rt.state.getCurrentModelId();
            if (!currentModelId.ok) return Result.err(currentModelId.error);
            const currentId = currentModelId.value ?? undefined;
            const listed = await rt.providers.list();
            if (!listed.ok) return Result.err(listed.error);
            // 可选列表：selectableList 只含启用模型（模型开关 spec §5.4 desktop 1）；管理全量走 savedList。
            const rows = [];
            for (const provider of listed.value) {
                const selectable = await rt.providerModels.selectableList(provider.id);
                if (!selectable.ok) return Result.err(selectable.error);
                for (const model of selectable.value) {
                    rows.push({ savedModelId: model.id, label: SavedModelDisplayName.format(provider.displayName, model.modelName) });
                }
            }
            rows.sort((a, b) => a.label.localeCompare(b.label, "zh-CN"));
            // currentModel 无论开关与否都解析 label 带回；currentId 查不到（悬空指针）→ 不带 currentModel。
            let current: { savedModelId: string; label: string; enabled: boolean } | undefined;
            if (currentId != null) {
                const resolved = await resolveModelLabel(rt, currentId);
                if (!resolved.ok) return Result.err(resolved.error);
                if (resolved.value.exists) {
                    current = { savedModelId: currentId, label: resolved.value.label, enabled: resolved.value.enabled };
                }
            }
            return Result.ok({ rows, currentId, ...(current != null ? { currentModel: current } : {}) });
        });
    },

    modelSetCurrent(req: ModelSetCurrentRequest): Promise<IpcResult<void>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return Result.err(built.error);
            const rt = built.value;
            const saved = await rt.providerModels.assertSavedModelUuid(req.savedModelId, rt.savedModelRepo);
            if (!saved.ok) return Result.err(saved.error);
            // 接口层兜底（模型开关 spec §5.3）：已关闭的模型不允许被设为默认——正常 UI 到不了这里。
            if (!saved.value.enabled) {
                return Result.err(new AppError("PROVIDER_MODEL_UNAVAILABLE", { modelId: saved.value.id, model_label: saved.value.modelName }));
            }
            return rt.state.setCurrentModelId(saved.value.id);
        });
    },

    /**
   * RUN_STARTED 时登记 runId（main 进程 eventBus 订阅，非 renderer 侧）。
   */
    onCoreRunStarted({
        sessionId,
        runId,
    }: AgentRunStartedPayload): void {
        const entry = activeRuns.get(sessionId);
        if (entry != null) {
            entry.runId = runId;
        }
        sessionRunIds.set(sessionId, runId);
    },

    /** RUN_FINISHED 时清理 run 登记。 */
    onCoreRunFinished({
        sessionId,
        projectId,
        runId,
    }: AgentRunFinishedPayload): void {
        // 子 run 终态过滤（cr-func-w23 观察①）：runChildAgent 的子 run 终态 payload
        // 挂的是 childSessionId——desktop 从未在 activeRuns 登记过它，不过滤的话每个
        // 子代理 run 结束都会给子会话排一拍完整读口（build 整串重活，task 密集的
        // 会话平白多 N 趟）。采样必须在 finishTrackedRun **之前**：它一进来就把主
        // run 的 entry 删了，之后再采就恒 false 了。
        const wasTracked = activeRuns.has(sessionId);
        finishTrackedRun(sessionId, runId);
        if (wasTracked) {
            refreshChatTokenStatsAfterRun({ sessionId, projectId });
        }
    },

    /** RUN_FAILED 时清理 run 登记。 */
    // nm-style: keep-local — agent-prelude-terminal.test / chat-prompt-tokens-run-suppression.test 直引断言前奏终态清理；内联会破坏测试锁名。
    onCoreRunFailed({
        sessionId,
        projectId,
        runId,
    }: AgentRunFailedPayload): void {
        const wasTracked = activeRuns.has(sessionId);
        finishTrackedRun(sessionId, runId);
        if (wasTracked) {
            refreshChatTokenStatsAfterRun({ sessionId, projectId });
        }
    },

    /**
   * 会话是否有在途 run（r3-dt-align 第 1 层的唯一判活源）。
   *
   * 判据写死 `rt.agentAbortRegistry.has(sessionId)`，不用上面的 `activeRuns`：
   * - `activeRuns` 只在 desktop 自己的 `Agent.run` 入口登记，靠终态事件
   *   清理，是 **refcount 影子**，语义上「desktop 认为有 run 在跑」；
   * - `agentAbortRegistry` 在 core `AgentTurnService.run` **函数入口**注册（受理即在途），
   *   由 core 自己的 finally 反注册，额外覆盖子 run，且不依赖终态事件到没到
   *   ——前奏期抛错/取消那些「refcount 已被回收、core 却还在跑」的窗口，它照样
   *   判真。`Agent.runIsActive` 早就是这条判据，本函数是它的同步版。
   *
   * 收 runtime 作参数而不是自己 `getDesktopRuntime()`：读口 service 手里已经有
   * 同一个 runtime（单测还会传 Proxy 探针），走参数才不会被绕开。
   */
    isDesktopSessionRunInFlight(runtime: DesktopNovelMasterRuntime, sessionId: string): boolean {
        return runtime.agentAbortRegistry.has(sessionId);
    },

    /** 注册/注销 run 结束后的读口补跑（读口 service 在模块加载时注册自己）。 */
    // nm-style: keep-local — 注入槽：写的是本模块私有状态 tokenStatsRefreshSlot.refresh，为避免 chat-prompt-tokens.service ↔ agent.ts 依赖环而设计（见上方注释）；内联需把模块状态外泄给读口 service。
    setRunFinishedTokenStatsRefresh(refresh: RunFinishedTokenStatsRefresh | null): void {
        tokenStatsRefreshSlot.refresh = refresh;
    },

    /**
   * 订阅 core run 生命周期事件，与 `Agent.run` 同模块维护 activeRuns / agentActive。
   * 返回 cleanup 供 rebootstrap / quit。
   */
    // nm-style: keep-local — agent-run-lifecycle.test 直引断言订阅与 cleanup 契约；内联会破坏测试锁名。
    attachRunLifecycleListeners(eventBus: SimpleEventBus): () => void {
        detachRunLifecycleListeners();

    agentRuntime.lifecycleSubs = [
        eventBus.subscribe(EVENT_AGENT_RUN_STARTED, Agent.onCoreRunStarted),
        eventBus.subscribe(EVENT_AGENT_RUN_FINISHED, Agent.onCoreRunFinished),
        eventBus.subscribe(EVENT_AGENT_RUN_FAILED, (payload: unknown) => {
            Agent.onCoreRunFailed(payload as AgentRunFailedPayload);
        }),
    ];

        return detachRunLifecycleListeners;
    },

    async abort(req: AgentAbortRequest): Promise<IpcResult<void>> {
        // 原 abortAgentRun 内联（Phase 3 Step 24(a)）：改调 core registry
        // （rt.agentAbortRegistry.abort），不再依赖 activeRuns 里的 controller。
        // refcount 递减交给 RUN_FINISHED/FAILED 的 finishTrackedRun。
        const built = await DesktopRuntimeSingleton.get();
        // runtime 未就位时无在途 run 可中断（错误通道迁移七期：不抛，留痕后返回）。
        if (!built.ok) {
            log.warn("abort before runtime ready", { sessionId: req.sessionId, error: built.error });
            return { ok: true, data: undefined };
        }
        built.value.agentAbortRegistry.abort(req.sessionId);
        // activeRuns 的清理交给 finally / finishTrackedRun；这里只负责中断信号。
        return { ok: true, data: undefined };
    },

    /**
   * 查询某 session 是否有 in-flight run——转调 rt.agentAbortRegistry.has(sessionId)。
   * renderer 的 readOnly 子面板用它判断 stale，避免在 run 进行中渲染可交互 UI。
   */
    async runIsActive(req: AgentRunIsActiveRequest): Promise<IpcResult<boolean>> {
        const built = await DesktopRuntimeSingleton.get();
        // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
        if (!built.ok) return { ok: false, error: FormatIpcError.format(built.error) };
        const rt = built.value;
        return { ok: true, data: rt.agentAbortRegistry.has(req.sessionId) };
    },

    /**
   * 测试专用：按 `Agent.run` → RUN_STARTED 的真实登记形态放进一条 tracked
   * run（entry 带 runId + sessionRunIds + refcount），让终态事件能走完
   * finishTrackedRun 的完整 runId 比对与递减。子 run 终态过滤（onCoreRunFinished
   * 的 wasTracked 闸）之后，单测想触发补推就必须先把 run「登记」进来——直接调
   * onCoreRunFinished 而不登记，事件会被当子 run 终态过滤掉。生产代码不得调用。
   */
    registerTrackedRunForTests(sessionId: string, runId: string): void {
        activeRuns.set(sessionId, { runId, terminalSeen: false });
        sessionRunIds.set(sessionId, runId);
        agentActivity.increment();
    },

    async run(req: AgentRunRequest): Promise<IpcResult<{ started: boolean }>> {
        if (agentActivity.isActive()) {
            return { ok: false, error: { code: "AGENT_BUSY", message: "Agent 正在运行" } };
        }

        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return { ok: false, error: FormatIpcError.format(built.error) };
            const rt = built.value;
            // 起跑前置闸：两跳 resolve 的返回值都不接，唯一可观测行为是 resolve 失败时抛
            // `AgentTurnError`（下面 catch → formatIpcError → AGENT_RUN_FAILED），把「本轮
            // 必然起跑失败」在登记 activeRuns / increment 之前同步退回 renderer。
            await AgentRunService.resolveSavedModelIdOrThrow(rt, (await AgentRunService.resolveCurrentDefinitionOrThrow(rt)).definition, req.sessionId);
            const { sessionId } = req;
            // Phase 3 Step 24：不再自建 AbortController / 不再传 signal。
            // core AgentTurnService.run 内部自建 internalController 注册到 rt.agentAbortRegistry，
            // 停止按钮经 ipcAgentAbort → rt.agentAbortRegistry.abort(sessionId) 中断。
            // activeRuns 退化为 refcount 影子——只跟 RUN_STARTED/FINISHED/FAILED 与
            // runId 比对 + finishTrackedRun 的 agentActivity.decrement()。
            activeRuns.set(sessionId, { runId: null, terminalSeen: false });
            agentActivity.increment();

            const runOptions = {
                stream: req.stream !== false,
                allowResumeWithoutInput: req.allowResumeWithoutInput,
                attachments: req.attachments,
                annotateDrafts: req.annotateDrafts,
                onUserMessageAppended: () => {
                    UserMessageAppendedForwarder.notify({ sessionId });
                },
            };
            void AgentRunService.run(rt, { projectId: req.projectId, sessionId }, req.userContent, runOptions)
                .then((outcome) => {
                    // 已知失败沿 Result 到达（四期门⑦）：终态事件已由 core 补发，这里只记日志。
                    if (!outcome.ok) {
                        log.error("agent/run IPC background task failed", { sessionId, projectId: req.projectId, error: outcome.error });
                    }
                })
                .catch((err) => {
                    log.error("agent/run IPC background task failed", { sessionId, projectId: req.projectId, error: err });
                })
                .finally(() => {
                    // Phase 3 Step 24(d)：refcount 单一归属——只由 finishTrackedRun 递减。
                    // 这里仅做房子——清掉没收到任何匹配终态的早退 entry，避免 activeRuns 泄漏。
                    //
                    // 两条不变式（r3-run-2 步骤 2，注释写死别删）：
                    //
                    // ① **不双递减依赖事件总线同步分发。** core 的 eventBus.publish 是同步
                    //    调用订阅方（SimpleEventBus 无 microtask 合批），finishTrackedRun
                    //    在 bus 回调里同步 delete + decrement。因此 promise 走到 .finally
                    //    时，正常路径的 entry 必然已被删掉（get 返回 undefined）→ 直接
                    //    early return；下面的手工清理只覆盖「终态事件压根没来」的形态。
                    //    若哪天总线改异步分发，这里的 early return 会失效 → 双递减，
                    //    属架构变更，须同步改这两处（E3-C1 已判定不修）。
                    //
                    // ② **terminalSeen 不是废字段。** 它兜的是「entry 还在、但收到的那条
                    //    终态事件 runId 与 entry 不匹配」这一类 stale 终态：finishTrackedRun
                    //    匹配失败提前 return（不删 entry、不置位），此时 entry.runId 已被
                    //    RUN_STARTED 回填成非 null——原先的 `entry.runId != null → return`
                    //    判据会在这里放行并手工清理，但那条终态其实是上一轮 run 的迟到
                    //    事件，真正的终态还没到，删掉就把在途 run 的登记弄丢了。改成
                    //    terminalSeen 后，只有「确实已处理过本 entry 的终态」才早退。
                    const entry = activeRuns.get(sessionId);
                    if (entry == null || entry.terminalSeen) {
                        return;
                    }
                    // 无匹配终态事件的早退（T23 / r3-run-1 前奏收口）：finishTrackedRun
                    // 不会触发，手动清 map。
                    // C-orch-1：早退分支必须同步递减 refcount，否则 agentActivity.increment()
                    // 的增量永不回落，agentActivity.isActive() 永久 true，后续 run 全部 AGENT_BUSY。
                    // 不会双递减：正常路径 entry 已 deleted（见不变式①），或 terminalSeen 已置位。
                    activeRuns.delete(sessionId);
                    sessionRunIds.delete(sessionId);
                    agentActivity.decrement();
                });

            return { ok: true, data: { started: true } };
        } catch (err) {
            activeRuns.delete(req.sessionId);
            sessionRunIds.delete(req.sessionId);
            agentActivity.decrement();
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    /**
   * 测试专用内省：暴露 run 追踪 map 的当前大小，用于断言早退兜底无泄漏。
   * 仅在单测中引用，生产代码不应依赖。
   */
    // nm-style: keep-public — 测试契约：apps/desktop/test/agent-prelude-terminal.test.ts 与 agent-run-early-exit.test.ts 动态 import 解构直引
    __testRunTrackingState(): {
        activeRunsCount: number;
        sessionRunIdsCount: number;
    } {
        return {
            activeRunsCount: activeRuns.size,
            sessionRunIdsCount: sessionRunIds.size,
        };
    },
} as const;

