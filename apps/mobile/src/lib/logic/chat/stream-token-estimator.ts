/**
 * mobile 侧实时 token 估算器绑定（流式指标条）。
 *
 * 把 `SessionStreamUnit` 的逐 delta 实时估算接到 core 公共估算件上：按九桶
 * 特征权重估（`TokenFeatureBuckets.estimateRaw`），不再有真分词器与编码表。
 * - 权重随会话占用读数带出（`estimateSession` 返回值自带 savedModelId 与
 *   rates，核心按模型在线学、没有观测数据时兜底 gpt 起点权重），由
 *   chat-prompt-tokens 的读口回填进本模块的权重落点；
 * - 读取会话/智能体/权重是异步的，单元创建是同步的：解析结果落**会话级 rates
 *   提示缓存**（带 10 分钟 TTL，换模型后不沿用旧权重），装配方在会话切换时
 *   预热（`primeModelHint`）；没赶上（或该会话没有模型）时 `createForSession`
 *   直接用 gpt 起点权重（`TOKEN_ESTIMATE_START_RATES`）建估算器，usage 真值
 *   到达后仍会重锚基线；
 * - 权重在估算器创建时**一次定死**，run 中途不切换（换权重会让累计值跳变、
 *   污染速率窗口）；要换只能等下一个 run。
 *
 * 读值语义不变（SessionStreamUnit 承担）：`max(0, 基线 + 增量估算)`，usage
 * 到达时重锚基线。
 *
 * 三张缓存表收在实例字段里，进程内共享一份 `StreamTokenEstimator` 单例。
 *
 * @module lib/logic/chat/stream-token-estimator
 */

import {IncrementalTokenCounter, TOKEN_ESTIMATE_START_RATES, TokenFeatureBuckets, type TokenEstimateRates} from '@novel-master/core/common';
import type {IncrementalTokenCounter as IncrementalTokenCounterContract} from '@novel-master/core/model/tokenizer';

/** core Result 的线上结构（`Result` 本体尚未进 public 面，三期收口时换真类型）。 */
type ResultWire<T> = {readonly ok: true; readonly value: T} | {readonly ok: false; readonly error: unknown};

/**
 * 估算器的声明式依赖（成员 = 估算器消费的读取口，签名收声明式依赖对象，
 * 组装根/薄委托闭包按成员拼对象传入）。会话与智能体两口解析 savedModelId，
 * `rates` 口按它取当前权重。
 */
export interface StreamTokenEstimatorDeps {
    readonly sessions: {
        // ResultWire：core 的 Result 线上结构（`Result` 本体尚未进 public 面，三期收口）。
        /** 会话行：所属项目与智能体绑定（agent 定义两层解析要先查项目层）。 */
        queryById(id: string): Promise<ResultWire<{projectId: string; agentConfig: {agentId: string; modelId?: string | undefined} | null} | null>>;
    };
    readonly agentService: {
        // 单条定义的两个读口（各只查本层）：读口已知失败走 Result（结构同 ResultWire）。
        queryAgentFromProject(projectId: string, agentId: string): Promise<ResultWire<{model?: string | undefined} | null>>;
        queryAgentFromGlobal(agentId: string): Promise<ResultWire<{model?: string | undefined} | null>>;
    };
    readonly rates: {
        // ResultWire：core 的 Result 线上结构（`Result` 本体尚未进 public 面，三期收口）。
        /** 会话当前模型的九桶权重；该模型还没有会话读数时失败（已知失败，不抛）。 */
        rates(savedModelId: string): Promise<ResultWire<TokenEstimateRates>>;
    };
}

/** 会话级 rates 提示缓存（异步解析结果；上限防无界增长）。 */
const RATES_HINT_CACHE_MAX = 32;
/**
 * 提示条目存活时长：用户可能在会话内换模型（模型选择器改的是会话配置），
 * 过期的提示会让人换模型后继续按旧权重估算、偏差静默发生。过期判定与
 * 淘汰都收在读口一处（见 `createForSession`），prime 不重复判时钟。
 */
const RATES_HINT_TTL_MS = 10 * 60_000;

class StreamTokenEstimatorStore {
    /** 会话级 rates 提示缓存。 */
    private readonly ratesBySession = new Map<string, {readonly rates: TokenEstimateRates | null; readonly atMs: number}>();
    /** 在途解析（同会话去重，避免每次 startRun 都打一轮仓储）。 */
    private readonly ratesInFlight = new Set<string>();
    /**
     * 会话估算带出的权重落点（savedModelId → 最近一次读数随行的 rates）：生产装配
     * 的权重读口从这里取，写入点只有 chat-prompt-tokens 的会话占用读数。落点为空
     * （该模型还没读过）时读口返回已知失败，prime 对失败不落提示缓存——本轮用
     * 起点权重，读数落地后由 prime 回填提示缓存。无 TTL：权重随会话读数刷新，FIFO 上限与提示
     * 缓存同预算（落点同样只是「首轮少猜一次权重」，丢旧无害）。
     */
    private readonly ratesByModel = new Map<string, TokenEstimateRates>();

    /**
     * 建一条实时 token 估算器（尾窗增量计数）：encode 换成按九桶权重的无状态估算，
     * 计数器的固化/尾窗/失败语义不变。
     */
    // nm-style: keep-public — stream-token-estimator.test.ts 直接 import 多用例断言（计数口径），测试锁名
    create(rates: TokenEstimateRates): IncrementalTokenCounterContract {
        return IncrementalTokenCounter.create({encode: (text: string) => TokenFeatureBuckets.estimateRaw(text, rates)});
    }

    /** 解析会话的 savedModelId（失败/缺配置 → null，不抛）。 */
    // nm-style: keep-public — stream-token-estimator.test.ts 直接 import 断言解析链，测试锁名
    async resolveSavedModelId(deps: StreamTokenEstimatorDeps, sessionId: string): Promise<string | null> {
        try {
            const session = await deps.sessions.queryById(sessionId);
            if (session.ok && session.value != null) {
                let savedModelId = session.value.agentConfig?.modelId;
                if (savedModelId == null || savedModelId.length === 0) {
                    const agentId = session.value.agentConfig?.agentId ?? '';
                    // 两层解析（同核心会话读口）：会话所属项目的项目层有定义则优先，没有再看全局层。
                    const fromProject = await deps.agentService.queryAgentFromProject(session.value.projectId, agentId);
                    const resolved = fromProject.ok && fromProject.value != null ? fromProject : await deps.agentService.queryAgentFromGlobal(agentId);
                    // 读失败（已知失败）回落 modelId 缺省路径，不解包上抛。
                    savedModelId = resolved.ok ? resolved.value?.model : undefined;
                }
                return savedModelId != null && savedModelId.length > 0 ? savedModelId : null;
            }
            return null;
        } catch {
            return null;
        }
    }

    /**
     * 预热会话的 rates 提示（装配方在会话切换时调用；幂等、在途去重）。
     * 结果落会话级缓存，供该会话的 run 创建估算器时同步取用；会话没有模型时
     * 缓存 null（估算走 gpt 起点权重，且不再反复打仓储），读口失败（该模型
     * 还没有会话读数）不落缓存，下一轮 run 再解析。
     */
    primeModelHint(deps: StreamTokenEstimatorDeps, sessionId: string): void {
        if (this.ratesBySession.has(sessionId) || this.ratesInFlight.has(sessionId)) {
            return;
        }
        this.ratesInFlight.add(sessionId);
        void this.resolveSavedModelId(deps, sessionId)
            .then(async savedModelId => {
                const read = savedModelId != null ? await deps.rates.rates(savedModelId) : null;
                if (read != null && !read.ok) {
                    // 读口失败（该模型还没有会话读数）：不落提示缓存，下一轮 run 再解析——
                    // 落成 null 会把「读数回填后下一轮拿到真权重」堵死到 TTL 过期。
                    return;
                }
                const rates = read != null ? read.value : null;
                if (this.ratesBySession.size >= RATES_HINT_CACHE_MAX) {
                    // 简单 FIFO 淘汰：提示只是「首轮少猜一次权重」，丢旧无害。
                    const oldest = this.ratesBySession.keys().next().value;
                    if (oldest != null) {
                        this.ratesBySession.delete(oldest);
                    }
                }
                this.ratesBySession.set(sessionId, {rates, atMs: Date.now()});
            })
            .catch(() => undefined)
            .finally(() => {
                this.ratesInFlight.delete(sessionId);
            });
    }

    /**
     * 为某会话建实时 token 估算器（`SessionStreamUnit` 的
     * `tokenEstimatorFactory` 落点）：用会话级提示缓存里的 rates 建计数器；
     * 缓存未就绪/已过期/该会话无模型时用 gpt 起点权重建（并踢一次解析，
     * 下一轮 run 用得上）。
     */
    // nm-style: keep-public — stream-token-estimator.test.ts 直接 import 断言 hint 缓存/TTL 语义，测试锁名
    createForSession(deps: StreamTokenEstimatorDeps, sessionId: string): IncrementalTokenCounterContract {
        const entry = this.ratesBySession.get(sessionId);
        // **过期即淘汰**：判定过期时直接 `delete`，让 prime 的 `has` 早退守卫放行、
        // 重新解析一次；条目留在 map 里会让 prime 被 `has()` 挡死、该会话此后永久
        // 用起点权重（直到被 32 上限 FIFO 偶然淘汰）——TTL 就成了摆设。
        if (entry !== undefined && Date.now() - entry.atMs > RATES_HINT_TTL_MS) {
            this.ratesBySession.delete(sessionId);
        }
        const cached = this.ratesBySession.get(sessionId);
        if (cached === undefined) {
            // 首轮没赶上预热：本轮用起点权重估，同时踢一次解析（下一轮用得上）。
            this.primeModelHint(deps, sessionId);
            return this.create(TOKEN_ESTIMATE_START_RATES);
        }
        return this.create(cached.rates ?? TOKEN_ESTIMATE_START_RATES);
    }

    /**
     * 回填会话估算带出的权重（chat-prompt-tokens 的会话占用读数成功路径调用）：
     * 按 savedModelId 落进权重落点，供生产装配的权重读口取用。FIFO 淘汰同提示
     * 缓存预算。
     */
    // nm-style: keep-public — chat-prompt-tokens.service 的读数回填口（生产装配唯一写入点）
    noteSessionRates(savedModelId: string, rates: TokenEstimateRates): void {
        if (this.ratesByModel.size >= RATES_HINT_CACHE_MAX && !this.ratesByModel.has(savedModelId)) {
            const oldest = this.ratesByModel.keys().next().value;
            if (oldest != null) {
                this.ratesByModel.delete(oldest);
            }
        }
        this.ratesByModel.set(savedModelId, rates);
    }

    /**
     * 生产装配的权重读口（deps 的 `rates` 成员实现）：从会话估算落点按
     * savedModelId 取。没读到（该模型还没有会话读数）返回已知失败
     * （ResultWire 结构），prime 对失败不落提示缓存，本轮用起点权重。
     */
    // nm-style: keep-public — chat-prompt-tokens.service 与 TokenEstimatorFactory 两处生产装配共用的 deps.rates 成员
    async ratesFromSessionStats(savedModelId: string): Promise<ResultWire<TokenEstimateRates>> {
        const rates = this.ratesByModel.get(savedModelId);
        if (rates === undefined) {
            return {ok: false, error: new Error(`token estimator rates not read yet: ${savedModelId}`)};
        }
        return {ok: true, value: rates};
    }
}

export const StreamTokenEstimator = new StreamTokenEstimatorStore();
