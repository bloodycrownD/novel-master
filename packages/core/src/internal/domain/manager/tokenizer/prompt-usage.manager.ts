/**
 * 用量读口（service/tokenizer）：有会话 API 占用（进程内热层或 session KKV）则
 * 用（基线 + 采样后追加消息的增量估算），否则本地 count。
 *
 * 口径一致性（治本点）：API 值落 session KKV 后，重启也读得到同一份
 * `promptTokens`——不再出现「重启前报 API、重启后跌本地估算」的跳变。
 * KKV 命中时仍返回 `source:"api"`，并附 `atMs`（「上次请求」标签与时效
 * 判定用）。
 *
 * **统计优先（像 metric 一样有哪个用哪个）**：
 * - API 命中分支：`读值 = 基线 + 增量估算`（与实时速率条同款语义，RULE
 *   「实时 token 指标语义」条）。基线是上次请求的精确 `promptTokens`，
 *   增量是采样锚点（`anchorSeq`）之后追加的消息折算——不为「刷新一下读数」
 *   付费计数。消息**追加不再失效**该值（增量可覆盖）；删除/隐藏/改写类
 *   路径仍失效。
 * - 本地分支：回落**模型自身家族**的计数器（glm→原生 DJL、gpt→tiktoken
 *   分块），与 fa 的路由语义一致——不对原生家族强制 cl100k 估算
 *   （会引入首次估算计数 + 块表 KKV 读写链的新卡顿，且 glm 档消失）：
 *   run 内评估与刷新靠每 step usage 回锚走 api 档零计数，
 *   本地计数只剩「无统计可用」的低频场景（首开/回滚/置位后），L1 整串
 *   缓存挡重复。
 *
 * R15 扩员（service-rules §二）：`estimateSession` / `estimateText` /
 * `cancelSessionCounts`——两端 chat-prompt-tokens 计算段的合并单源；会话级
 * 编排依赖由装配面经 {@link PromptUsageManager.mountSessionDeps}
 * 挂载（模块级单例的依赖只能装配期注入，同 TokenizerRegistry 登记表惯例）。
 *
 * @module domain/manager/tokenizer/prompt-usage.manager
 */

import type { ChatMessageData } from "@/api/model/message/message.js";
import type { MessageQuery } from "@/internal/domain/repository/message/port/message.port.js";
import type { Session } from "@/api/model/session/session.js";
import type { SessionKkvService } from "@/api/model/session-kkv/session-kkv.js";
import type { ResolvedPromptTokens } from "@/internal/domain/model/tokenizer/resolved-prompt-tokens.js";
import { MessageBodyText } from "@/internal/domain/component/message/message-body-text-formatter.js";
import type { PromptLlmInputCount } from "@/internal/domain/manager/tokenizer/count-prompt-llm-input.manager.js";
import type { CountPromptLlmInputParams } from "@/api/model/tokenizer/count-prompt-llm-input-params.js";
import { CjkAwareEstimate } from "@/internal/domain/component/tokenizer/cjk-aware-token-estimator.js";
import type { PromptWholeCache } from "@/internal/domain/manager/tokenizer/prompt-whole-cache.manager.js";
import type { PromptWholeCacheEntry } from "@/internal/domain/manager/tokenizer/prompt-whole-cache.manager.js";
import type { ChatTokenEstimateMemo } from "@/internal/domain/manager/tokenizer/chat-token-estimate-memo.manager.js";
import { TokenizerFamilyResolver } from "@/api/common/tokenizer/tokenizer-family-resolver.js";
import { TokenizerRegistry } from "@/api/driver/nmtp.js";
import { SessionApiPromptTokenEntry } from "@/internal/domain/repository/tokenizer/impl/session-api-prompt-token-store.repository.js";
import { TokenChunkCache } from "@/internal/domain/manager/tokenizer/token-chunk-cache.manager.js";
import {Interrupt, Completed, Failed, Outcome, Replaced} from "@/api/common/errors/outcome.js";
import type { PromptBuilder } from "@/internal/domain/manager/prompt/render-prompt.manager.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import { TokenCountTools } from "@/internal/domain/component/tokenizer/token-count-tools-serializer.js";
import { AgentPromptLayout } from "@/api/model/prompt/agent-prompt-layout.js";
import type { PromptUsageApprox } from "@/internal/domain/manager/tokenizer/prompt-usage-approx.manager.js";
import type { SessionPromptInputBundle } from "@/api/model/chat/session-prompt-input-bundle.js";
import { AssertionError } from "@/api/common/util/assert.js";
import type { SessionTokenStats } from "@/api/model/tokenizer/session-token-stats.js";
import { ModelSettings } from "@/api/model/provider/model-settings.js";
import type { Model } from "@/api/model/provider/model.js";
import type { TokenizerOverride } from "@/api/model/tokenizer/tokenizer-override.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";

export type { ResolvedPromptTokens };

/** {@link PromptTokenUsage.resolve} 的可选依赖。 */
export interface ResolveCurrentPromptTokensOptions {
    /**
   * 估算优先：本地分支不做真分词器计数——
   * **先查 L1 整串缓存**（命中零成本直读现成读数，含跨重启种子），
   * miss 才序列化 + heuristic/CJK 折算（`counterKind:"heuristic"`、
   * `estimated:true`，不进任何缓存）。api 命中分支不受影响（仍精确）。
   *
   * 消费方：压缩评估（无统计时估算+0.85 保守系数，**绝不**为阈值判定阻塞
   * run）；UI 标签的首帧（后台再跑精确
   * 全量计数升级显示并暖 L1，L1 暖后首帧即精确、无降级闪烁）。缺省
   * false = 完整口径（家族计数器 + 缓存）。
   */
    readonly preferEstimate?: boolean;
    /**
   * 中途弃权判定：返回非 null
   * {@link Interrupt} 即在检查点收成 `Outcome.cancelled` / `Outcome.replaced`
   * 返回，不再抛哨兵。
   *
   * 缺省 `undefined` = 永不弃权，对既有调用方（含触发器注入闭包）零影响。
   * 读口（mobile/desktop chat-prompt-tokens service）把「run 在途」判据透传
   * 进来后，resolve 链的每处整串级重活之前都有观察点，不再出现「进得去停不下」。
   *
   * 检查点两处（均为「重活之前」而非「重活之后」）：
   * 1. preferEstimate 早退段**序列化之前**——序列化 + `lookupWholeCacheEntry`
   *    内的二次序列化都是整串级的；
   * 2. L1/L2 seed 之后、`PromptLlmInputCount.count` 之前——原生家族计数器整串计数
   *    之前。
   *
   * api 命中分支不设检查点：它只做一次 KKV 读 + 小增量估算，无整串级重活。
   */
    readonly shouldBail?: () => Interrupt | null;
}

/** 读口只需按编号取一个模型。 */
type ModelReader = {
    queryById(savedModelId: string): Promise<Result<Model | null, AppError>>;
};
type TokenCounterModeResult = Promise<Result<TokenizerOverride, AppError>>;

/**
 * per-model token counter 解析集合（service-rules §5.2 自 api/service/provider/impl 迁入的纯规则）。
 * 契约真源住本文件（自 internal/domain/component/provider/token-counter-mode.ts 归位：
 * 纯逻辑层类型上不许有返回 Promise 的函数成员；本管理器是唯一生产消费方）。
 */
export const TokenCounterMode = {
    /**
     * Returns saved model token counter mode, or `"auto"` when model is unknown;
     * 读口失败沿 `Result.err` 透传（五期门⑦）。
     */
    // nm-style: keep-public — token counter 模式解析规则集合成员：唯一生产消费方 PromptUsageManager 与测试消费。
    async resolveForModel(models: ModelReader, savedModelId: string | null | undefined): TokenCounterModeResult {
        if (savedModelId == null || savedModelId === "") {
            return Result.ok("auto");
        }
        const saved = await models.queryById(savedModelId);
        if (!saved.ok) {
            return Result.err(saved.error);
        }
        return Result.ok(saved.value != null ? ModelSettings.tokenCounterMode(saved.value.settings) : "auto");
    },
} as const;

/**
 * R15 会话读口的装配期依赖（{@link PromptUsageManager.estimateSession}
 * 用；组合工厂构造后经 mountSessionDeps 挂载，窄切片不引服务端口）。
 */
export interface PromptTokenUsageSessionDeps {
    /**
     * 会话提示词输入组装窄切片（R7；build 分段弃权判据透传）——结构化窄切片
     * 不引 chat 域 manager 类（同 sessions/models 先例），产物形状类型
     * 真源在 api/model/chat。
     */
    readonly sessionPromptInput: {
        build(
            scope: { readonly projectId: string; readonly sessionId: string },
            definition?: undefined,
            options?: { readonly shouldBail?: () => boolean },
        ): Promise<Result<SessionPromptInputBundle | null, AppError>>;
    };
    /** 会话读口窄切片：读会话级 agent 配置（模型解析链 session.modelId 段）。 */
    readonly sessions: { queryById(id: string): Promise<Result<Session | null, AppError>> };
    /** 服务商模型读口窄切片：token counter override 解析与上下文窗口查询。 */
    readonly models: ModelReader;
    /** 会话消息读口窄切片（R15 兜底读口的序列化段：可见过滤与 `${role}: ${body}` 拼串在 PromptUsageApprox）。 */
    readonly messages: { queryByParams(params: MessageQuery): InFlightRequest<ChatMessageData[]> };
    /** 工作区当前模型读口窄切片（R15 兜底读口的模型探测兜底段：build 失败容忍回 workspace 当前模型）。 */
    readonly workspaceModel: { getCurrentModelId(): Promise<Result<string | undefined, AppError>> };
}

/**
 * 首帧组装产物的复用包（r3-cache-3 暖机契约的落地面）：{@link PromptUsageManager.estimateSession}
 * 的可选入参。基线 desktop countWithWarm 的契约是「首帧 resolve 与紧随其后的后台
 * 暖机**复用同一份 params**（暖机不重新组装）」——暖机轮由调用方把首帧
 * build 产物与首帧解析的 savedModelId 原样传回，estimateSession 跳过 ①build 与
 * ③模型解析段（零可见消息重读、零会话配置重读），只重算 ④~⑦ 计数段；模型是否
 * 已变的判活仍由调用方在推送段执行（desktop isPreciseWarmStillCurrent）。纯数据，
 * 不把任何可调用通道交给应用。
 */
export interface EstimateSessionReplay {
    /** 首帧 estimateSession 回带的组装产物（SessionTokenStats.bundle）。 */
    readonly bundle: SessionPromptInputBundle;
    /** 首帧解析的模型身份（SessionTokenStats.savedModelId；undefined = 无模型兜底档，暖机不排）。 */
    readonly savedModelId: string | undefined;
}

/** {@link PromptUsageManager.estimateSession} 的入参（R15）。 */
export interface EstimateSessionParams {
    /** 项目 id。 */
    readonly projectId: string;
    /** 会话 id。 */
    readonly sessionId: string;
    /**
   * 估算优先（负责人裁决 A 升级裁决：计算本身的入参，必填不给默认）——
   * 首帧 true（API miss 廉价估算即回，后台再暖精确）、升级轮/补读 false
   * （完整口径真计数）。两端调用点原样传现值，不许归一。
   */
    readonly preferEstimate: boolean;
    /** 「run 在途」判据（可选）：透传 build 分段检查点与 resolve 弃权检查点，位置不变；命中沿 null 返回。 */
    readonly shouldBail?: () => boolean;
    /** 首帧产物复用包（可选）：传入即跳过 ①build 与 ③解析段（见 {@link EstimateSessionReplay}）；缺省自 build。 */
    readonly replay?: EstimateSessionReplay;
}

export class PromptUsageManager {
    private sessionDeps: PromptTokenUsageSessionDeps | undefined;

    /** prompt token 计数编排（内部行 promptLlmInputCount）。 */
    private get promptLlmInputCount(): PromptLlmInputCount { return CoreContainer.get("promptLlmInputCount"); }

    /** chip token 读数进程内记忆（内部行 chatTokenEstimateMemo）。 */
    private get memo(): ChatTokenEstimateMemo { return CoreContainer.get("chatTokenEstimateMemo"); }

    /** token 读口近似链（内部行 promptUsageApprox）。 */
    private get approx(): PromptUsageApprox { return CoreContainer.get("promptUsageApprox"); }

    /** 提示词组装绑定面（内部行 promptBuilder）。 */
    private get promptBuilder(): PromptBuilder { return CoreContainer.get("promptBuilder"); }

    /** 会话 KKV（内部行 sessionKkv）：API 占用跨重启恢复的读写口。 */
    private get sessionKkv(): SessionKkvService { return CoreContainer.get("sessionKkv"); }

    /** L1 整串 prompt 计数缓存（常驻内部行 promptWholeCache）。 */
    private get promptWholeCache(): PromptWholeCache { return CoreContainer.get("promptWholeCache"); }

    /** L2 块 token 平面缓存（常驻内部行 tokenChunkCache；键/scope/载荷契约经 TokenChunkCache 静态成员）。 */
    private get tokenChunkCache(): TokenChunkCache { return CoreContainer.get("tokenChunkCache"); }

    /** 装配期挂载 R15 会话读口依赖（estimateSession 调用前必须完成；重复挂载覆盖）。 */
    // nm-style: keep-public — 装配接缝：唯一调用点在 api/factory/tokenizer 的 mountPromptOrchestration（装配期注入会话读口依赖），本方法独占私有字段 sessionDeps 的写入，承载 estimateSession/estimateSessionFallback 的装配不变量；检测器生产口径不含 api 层引用。
    mountSessionDeps(deps: PromptTokenUsageSessionDeps): void {
        this.sessionDeps = deps;
    }

    /**
   * 两分支共用的记忆键构造。键含
   * `模型|指纹|消息尾戳|tools|layout 摘要`——
   * agent 定义被编辑后键跟着变，不再命中旧读数。
   *
   * **只在调用处求值**：函数体里的消息尾戳会对 `messages` 做一次
   * JSON.stringify，两个调用点必须留在弃权检查点之后。
   */
    private buildMemoKey(params: CountPromptLlmInputParams): string | null {
        return this.memo.buildKey({
            savedModelId: params.savedModelId,
            workplaceFingerprint: params.ctx?.workplaceFingerprint,
            messages: params.ctx?.messages,
            tools: params.tools,
            layout: params.layout,
        });
    }

    /**
   * API 命中时的增量估算：锚点之后追加的可见消息折算 token。
   *
   * 口径说明：
   * - 序列化用 `MessageBodyText.formatForCliPreview`（`role: body` 段、`\n\n` 连接），
   *   与驱动整串序列化的消息段同构——增量本来就是估算，不追求逐 token 对齐。
   *   传入的 ctx.messages 是 prepare 之后的消息（附件已 wrap 进文本块），
   *   大附件的正文天然计入增量。
   * - heuristic 是 `ceil(字符/3.35)` 的英文口径、对中文低估八成，取
   *   `max(heuristic, CJK 感知保守下限)`——中文增量不被低估过半（阈值方向
   *   安全）、英文小幅高估无害；增量本体小（run 内一步的 assistant +
   *   tool_results，或一条新 user 消息），下一次请求的 usage 到达即被真值
   *   覆盖（agent-runner 每 step 回锚）。
   * - 回滚把尾部物理删除后 seq 复用，锚点可能短暂指向「已不存在的高 seq」→
   *   过滤结果为空、delta=0，基线原样使用，下一次 usage 自愈（回滚路径本身
   *   会失效该条目，此为双保险）。
   */
    // nm-style: keep-local — 增量口径（锚点过滤 + CJK 下限）是 API 命中分支的独立估算阶段，内联进返回对象会拆散口径。
    private async estimateAnchoredDelta(anchorSeq: number | undefined, params: CountPromptLlmInputParams): Promise<number> {
        if (anchorSeq == null) {
            return 0;
        }
        const messages: readonly ChatMessageData[] | undefined = params.ctx?.messages;
        if (messages == null || messages.length === 0) {
            return 0;
        }
        const tail = messages.filter((m) => m.seq > anchorSeq && !m.hidden);
        if (tail.length === 0) {
            return 0;
        }
        const segments = tail.map((m) => MessageBodyText.formatForCliPreview(m));
        const lines = segments.map((parts) => parts.map((p) => `${p.role}: ${p.body}`).join("\n\n"));
        const text = lines.join("\n\n");
        if (text.length === 0) {
            return 0;
        }
        const heuristic = await this.approx.approximationCounter().countText(text);
        return Math.max(heuristic.tokenCount, CjkAwareEstimate.estimate(text));
    }

    /**
   * preferEstimate 分支的 L1 整串缓存预查：键构造与计数编排完全同款
   * （scope = vendorModelId/override/family/driverName；指纹 = 整串+tools 串
   * 前 16 hex），命中即可零成本返回现成读数。进程内 miss 且带 session KKV
   * 时先种再查一次（跨重启续命——后台暖机/上一轮精确计数落过盘）；种子
   * 失败/无行由 seedFromKkv 自身静默，这里按 miss 走估算。
   */
    // nm-style: keep-local — L1 预查是独立 IO 管线（注册中心取身份段 + KKV 种子 + 双层缓存查），内联会把整段 try/catch 塞进估算分支。
    private async lookupWholeCacheEntry(sessionId: string, params: CountPromptLlmInputParams, serialized: string): Promise<PromptWholeCacheEntry | null> {
        // 预查是纯优化：任何一步失败（registry 异常 / KKV 种子失败）都静默按
        // miss 走估算——估算路径是首帧与压缩评估的关键路径，不能被 L1 预查带崩。
        try {
            const override = params.tokenizerOverride ?? (await TokenizerRegistry.getTokenizerOverride?.()) ?? "auto";
            const vendorModelId = await this.promptLlmInputCount.resolveVendorModelIdFromSaved(params.savedModelId, params.resolveVendorModelId);
            const family = TokenizerFamilyResolver.resolve(vendorModelId, override);
            const scope = TokenChunkCache.buildCounterScope({
                vendorModelId,
                tokenizerOverride: override,
                tokenizerFamily: family,
                driverName: TokenizerRegistry.driverName,
            });
            const contentHash = TokenChunkCache.chunkHash16(serialized);
            const hit = this.promptWholeCache.lookup("", scope, contentHash);
            if (hit != null) {
                return hit;
            }
            if (this.sessionKkv != null) {
                await this.promptWholeCache.seedFromKkv(this.sessionKkv, sessionId);
                return this.promptWholeCache.lookup("", scope, contentHash) ?? null;
            }
            return null;
        } catch {
            return null;
        }
    }

    /**
   * 展示与压缩共用的唯一读口。签名必带 `sessionId`。
   *
   * 命中判定：热层（进程内 Map）→ session KKV。两条路径上若值的
   * `savedModelId` 指纹与本次请求的 `params.savedModelId` 不符，一律当 miss
   * （换模型后旧口径的占用不再适用，且避免把上一个模型的精确值喂给新模型的
   * 阈值判定）；无指纹（旧格式值）按兼容处理照常采用。
   */
    async resolve(sessionId: string, params: CountPromptLlmInputParams, options?: ResolveCurrentPromptTokensOptions): Promise<Outcome<ResolvedPromptTokens>> {
        // 弃权检查点执行语义（检查点见下方两处调用）：未传 shouldBail 恒
        // null；命中即把调用方给的 Interrupt 直作 Outcome 的 cancelled/replaced
        // 分支返回。api 命中分支不设
        // 检查点：只一次 KKV 读 + 小增量估算，无整串级重活，不值得为它加判据。
        const entry = await SessionApiPromptTokenEntry.read(this.sessionKkv, sessionId);
        if (entry != null && (entry.savedModelId == null || entry.savedModelId === params.savedModelId)) {
            const delta = await this.estimateAnchoredDelta(entry.anchorSeq, params);
            return new Completed({
                    tokenCount: entry.promptTokens + delta,
                    source: "api",
                    estimated: false,
                    counterKind: "api",
                    atMs: entry.atMs,
                });
        }

        // message-token-cache 分层挂接：计数编排只做内存层（L1 整串
        // 查/写 + L2 块查/写），**代际推进与 KKV 持久化挂本读口的本地计数分支**——
        // 编排签名零改动，CLI / 测试直接调 count 时不推代、不落盘，行为与无缓存前
        // 的计数路径一致。
        //
        // - 调计数前：有 session KKV 时先 `seedFromKkv`（进程重启后把上次落盘的
        //   块表载入为最旧可用代种子，跨重启续命 L2 命中）；
        // - 计数返回后：`advanceGeneration` 收尾这一轮「本地计数周期」——代际轮换
        //   无条件执行（无 sessionKkv 的 CLI / 测试场景只推内存代、不 persist），
        //   KKV 落盘仅在 sessionKkv 装配且本轮为真实刷新时发生（realRefresh 恒
        //   true：读口的本地分支本身就是用户可见的真实刷新，不存在预热路径）。
        const sessionKkv = this.sessionKkv;

        // 估算优先：无统计可用时不做真分词器计数——但**先查 L1 整串缓存**：
        // L1 命中是零成本现成精确值，
        // 拒读它会让「后台暖机写的 L1 永远没人消费」、chip 在 api miss 期间锁死
        // 估算档（mobile 同病为「精确→估算→升级」降级闪烁）——与统计优先
        // 「有哪个用哪个」口径相悖。键构造与计数编排完全同款（scope = 模型/
        // override/家族/驱动名，指纹 = 整串+tools 串前 16 hex）；无驱动注册时
        // （触发器测试场景）跳过预查，直接估算。
        // miss 时序列化 + 廉价估算即回（不进 L1/L2、不推代际、不落 KKV：瞬态
        // 估读没有缓存价值）。取 `max(registry approximation, CJK 感知保守下限)`：
        // heuristic 的 /3.35 是英文口径、中文低估八成，CJK 下限把偏差压回有界
        // （消费方语义见 ResolveCurrentPromptTokensOptions.preferEstimate）。
        if (options?.preferEstimate === true) {
            // 弃权检查点①：必须在**序列化之前**。下方 serializePromptLlmInput 与
            // lookupWholeCacheEntry 内部的 chunkHash16 各自把整串过一遍，
            // 检查点放在序列化之后等于「观察点在重活后面」。
            const stopped = options?.shouldBail?.() ?? null;
            if (stopped != null) {
                return stopped;
            }
            // 估算读数记忆：同「workplace 指纹 + 消息
            // 尾戳 + tools + 模型 + layout」⇒ 序列化产物同值，serialize/hash/count
            // 三趟整串线性扫全免。条目也可能来自精确分支的回写（升级语义：
            // 命中即精确档，与下方 L1 预查同精神，不给「锁死估算档」留口）。
            const memoKey = this.buildMemoKey(params);
            if (memoKey != null) {
                const memoHit = this.memo.lookup(sessionId, memoKey);
                if (memoHit != null) {
                    return new Completed({
                            tokenCount: memoHit.tokenCount,
                            source: "local",
                            estimated: memoHit.estimated,
                            counterKind: memoHit.counterKind,
                        });
                }
            }
            // 增量分解估算：CJK 估算是逐字符
            // 计数、完全可加——workplace 段的估读按指纹缓存（同前缀跨刷新/跨会话零
            // 成本），只对消息/system/tools 段现算。内容变更后的估算从 O(整串三趟)
            // 降到 O(消息段)。
            //
            // 分解口径（哨兵替换法）：render-prompt 把 display **原样**嵌进 workplace
            // 合成消息（appendWorkplacePair*：`body = ctx.workplaceDisplay`，无转义），
            // 故用单字符哨兵替换 display 再序列化——成对合成消息（user 正文 +
            // assistant done 应答）与全部包装结构都留在「哨兵版」串里，估读
            // = cjk(哨兵串) − cjk(哨兵) + 指纹缓存值，与整串口径的差异只剩各段
            // ceil 的 ±1。门控对齐 render 侧：layout 无 workplace 块时 display 根本
            // 不进序列化产物（appendWorkplacePairIfPresent 早退），不分解。
            // 有指纹时也跳过下方 L1 预查——它要 serialize+hash 整串，
            // 恰是要消灭的成本；「同内容已有精确读数」由上方记忆精确条目覆盖。
            const fingerprint = params.ctx?.workplaceFingerprint;
            if (fingerprint != null && params.ctx != null && AgentPromptLayout.hasWorkplace(params.layout) && params.ctx.workplaceDisplay.length > 0) {
                let wpEstimate = this.memo.lookupWorkplaceEstimateByFingerprint(fingerprint);
                if (wpEstimate == null) {
                    wpEstimate = CjkAwareEstimate.estimate(params.ctx.workplaceDisplay);
                    this.memo.rememberWorkplaceEstimateByFingerprint(fingerprint, wpEstimate);
                }
                const WP_SENTINEL = "W";
                const sentinelInput = { ...params.ctx, workplaceDisplay: WP_SENTINEL };
                const sentinelSerialized = await this.promptBuilder.cliText(params.layout, sentinelInput);
                // nm-style: keep-branch — 纯传错判断（上一步错误原样交还），按 3.6 例外保留提前返回。
                if (!sentinelSerialized.ok) {
                    return new Failed(sentinelSerialized.error);
                }
                const sentinelText = sentinelSerialized.value + TokenCountTools.serialize(params.tools);
                const tokenCount = wpEstimate + CjkAwareEstimate.estimate(sentinelText) - CjkAwareEstimate.estimate(WP_SENTINEL);
                this.memo.remember(sessionId, memoKey!, {
                    tokenCount,
                    estimated: true,
                    counterKind: "heuristic",
                });
                return new Completed({
                        tokenCount,
                        source: "local",
                        estimated: true,
                        counterKind: "heuristic",
                    });
            }
            const serializedResolved = await this.promptBuilder.cliText(params.layout, params.ctx);
            // nm-style: keep-branch — 纯传错判断（上一步错误原样交还），按 3.6 例外保留提前返回。
            if (!serializedResolved.ok) {
                return new Failed(serializedResolved.error);
            }
            const serialized = serializedResolved.value + TokenCountTools.serialize(params.tools);
            const cached = await this.lookupWholeCacheEntry(sessionId, params, serialized);
            if (cached != null) {
                // 命中即原样返回（与计数编排的 L1 命中同语义；条目可能是精确档或
                // heuristic 档——后者与下方估算等价，返回谁都不是降级）。
                return new Completed({
                        tokenCount: cached.tokenCount,
                        source: "local",
                        estimated: cached.estimated,
                        counterKind: cached.counterKind,
                    });
            }
            // 单趟计数：`max(heuristic, CJK 感知)` 是两趟整串扫，
            // 数学上 CJK 感知恒 ≥ heuristic（CJK 部分 1.64 > 1/3.35，非 CJK 部分
            // 同为 /3.35，仅在纯非 CJK 文本上差一个 ceil 取整）——大串上第二趟纯
            // 浪费，直接用 CJK 感知单趟。
            const tokenCount = CjkAwareEstimate.estimate(serialized);
            if (memoKey != null) {
                this.memo.remember(sessionId, memoKey, {
                    tokenCount,
                    estimated: true,
                    counterKind: "heuristic",
                });
            }
            return new Completed({
                    tokenCount,
                    source: "local",
                    estimated: true,
                    counterKind: "heuristic",
                });
        }

        if (sessionKkv != null) {
            await this.tokenChunkCache.seedFromKkv(sessionKkv, sessionId);
            // L1 整串条目同样跨重启续命：native 档（原生过桥）只有 L1 可挡
            // 「重进会话重复原生整串计数」，重启后靠这份种子直接命中。
            await this.promptWholeCache.seedFromKkv(sessionKkv, sessionId);
        }

        // 弃权检查点②：L1/L2 seed 之后、PromptLlmInputCount.count 之前。家族原生计数器
        // 整串计数是 resolve 链最重的一步，必须让它成为「起跑前先看
        // 一眼」的形态——落在它之后就等于没有弃权点。
        const stopped = options?.shouldBail?.() ?? null;
        if (stopped != null) {
            return stopped;
        }
        // 精确档记忆预查：后台精确升级**每次进会话都会
        // 跑**，即便 L1 已有整串条目也要付 serialize+hash。同键记忆
        // 里已有精确读数（上一轮升级/完整口径回写）时直接复用，重复进入的成本归
        // 零。命中但只有估读时照旧走真计数——升级本来就是来补精确值的。
        const preciseMemoKey = this.buildMemoKey(params);
        if (preciseMemoKey != null) {
            const preciseMemoHit = this.memo.lookup(sessionId, preciseMemoKey);
            if (preciseMemoHit != null && preciseMemoHit.estimated === false) {
                return new Completed({
                        tokenCount: preciseMemoHit.tokenCount,
                        source: "local",
                        estimated: false,
                        counterKind: preciseMemoHit.counterKind,
                    });
            }
        }
        // 本地分支回落模型自身家族的计数器（fa 路由语义；不对原生家族强制
        // cl100k 估算——见模块头「统计优先」说明）。估读的
        // estimated / counterKind 是编排归一后的口径（fallback 档如实报 heuristic）。
        //
        // sessionId 一行透传：读口自带
        // 会话实参、计数 params 此前却没有归属信息源。不新建对象语义——展开原
        // params 后覆盖 sessionId 一项，调用方显式传的值本就以本读口实参为准
        // （读口签名必带 sessionId，两者冲突时以读口为准才是正确归属）。
        const local = await this.promptLlmInputCount.count({ ...params, sessionId });
        // nm-style: keep-branch — 纯传错判断（上一步错误原样交还），按 3.6 例外保留提前返回。
        if (!local.ok) {
            return new Failed(local.error);
        }
        this.tokenChunkCache.advanceGeneration(sessionId, {
            persist: { sessionKkv },
            realRefresh: true,
        });
        this.promptWholeCache.persistPendingWrites(sessionKkv, sessionId);
        // 精确读数回写记忆（升级语义，见 chat-token-estimate-memo 模块头）：后台
        // 精确升级完成后，下一次估算帧在同一内容键上直接命中精确档——不需要 L1
        // 预查兜底也不存在「锁死估算档」的回归口。失败/降级读数（heuristic 档）
        // 同样如实入册：同键复用与当场重算同值，不是缓存污染。
        if (preciseMemoKey != null) {
            this.memo.remember(sessionId, preciseMemoKey, {
                tokenCount: local.value.tokenCount,
                estimated: local.value.estimated,
                counterKind: local.value.counterKind,
            });
        }
        return new Completed({
                tokenCount: local.value.tokenCount,
                source: "local",
                estimated: local.value.estimated,
                counterKind: local.value.counterKind,
            });
    }

    /**
   * run 每 step 回锚写口（包 SessionApiPromptTokenEntry.write）：agent-runner
   * 的两个回锚 chokepoint 经此写入，写入后可被下一次 resolve 的 api 命中分支
   * 读到（T-T8）。nm-style: keep-public — spec §4 指定的读口收口成员（apps 与
   * agent-runner 的跨层唯一写入口），不是单行转手 wrapper。
   */
    recordUsage(sessionId: string, usage: { promptTokens: number; atMs: number; savedModelId?: string; anchorSeq?: number }): void {
        SessionApiPromptTokenEntry.write(this.sessionKkv, sessionId, usage);
    }

    /** 失效（置位/压缩/回滚路径沿用现 invalidate 双删语义：进程内热层 + session KKV）。 */
    invalidate(sessionId: string): Promise<void> {
        return SessionApiPromptTokenEntry.invalidate(this.sessionKkv, sessionId);
    }

    /**
   * 会话 token 读口（R15）：desktop `computeStats` 与 mobile `loadWithFlag`
   * 两份计算段合并后的单源。链路：build（分段弃权透传）→ build/resolve 边界
   * 弃权检查点 → 会话 agent 配置 → 模型解析链（agent pin → session.modelId）→
   * 无模型 heuristic 兜底 / 有模型 override 解析 + resolve → contextWindow。
   * 弃权沿 `null`（裁决 A：弃权是数据不是错误）；preferEstimate / shouldBail
   * 按调用方现值透传，检查点位置不变。
   */
    async estimateSession(params: EstimateSessionParams): Promise<Result<SessionTokenStats | null, AppError>> {
        const deps = this.sessionDeps;
        // nm-throw: keep — 装配不变量破坏（本成员被调用前装配面必须 mountSessionDeps；装配缺失是装配代码写错，静默只会掩盖根因），按总纲走 AssertionError，不占产品码，依赖方兜底转码收口
        if (deps == null) {
            throw new AssertionError("PromptTokenUsage.estimateSession：会话读口依赖未挂载（装配缺失）");
        }
        const { projectId, sessionId, preferEstimate, shouldBail } = params;

        // ① 会话提示词输入组装（R7 管理器；分段弃权判据透传，desktop buildAdapter 同款
        // options）。replay 复用包传入时整段跳过（r3-cache-3 暖机契约：暖机不重新组装，
        // 与基线 countWithWarm「首帧与暖机复用同一份 params」逐字同义）。
        let definition: SessionPromptInputBundle["definition"];
        let layout: SessionPromptInputBundle["layout"];
        let ctx: SessionPromptInputBundle["ctx"];
        let bundle: SessionPromptInputBundle;
        if (params.replay != null) {
            ({ definition, layout, ctx } = params.replay.bundle);
            bundle = params.replay.bundle;
        } else {
            const built = await deps.sessionPromptInput.build({ projectId, sessionId }, undefined, shouldBail != null ? { shouldBail } : undefined);
            if (!built.ok) {
                return Result.err(built.error);
            }
            // build 分段弃权（run 在途）：沿 null 通道收口（error-matrix-final R3）。
            if (built.value == null) {
                return Result.ok(null);
            }
            ({ definition, layout, ctx } = built.value);
            bundle = built.value;
        }

        // ② build/resolve 关键边界的弃权检查点（desktop computeStats 同款逐字）：
        // build 的分段 bail 只管得到 build 段内部，最后一段 bail 到 resolve 派发之间
        // 还夹着读会话绑定、模型解析、resolveTokenCounterMode 三次
        // IO——run 起步的窗口正落在这里。命中即返回 null 哨兵（保留旧标签），
        // 绝不放行到 resolve（error-matrix-final R3）。replay 分支没有 build 段，
        // 该检查点随 build 一起跳过（resolve 自身的弃权检查点仍生效，同基线暖机）。
        if (params.replay == null && shouldBail?.() === true) {
            return Result.ok(null);
        }

        // ③ 会话级 agent 配置（模型解析链 agent pin → session.modelId）。replay 复用包
        // 原样携带首帧解析值（暖机轮的 savedModelId 固定为首帧那一份——模型是否已变
        // 的判活在调用方推送段，判活命中「已变」才补读）。
        let savedModelId: string | undefined;
        if (params.replay != null) {
            savedModelId = params.replay.savedModelId;
        } else {
            const session = await deps.sessions.queryById(sessionId);
            if (!session.ok) {
                return Result.err(session.error);
            }
            savedModelId = definition.model ?? session.value?.agentConfig?.modelId;
        }

        // ④ 无模型兜底（desktop computeStats:191-204 与 mobile :183-192 同款合并）：
        // UI 读口拿不到定义，恒不拼 tools（口径差是已登记收窄，压缩评估路径由
        // agent-runner 传 tools 那是真口径）。仍然走真分词器（cl100k）而不是字符
        // 折算：取 `forFamily("heuristic")`（驱动注册的 approximation counter，
        // cl100k 优先）而不是 `registry.approximation`（core 字符折算地板）——
        // desktop 恒有 node 驱动注册、mobile 恒有 rn 驱动注册（T-T9c/T-T10）；
        // 无驱动注册（测试/未装配）回落字符折算地板。contextWindow 无模型即 undefined。
        if (!savedModelId) {
            const serialized = await this.promptBuilder.cliText(layout, ctx);
            if (!serialized.ok) {
                return Result.err(serialized.error);
            }
            const count = await this.approx.countFallback(serialized.value);
            return Result.ok({ tokenCount: count, estimated: true, counterKind: "heuristic", contextWindow: undefined, source: "local", savedModelId: undefined, bundle });
        }

        // ⑤ token counter override 解析（desktop/mobile 同款 TokenCounterMode 链：
        // saved model settings 的 per-model override，未知模型 "auto"）。
        const mode = await TokenCounterMode.resolveForModel(deps.models, savedModelId);
        if (!mode.ok) {
            return Result.err(mode.error);
        }

        // ⑥ 完整读口（desktop countWithWarm / mobile resolve 段同参同 options）：
        // 传 sessionKkv 命中上次 completed run 落库的 API 占用（含跨重启），与压缩
        // 评估同一读口、同一口径；preferEstimate / shouldBail 按调用方现值透传
        // （mobile :225-232 同款 boolean → Interrupt 映射，run 在途收 replaced）。
        const outcome = await this.resolve(sessionId, { layout, ctx, savedModelId, registry: TokenizerRegistry, tokenizerOverride: mode.value, resolveVendorModelId: true }, {
            ...(preferEstimate ? { preferEstimate: true } : {}),
            shouldBail: shouldBail != null ? (): Interrupt | null => (shouldBail() === true ? new Replaced() : null) : undefined,
        });
        if (outcome.kind === "failed") {
            // core 读口的已知失败：沿 Result 上行（错误通道迁移四期），不吞成弃权。
            return Result.err(outcome.error);
        }
        if (outcome.kind !== "completed") {
            // 中途弃权（run 起步）：沿 null 通道收口（desktop countWithWarm 同款：
            // computeStats 返回 null，绝不进 fallback）。
            return Result.ok(null);
        }
        const result = outcome.value;

        // ⑦ contextWindow 轻查询（desktop countWithWarm / mobile 同款；失败沿
        // Result 上行，resilient 收口降级）。
        const cw = await deps.models.queryById(savedModelId);
        if (!cw.ok) {
            return Result.err(cw.error);
        }
        return Result.ok({ tokenCount: result.tokenCount, estimated: result.estimated, counterKind: result.counterKind, contextWindow: cw.value != null ? ModelSettings.contextWindowTokens(cw.value.settings) : undefined, source: result.source, savedModelId, bundle });
    }

    /**
   * 会话兜底读口（R15）：mobile `loadFallback` 的下沉单源——消息级近似序列化
   * （可见过滤 + `${role}: ${body}` 拼串口径单源在 {@link PromptUsageApprox}）+
   * heuristic 兜底计数 + 模型身份/contextWindow 探测（探测链与
   * {@link PromptUsageManager.estimateSession} 同源：agent pin →
   * session.modelId，build 失败容忍回 workspace 当前模型——mobile 旧链逐字）。
   * estimateSession 已知失败时 resilient 的回落通道，恒走廉价口径（不进真分词
   * 链）；探测失败不整体失败（contextWindow 收 undefined，与旧 catch 同终端）。
   */
    async estimateSessionFallback(params: { projectId: string; sessionId: string }): Promise<Result<SessionTokenStats | null, AppError>> {
        const deps = this.sessionDeps;
        // nm-throw: keep — 装配不变量破坏（本成员被调用前装配面必须 mountSessionDeps；装配缺失是装配代码写错，静默只会掩盖根因），与 estimateSession 同款 AssertionError 通道
        if (deps == null) {
            throw new AssertionError("PromptTokenUsage.estimateSessionFallback：会话读口依赖未挂载（装配缺失）");
        }
        const all = await deps.messages.queryByParams({ sessionId: params.sessionId }).result;
        if (all.kind === "failed") {
            return Result.err(all.error);
        }
        if (all.kind !== "completed") {
            return Result.ok(null);
        }
        // 消息级近似序列化（mobile loadFallback 同款口径）：可见消息逐条
        // `${role}: ${body}` 拼串、`\n\n` 连接——build 全链失败时的「仍可一用」
        // 退化口径，只统计可见消息正文、不做整串装配。
        const serialized = all.value.filter((m) => !m.hidden).map((m) => `${m.role}: ${MessageBodyText.fromBlocks(m.content.blocks)}`).join("\n\n");
        const count = await this.approx.countFallback(serialized);
        // 模型身份探测（mobile 旧链逐字）：workspace 读失败整体 err（旧 loadFallback 同款），
        // build 失败/弃权容忍回 workspace 当前模型。
        const workspace = await deps.workspaceModel.getCurrentModelId();
        if (!workspace.ok) {
            return Result.err(workspace.error);
        }
        const workspaceModelId = workspace.value ?? "";
        let savedModelId: string | undefined;
        const built = await deps.sessionPromptInput.build({ projectId: params.projectId, sessionId: params.sessionId });
        if (!built.ok || built.value == null) {
            savedModelId = workspaceModelId || undefined;
        } else {
            const session = await deps.sessions.queryById(params.sessionId);
            savedModelId = session.ok ? built.value.definition.model ?? session.value?.agentConfig?.modelId : workspaceModelId || undefined;
        }
        let contextWindow: number | undefined;
        if (savedModelId) {
            const cw = await deps.models.queryById(savedModelId);
            // 已知失败与未知异常同收 undefined（错误通道迁移四期：兜底探测不再上抛）。
            contextWindow = cw.ok && cw.value != null ? ModelSettings.contextWindowTokens(cw.value.settings) : undefined;
        }
        return Result.ok({ tokenCount: count, estimated: true, counterKind: "heuristic", source: "local", contextWindow, savedModelId });
    }

    /**
   * 整段文本兜底计数（R15）：吃掉两端对 `TokenizerFamilyRegistry.forFamily("heuristic")`
   * 的直摸（desktop computeStats / mobile countFallback），口径单源在
   * {@link PromptUsageApprox.countFallback}——驱动注册的 approximation counter
   * （cl100k 优先）优先，无驱动注册回落 core 字符折算地板。
   * `savedModelId` 可选：驱动 heuristic 工厂的模型身份段（两端兜底恒传
   * vendorModelId ""，缺省同值）。
   */
    async estimateText(text: string, savedModelId?: string): Promise<Result<number, AppError>> {
        return Result.ok(await this.approx.countFallback(text, savedModelId));
    }

    /**
   * 取消某会话在途的精确计数（R15）：吃掉 mobile `cancel` 的注册中心直调——
   * 经 `TokenizerFamilyRegistry.cancelSessionCounts` 能力槽下发（rn 驱动
   * register 注入桥实现；desktop 缺省 undefined 时 no-op 不抛）。
   */
    cancelSessionCounts(sessionId: string): void {
        TokenizerRegistry.cancelSessionCounts?.(sessionId);
    }
}

