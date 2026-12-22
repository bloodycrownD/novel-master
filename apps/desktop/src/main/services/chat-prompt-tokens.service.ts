/**
 * Chat meta bar token labels (aligns with CLI `prompt render --tokens`).
 *
 * R15（service-rules §二）：计数计算段（build → 模型解析 → 无模型兜底 →
 * resolve/contextWindow 组装）单源在核心 `PromptUsageService.estimateSession` /
 * `estimateText`；本文件保留**调度壳**（端上交互节奏，边界内）：① 判活源
 * {@link Agent.isDesktopSessionRunInFlight}（core abortRegistry，单向 import）；
 * ② run 在途抑制（读口入口 + 后台暖机排程两处判活）+ **null 哨兵**返回契约
 * （null 沿核心读口原样到达，弃权是数据不是错误——error-matrix-final R3）；
 * ③ 300ms trailing 防抖 + 同参在途合并；④ 两阶段升级轮（首帧估算档后暖一轮
 * 精确并推送，r3-cache-3 直接推暖机手里那份结果）；⑤ run 终态后补推一次读口。
 *
 * @module services/chat-prompt-tokens
 */
import { app } from "electron";
import { AppError } from "@novel-master/core/common";
import { ModelSettings } from "@novel-master/core/model/provider";
import { Result } from "@novel-master/core/common";
import { TokenFormat } from "@novel-master/core/common";
import type { AgentDefinition } from "@novel-master/core/model/agent";

import { LogFactory } from "@novel-master/core/common";
import type { SessionTokenStats } from "@novel-master/core/model/tokenizer";
import type { PromptChatTokenStatsResponse } from "../../../shared/ipc-types.js";
import { PromptChatTokenUpdatedForwarder } from "../ipc/forward-prompt-chat-token-updated.js";
import { Agent } from "../ipc/handlers/agent.js";
import { DesktopRuntimeSingleton } from "../runtime/desktop-runtime-singleton.js";
import type { DesktopNovelMasterRuntime } from "../runtime/desktop-runtime-singleton.js";
import { SessionPromptInputService, type SessionPromptScope } from "./session-prompt-input.service.js";

const log = LogFactory.create("desktop.chat-prompt-tokens");

/**
 * 一次暖机跑完后、手里那份精确读数的**投递材料**（r3-cache-3）。
 *
 * 为什么单独定型：第二相投递改为「直接推暖机手里已有的结果」（不再补读），
 * 于是投递函数必须由调用方把结果**递进来**；而 `savedModelId` 是「暖机期间
 * 模型是否已变」的唯一比对基准，也得一并带过来。
 */
type PrecisePushMaterial = {
    /** 暖机当时 resolve 用的 savedModelId（= 当轮 `params.savedModelId`）。 */
    readonly savedModelId: string;
    readonly tokenCount: number;
    readonly estimated: boolean;
    readonly counterKind: string;
    readonly source: "api" | "local";
};

/**
 * token 读口防抖窗口（message-token-cache Step 4 / T-TC6）：300ms trailing。
 *
 * renderer 侧 SessionDetailDrawer 有 5 个触发源（会话切换、消息收尾、编辑、
 * 置位/压缩等）会在短时间内连发 IPC；本层在 service 侧把它们合并成一次底层
 * 计算，renderer 零改动。窗口内的新触发会重置计时（最后一次触发后 300ms 才
 * 执行——trailing 语义，保证最终一致性：最后一次触发必产生一次计算，绝不吞）。
 */
const CHAT_PROMPT_TOKEN_DEBOUNCE_MS = 300;

/**
 * 每个 sessionId 一个防抖槽：
 * - `deferred`：trailing 计时挂起中，窗口内所有 caller 共享「这一次执行」；
 * - `running`：正在执行的底层计算链（同 key 串行——到期执行若遇上一轮仍在
 *   途，先挂到上一轮之后，绝不并发重入）；
 * - `scope`：记录最后一次触发的 scope，trailing 到期按最新触发执行。
 */
type ChatPromptTokenDebounceSlot = {
    timer: ReturnType<typeof setTimeout> | null;
    deferred: {
        promise: Promise<Result<PromptChatTokenStatsResponse | null, AppError>>;
        resolve: (value: Promise<Result<PromptChatTokenStatsResponse | null, AppError>>) => void;
    } | null;
    running: Promise<Result<PromptChatTokenStatsResponse | null, AppError>> | null;
    scope: SessionPromptScope;
};

const chatPromptTokenDebounceSlots = new Map<string, ChatPromptTokenDebounceSlot>();

/** 测试观测：每 sessionId 的底层计算执行次数（T-TC6 断言「合并为 N 次」的口径）。 */
const chatPromptTokenDebounceExecCounts = new Map<string, number>();

/**
 * **读口**后台精确计数暖机在途标记（按 sessionId）：首帧估算档后安排一次完整
 * resolve（家族真分词器 + L1 整串缓存写入）。
 *
 * 暖机不再只是「暖缓存等 renderer 下次来问」——跑完即经
 * {@link pushPreciseStatsIfReady} 把精确读数**推**给 renderer。原因：手动
 * 压缩/置位/回滚这类一次性动作之后没有「下一次触发」，只暖 L1 的话 chip
 * 就停在估算档 `gpt ≈`（用户实报「手动压缩后分词器变成 gpt 兜底」）。
 *
 * 去重语义（排程处见 {@link loadNow}）：本路径是 void 出去的
 * （fire-and-forget），在途只意味着「别重复排一轮，白烧一次分词」，同 key 去重
 * 完全安全。
 */
const readWarmInflight = new Set<string>();

export const ChatPromptTokensService = {

    /**
   * 统计响应装配：main 在产出时把完整 label 拼好（core 的
   * {@link TokenFormat.sourceBadge} + {@link TokenFormat.contextUsageLabel} 单源），
   * renderer 纯渲染 `stats.label`，不再本地拼装（X1：renderer 不能 import core）。
   */
    buildTokenStats(p: SessionTokenStats): PromptChatTokenStatsResponse {
        const { tokenCount, estimated, counterKind, contextWindow, source } = p;
        const pct = contextWindow != null && contextWindow > 0 ? Math.min(999, Math.round((tokenCount / contextWindow) * 100)) : undefined;
        const badge = TokenFormat.sourceBadge(source, counterKind, estimated);
        const label = TokenFormat.contextUsageLabel(tokenCount, contextWindow, badge);
        return {
            tokenCount,
            contextWindow,
            pct,
            estimated,
            counterKind,
            source,
            label,
        };
    },

    /**
   * 判断「暖机算完之后，会话模型还是不是暖机时那一个」。
   *
   * 判据（cr-fix-spec-r3 r3-cache-3）：比对暖机用的 savedModelId 与**当下**解析
   * 出来的 savedModelId（解析链与核心 estimateSession ③ 同款：agent
   * pin → session.modelId）。取值只读两处——会话 agent 配置行 + agent 定义服务里的
   * 那一条 agent 定义，**不碰 build**（build 才是「秒级重活」本身：拉全部可见
   * 消息、assemble workplace、hydrate skill 全文、渲染整串提示词）。
   *
   * 比对不上（读失败、agent 不存在、无可用模型）一律返回 false：宁可信「变了」
   * 去补读一次，也不让旧模型的精确标签闪进 UI。
   */
    async isPreciseWarmStillCurrent(runtime: DesktopNovelMasterRuntime, scope: SessionPromptScope, warmModelId: string): Promise<boolean> {
        try {
            const session = await runtime.sessions.queryById(scope.sessionId);
            // 读失败（已知失败）与定义解析失败同判：宁可信「变了」去补读一次。
            if (session.ok && session.value != null) {
                const sessionAgentId = session.value.agentConfig?.agentId ?? "";
                let definition: Result<AgentDefinition, AppError> | null = null;
                if (scope.projectId.length > 0) {
                    definition = await runtime.agentService.getFromProject(scope.projectId, sessionAgentId);
                }
                if (definition == null || !definition.ok) {
                    definition = await runtime.agentService.getFromGlobal(sessionAgentId);
                }
                if (!definition.ok) return false;
                return (definition.value.model ?? session.value.agentConfig?.modelId) === warmModelId;
            }
            return false;
        } catch {
            return false;
        }
    },

    /**
   * 两阶段第二相的投递：把暖机**手里已有的**精确档直接推给 renderer
   * （cr-fix-spec-r3 r3-cache-3）。
   *
   * 此前这里是「再补读一次现值」——而补读走的是 {@link loadNow}
   * 那条完整链，等于把 build（拉全部可见消息 + assemble workplace + hydrate skill
   * 全文 + 渲染整串提示词）**整个重跑一遍**，正是这条链路要消灭的重活：暖机刚
   * 花钱数出来的精确读数，转头又被一次同输入的 build 抵消掉。
   *
   * 现在：
   * 1. **直接推** warm 手里那份结果（build 调用 0 次）；
   * 2. 仅当「warm 期间模型已变」（{@link isPreciseWarmStillCurrent}）才补读一次
   *    现值——补读固定 `armPreciseWarm:false`（**绝不再排一轮暖机**，否则
   *    「每次读内容都在变」的会话会让推送与补读互相喂养、后台无休止计数）；
   * 3. **直接推的结果也过 `estimated === false` 闸**：warm 手里那份按构造就是精确
   *    档，但闸不能省——将来若有人把估算档也递进来，少了这道闸就会用
   *    `gpt ≈` 盖掉 chip 上已有的 `gpt =`。
   */
    async pushPreciseStatsIfReady(runtime: DesktopNovelMasterRuntime, scope: SessionPromptScope, warm: PrecisePushMaterial): Promise<void> {
        if (warm.estimated) {
            return;
        }
        if (!(await ChatPromptTokensService.isPreciseWarmStillCurrent(runtime, scope, warm.savedModelId))) {
            // 暖机期间切了模型：手里的精确读数属于旧模型，直接推会让旧标签闪进 UI。
            // 按当下模型补读一次；拿到 null（run 在途被抑制/中途弃权）或已知失败
            // （四期沿 Result 上行）就如实不推，开发期留一条与暖机链同款的告警。
            const reread = await ChatPromptTokensService.loadNow(runtime, scope, { armPreciseWarm: false });
            if (!reread.ok) {
                if (!app.isPackaged) {
                    log.warn("prompt token precise warm-up failed", { error: reread.error });
                }
                return;
            }
            const stats = reread.value;
            if (stats == null || stats.estimated) {
                return;
            }
            PromptChatTokenUpdatedForwarder.notify({
                sessionId: scope.sessionId,
                stats,
            });
            return;
        }
        // 模型没变 ⇒ 手里这份就是当下的精确读数，直接装配推送。
        const saved = await runtime.models.queryById(warm.savedModelId);
        if (!saved.ok) {
            // 推送失败只丢「这次升级」（错误通道迁移七期：原沿 throw 进上层 .catch
            // 的非弃权分支，收口同款——开发期留痕，不影响 chip 既有标签）。
            if (!app.isPackaged) {
                log.warn("prompt token precise warm-up failed", { error: saved.error });
            }
            return;
        }
        const contextWindow = saved.value != null ? ModelSettings.contextWindowTokens(saved.value.settings) : undefined;
        PromptChatTokenUpdatedForwarder.notify({
            sessionId: scope.sessionId,
            stats: ChatPromptTokensService.buildTokenStats({ tokenCount: warm.tokenCount, estimated: warm.estimated, counterKind: warm.counterKind, contextWindow, source: warm.source, savedModelId: warm.savedModelId }),
        });
    },

    /** 「升级轮」暖机排程（原 countWithWarm 的 armPreciseWarm 分支，调度壳留端）。 */
    async schedulePreciseWarm(runtime: DesktopNovelMasterRuntime, scope: SessionPromptScope, stats: SessionTokenStats): Promise<void> {
        // 只有「有模型的本地估算档」才值得暖一轮精确：无模型兜底档（原 computeStats
        // 无模型早退分支）不经 countWithWarm，从不排暖机——等价判据按首帧解析的
        // savedModelId 判（stats.savedModelId 即首帧 ③ 解析段产物，不再重复解析：
        // r3-cache-3 暖机契约「暖机不重新组装」的读次数口径与基线一致）。
        if (!(stats.source === "local" && stats.estimated)) return;
        if (stats.bundle == null) return;
        const warmModelId = stats.savedModelId;
        if (warmModelId == null) return;
        if (readWarmInflight.has(scope.sessionId)) return;
        // run 在途不排暖机：后台暖机是整串级重活（家族真分词器 + L1 写入），
        // 与发送链抢同一条 SQLite 连接。run 结束后那次补推（agent.ts 终态钩子）
        // 会把这一轮补上，彼时无竞争。
        if (Agent.isDesktopSessionRunInFlight(runtime, scope.sessionId)) return;
        readWarmInflight.add(scope.sessionId);
        // 暖机轮 = 完整口径读口（preferEstimate false，裁决 A：升级轮不许归一成估算档）。
        // replay 复用首帧产物：跳过 build 与模型解析段（零可见消息重读、零会话配置
        // 重读——基线「首帧 resolve 与暖机复用同一份 params」契约），只重算计数段。
        void runtime.promptUsage.estimateSession({ projectId: scope.projectId, sessionId: scope.sessionId, preferEstimate: false, shouldBail: () => Agent.isDesktopSessionRunInFlight(runtime, scope.sessionId), replay: { bundle: stats.bundle, savedModelId: warmModelId } })
            .then(async (precise) => {
                if (!precise.ok) {
                    // 核心读口已知失败（与原 Outcome.failed 同判）：静默收场
                    // （catch 只兜未知异常，与首帧失败同款）。
                    return;
                }
                if (precise.value == null) {
                    // 中途弃权（run 起步，错误通道迁移二期沿 null 到达）：没有更
                    // 准的读数可推，静默收场。
                    return;
                }
                // 暖机没拿到比估算更好的档（该家族只有近似档 / 编码表建不起来）
                // → 没有更准的读数可推，chip 停在 `gpt ≈` 才是如实。
                if (precise.value.estimated) {
                    return;
                }
                // r3-cache-3：直接推这份精确档（不补读、不重跑 build）；
                // 只有「暖机期间模型已变」才在 push 内部补读一次。
                await ChatPromptTokensService.pushPreciseStatsIfReady(runtime, scope, {
                    savedModelId: warmModelId,
                    tokenCount: precise.value.tokenCount,
                    estimated: precise.value.estimated,
                    counterKind: precise.value.counterKind,
                    source: precise.value.source,
                });
            })
            .catch((error: unknown) => {
                // 暖机/推送失败只丢「这次升级」，不影响正确性；但完全静默会让
                // chip 永停估算档且无从排查（cr-fix-spec-r2 full/I-1）——开发期
                // 留痕与首帧失败同款。
                if (!app.isPackaged) {
                    log.warn("prompt token precise warm-up failed", { error });
                }
            })
            .finally(() => readWarmInflight.delete(scope.sessionId));
    },

    /**
   * 真正执行底层计算的一跳（调度壳 + 核心读口一跳）。
   *
   * 对外入口 {@link load} 已套防抖；本函数只被防抖执行链
   * 与第二相投递（{@link pushPreciseStatsIfReady}）调用。
   *
   * 两阶段（统计优先口径，2026-09-29）：首帧 `preferEstimate`——api 命中仍
   * 精确返回；miss 时廉价估算即回（不调真分词器，切模型/回滚后的首帧不干等
   * 家族计数），估算档则后台暖一次精确 L1 并在完成后推送（见上）。
   *
   * `options.armPreciseWarm=false`：只读现值、不排暖机（r3-cache-3 之后，这只出现在
   * 「暖机期间模型已变」的补读分支上——正常情况下第二相直接推暖机手里那份结果，
   * 根本不会再走本函数）。
   *
   * **run 在途抑制（r3-dt-align 第 2 层，返回 null）**：判活点在**这里**而不是
   * 公开入口 `load`，是刻意的——`onCoreRunFinished` 里那次
   * 「结束后补推」是在 core 的终态事件回调中**同步**发起的，那一刻 core 的
   * `abortRegistry` 还没反注册（finally 在 runner.run 返回之后才跑），若把判活
   * 放在公开入口，补推会把自己判成在途、当场掐掉，chip 就永远停在旧读数。
   * 防抖的 300ms trailing 天然跨过这个窗口：判活执行时 run 早已收尾。
   */
    async loadNow(runtime: DesktopNovelMasterRuntime, scope: SessionPromptScope, options?: { readonly armPreciseWarm?: boolean }): Promise<NullableStatsResult> {
        const armPreciseWarm = options?.armPreciseWarm ?? true;
        if (Agent.isDesktopSessionRunInFlight(runtime, scope.sessionId)) {
            // 在途即跳过本轮：进得去也停不下才是真问题（mobile 实锤过 build 把
            // POST 派发从 +1.2s 拖到 +19.6s），所以这里连输入装配都不起步。
            return Result.ok(null);
        }
        // R15：计算段（build → 模型解析 → 无模型兜底 → resolve/contextWindow 组装）
        // 单源在核心 estimateSession；preferEstimate 入参现值原样传（首帧 true、
        // 升级轮/补读 false——裁决 A：不许归一），shouldBail 判活同款透传。
        const stats = await runtime.promptUsage.estimateSession({ projectId: scope.projectId, sessionId: scope.sessionId, preferEstimate: armPreciseWarm, shouldBail: () => Agent.isDesktopSessionRunInFlight(runtime, scope.sessionId) });
        if (!stats.ok) return Result.err(stats.error);
        const value = stats.value;
        // 弃权（run 在途抑制/中途弃权）沿核心 null 通道原样到达（保留旧标签）。
        if (value == null) return Result.ok(null);
        if (armPreciseWarm) await ChatPromptTokensService.schedulePreciseWarm(runtime, scope, value);
        return Result.ok(ChatPromptTokensService.buildTokenStats(value));
    },

    scheduleTrailing(runtime: DesktopNovelMasterRuntime, key: string, slot: ChatPromptTokenDebounceSlot): void {
        if (slot.timer != null) {
            clearTimeout(slot.timer);
        }
        slot.timer = setTimeout(() => {
            slot.timer = null;
            // 计时到期：取走窗口内 caller 共享的 deferred（可能为 null——那是「在途
            // 期间新触发」安排的追赶轮，无等待者也要执行，新数据才算到位）。
            const deferred = slot.deferred;
            slot.deferred = null;
            const previousRun = slot.running;
            const run = (previousRun ? previousRun.catch(() => undefined) : Promise.resolve()).then(() => {
                chatPromptTokenDebounceExecCounts.set(key, (chatPromptTokenDebounceExecCounts.get(key) ?? 0) + 1);
                return ChatPromptTokensService.loadNow(runtime, slot.scope);
            });
            slot.running = run;
            // nm-style: keep-closure — slot 已是对象槽（timer/deferred/running），settle 只做 running===run 才清的 CAS；4 行单调用点，提升后 run.then 需双 wrapper，净收益为负。
            const settle = () => {
                if (slot.running === run) {
                    slot.running = null;
                }
            };
            run.then(settle, settle);
            // 兜底 handler：无 caller 的追赶轮 rejection 不会变 unhandled；有 caller
            // 时多挂一个 handler 不影响失败向 caller 的原样传播（resilient 接住走 fallback）。
            run.catch(() => undefined);
            if (deferred != null) {
                // caller 的 promise 直接接到本轮执行上（resolve 扁平化；失败原样传播，
                // 由 resilient 包装接住走 fallback）。
                deferred.resolve(run);
            }
        }, CHAT_PROMPT_TOKEN_DEBOUNCE_MS);
    },

    /**
   * token 统计读口（IPC 并发语义保持）：按 sessionId 做 300ms trailing
   * debounce + 同参在途 Promise 合并。
   *
   * - 窗口内（计时挂起中）重复触发：重置计时，所有 caller 共享同一次底层计算；
   * - 底层计算在途时新触发：复用在途 Promise 返回，并安排 300ms 后的追赶轮
   *   （在途落地后串行执行），新触发的数据变化最终必被计算；
   * - 不同 sessionId 互不干扰（Map 按 key 隔离）。
   *
   * 返回类型是 `Result<PromptChatTokenStatsResponse | null, AppError>`（r3-dt-align
   * 第 2 层的返回契约）：**null = 本轮被抑制或中途弃权，caller 必须按「保留旧标签」
   * 收场**（不清空、不显示占位），语义与 mobile 的空串哨兵一一对应；已知失败沿
   * `Result.err` 上行（错误通道迁移四期），弃权哨兵与未知异常仍走 rejection 通道。
   */
    load(runtime: DesktopNovelMasterRuntime, scope: SessionPromptScope): Promise<Result<PromptChatTokenStatsResponse | null, AppError>> {
        const key = scope.sessionId;
        let slot = chatPromptTokenDebounceSlots.get(key);
        if (slot == null) {
            slot = { timer: null, deferred: null, running: null, scope };
            chatPromptTokenDebounceSlots.set(key, slot);
        }
        slot.scope = scope;
        if (slot.running != null) {
            // 在途复用：并发请求直接挂正在跑的这一轮；追赶轮保证新触发最终被计算。
            ChatPromptTokensService.scheduleTrailing(runtime, key, slot);
            return slot.running;
        }
        if (slot.deferred == null) {
            let resolve!: (value: Promise<Result<PromptChatTokenStatsResponse | null, AppError>>) => void;
            const promise = new Promise<Result<PromptChatTokenStatsResponse | null, AppError>>((res) => {
                resolve = res;
            });
            slot.deferred = { promise, resolve };
        }
        ChatPromptTokensService.scheduleTrailing(runtime, key, slot);
        return slot.deferred.promise;
    },

    /** 会话删除：清掉该会话的防抖槽（挂起计时与等待者一并收口）、计数与暖机在途标记。 */
    forgetSession(sessionId: string): void {
        const slot = chatPromptTokenDebounceSlots.get(sessionId);
        if (slot != null) {
            if (slot.timer != null) {
                clearTimeout(slot.timer);
            }
            const deferred = slot.deferred;
            slot.deferred = null;
            const suppressed: Result<PromptChatTokenStatsResponse | null, AppError> = Result.ok(null);
            deferred?.resolve(Promise.resolve(suppressed));
            chatPromptTokenDebounceSlots.delete(sessionId);
        }
        chatPromptTokenDebounceExecCounts.delete(sessionId);
        readWarmInflight.delete(sessionId);
    },

    /** 测试钩子：清空防抖槽与执行计数（用例间隔离，防跨用例串扰）。 */
    resetDebounceForTests(): void {
        for (const slot of chatPromptTokenDebounceSlots.values()) {
            if (slot.timer != null) {
                clearTimeout(slot.timer);
            }
        }
        chatPromptTokenDebounceSlots.clear();
        chatPromptTokenDebounceExecCounts.clear();
    },

    /** 测试钩子：读取某 sessionId 的底层计算执行次数。 */
    debounceExecCountForTests(sessionId: string): number {
        return chatPromptTokenDebounceExecCounts.get(sessionId) ?? 0;
    },

    /**
   * 异常兜底：主路径（真 tokenizer / API 占用）失败时的降级读数。
   *
   * 计数段改调核心（R15）：build 经 R7 壳拿 bundle → serialize →
   * `estimateText`（近似兜底档：家族 approximation counter，cl100k 优先，
   * counterKind 恒 `heuristic`、estimated true——原 `countApproximate` 同口径）。
   * 这是完整链路已失败一次之后的最后一级降级，主路径（含「无模型早退」）的
   * cl100k 口径不受影响。
   */
    async loadFallback(runtime: DesktopNovelMasterRuntime, scope: SessionPromptScope): Promise<NullableStatsResult> {
        // fallback 自身的 build 失败沿 Result 上行：resilient 原样透传给 IPC handler
        // （与旧链路「fallback 再抛 → handler catch」同一终点、同一载荷）。
        const built = await SessionPromptInputService.buildAdapter(scope);
        if (!built.ok) return Result.err(built.error);
        const bundle = built.value;
        if (bundle == null) return Result.ok(null);
        const { definition, layout, ctx } = bundle;
        const serialized = await runtime.promptUsage.serializeInput(layout, ctx);
        if (!serialized.ok) return Result.err(serialized.error);
        const session = await runtime.sessions.queryById(scope.sessionId);
        if (!session.ok) return Result.err(session.error);
        if (session.value == null) return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${scope.sessionId}`, kind: "session", id: scope.sessionId }));
        const savedModelId = definition.model ?? session.value.agentConfig?.modelId;
        const count = await runtime.promptUsage.estimateText(serialized.value, savedModelId || undefined);
        if (!count.ok) return Result.err(count.error);
        let contextWindow: number | undefined;
        if (savedModelId != null) {
            // 读失败、模型已删除都按缺省收（错误通道迁移七期，与旧 throw→catch 同口径：
            // fallback 的读数主体不受模型元信息缺失影响）。
            const saved = await runtime.models.queryById(savedModelId);
            contextWindow = saved.ok && saved.value != null ? ModelSettings.contextWindowTokens(saved.value.settings) : undefined;
        }
        return Result.ok(ChatPromptTokensService.buildTokenStats({ tokenCount: count.value, estimated: true, counterKind: "heuristic", contextWindow, source: "local", savedModelId: savedModelId || undefined }));
    },

    /**
   * IPC 读口入口：主路径失败时的降级读数。
   *
   * **两类中途弃权（build 段 / resolve 段）绝不进本函数**（r3-dt-align 第 2
   * 层）：兜底是「完整 build + 启发式计数」，恰恰是 run 在途时最不该跑的那趟重活
   * ——弃权一旦漏到这里，不仅没省下任何算力，还白跑一次全量装配。所以先判哨兵
   * 直接回 null（保留旧标签），只有真失败才降级。与 mobile 侧同款防陷阱注释。
   */
    // nm-style: keep-local — chat-prompt-tokens-run-suppression.test 直引断言降级读数（3 个调用点）；内联会破坏测试锁名。
    async loadResilient(runtime: DesktopNovelMasterRuntime, scope: SessionPromptScope): Promise<Result<PromptChatTokenStatsResponse | null, AppError>> {
        try {
            const r = await ChatPromptTokensService.load(runtime, scope);
            // 已知失败沿 Result 到达（错误通道迁移四期）：与旧「throw → catch → fallback」
            // 同路径降级，fallback 自身的失败再原样透传给 IPC handler。
            if (!r.ok) return ChatPromptTokensService.loadFallback(runtime, scope);
            return r;
        } catch (error) {
            // 弃权不再走异常通道（error-matrix-final R3：null 哨兵），
            // 本 catch 只兜未知异常 → fallback 降级。
            return ChatPromptTokensService.loadFallback(runtime, scope);
        }
    },
} as const;

type NullableStatsResult = Result<PromptChatTokenStatsResponse | null, AppError>;

// 模块加载期注册（原 namespace 体尾语句，求值时机不变）：run 终态后的读口补跑
// （r3-dt-align 第 4 层，注册进 agent.ts 的终态钩子）。
//
// 走的是**防抖入口** `ChatPromptTokensService.load`：它自带首帧估算 + 后台暖 +
// 精确档推送，语义就是「补跑一拍」；且与 SessionDetailDrawer 在 FINISHED 时
// 自发的那次读口 IPC 共享同一防抖槽，会合并成一次底层计算。
//
// 失败只丢这一拍：绝不让 chip 补刷的异常变成终态事件的噪声（agent.ts 侧还有
// 一层 try/catch 兜底）。
Agent.setRunFinishedTokenStatsRefresh((payload) => {
    let pending: Promise<Result<PromptChatTokenStatsResponse | null, AppError>>;
    try {
        const runtime = DesktopRuntimeSingleton.getOrThrow();
        pending = ChatPromptTokensService.load(runtime, {
            projectId: payload.projectId,
            sessionId: payload.sessionId,
        });
    } catch {
        // runtime 尚未 bootstrap（极早期窗口）时没有读口可补，如实跳过。
        return;
    }
    void pending.then(
        (r) => {
            // 已知失败沿 Result 到达（错误通道迁移四期）：与旧 rejection 同款留痕。
            if (!r.ok && !app.isPackaged) {
                log.warn("prompt token post-run refresh failed", { error: r.error });
            }
        },
        (error: unknown) => {
            // 弃权已沿 null 哨兵返回值到达（error-matrix-final R3），rejection 只剩未知异常。
            if (!app.isPackaged) {
                log.warn("prompt token post-run refresh failed", { error });
            }
        }
    );
});

Agent.setDeletedSessionCleanup((sessionId) => {
    ChatPromptTokensService.forgetSession(sessionId);
});
