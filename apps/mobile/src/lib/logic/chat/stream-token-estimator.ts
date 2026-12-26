/**
 * mobile 侧实时 token 估算器绑定（流式指标条）。
 *
 * 把 `SessionStreamUnit` 的逐 delta 实时估算接到 core 公共估算件上：按九桶
 * 特征权重估（`TokenFeatureBuckets.estimateRaw`），不再有真分词器与编码表。
 * - 权重来自会话统计（核心行 `tokenEstimatorStateManager` 按模型在线学；没有
 *   观测数据时核心侧兜底 gpt 起点权重）；
 * - 读取会话/智能体/权重是异步的，单元创建是同步的：解析结果落**会话级 rates
 *   提示缓存**（带 10 分钟 TTL，换模型后不沿用旧权重），装配方在会话切换时
 *   预热（`primeModelHint`）；没赶上（或该会话没有模型）时 `createForSession`
 *   返回 null，调用方（SessionStreamUnit）回退启发式，usage 真值到达后仍会
 *   重锚基线；
 * - 权重在估算器创建时**一次定死**，run 中途不切换（换权重会让累计值跳变、
 *   污染速率窗口）；要换只能等下一个 run。
 *
 * 读值语义不变（SessionStreamUnit 承担）：`max(0, 基线 + 增量估算)`，usage
 * 到达时重锚基线。
 *
 * @module lib/logic/chat/stream-token-estimator
 */

import {IncrementalTokenCounter, TokenFeatureBuckets, type TokenEstimateRates} from '@novel-master/core/common';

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
        /** 会话当前模型的九桶权重（核心内部兜底起点权重，不失败）。 */
        rates(savedModelId: string): Promise<TokenEstimateRates>;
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
const ratesBySession = new Map<string, {readonly rates: TokenEstimateRates | null; readonly atMs: number}>();
/** 在途解析（同会话去重，避免每次 startRun 都打一轮仓储）。 */
const ratesInFlight = new Set<string>();

export const StreamTokenEstimator = {
    /**
   * 建一条实时 token 估算器（尾窗增量计数）：encode 换成按九桶权重的无状态估算，
   * 计数器的固化/尾窗/失败语义不变。
   */
    // nm-style: keep-public — stream-token-estimator.test.ts 直接 import 多用例断言（计数口径），测试锁名
    create: (rates: TokenEstimateRates): IncrementalTokenCounter => IncrementalTokenCounter.create({encode: (text: string) => TokenFeatureBuckets.estimateRaw(text, rates)}),

    /** 解析会话的 savedModelId（失败/缺配置 → null，不抛）。 */
    // nm-style: keep-public — stream-token-estimator.test.ts 直接 import 断言解析链，测试锁名
    resolveSavedModelId: async (deps: StreamTokenEstimatorDeps, sessionId: string): Promise<string | null> => {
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
    },

    /**
   * 预热会话的 rates 提示（装配方在会话切换时调用；幂等、在途去重）。
   * 结果落会话级缓存，供该会话的 run 创建估算器时同步取用；会话没有模型时
   * 缓存 null（单元走启发式，且不再反复打仓储）。
   */
    primeModelHint: (deps: StreamTokenEstimatorDeps, sessionId: string): void => {
        if (ratesBySession.has(sessionId) || ratesInFlight.has(sessionId)) {
            return;
        }
        ratesInFlight.add(sessionId);
        void StreamTokenEstimator.resolveSavedModelId(deps, sessionId)
            .then(async savedModelId => {
                const rates = savedModelId != null ? await deps.rates.rates(savedModelId) : null;
                if (ratesBySession.size >= RATES_HINT_CACHE_MAX) {
                    // 简单 FIFO 淘汰：提示只是「首轮少猜一次权重」，丢旧无害。
                    const oldest = ratesBySession.keys().next().value;
                    if (oldest != null) {
                        ratesBySession.delete(oldest);
                    }
                }
                ratesBySession.set(sessionId, {rates, atMs: Date.now()});
            })
            .catch(() => undefined)
            .finally(() => {
                ratesInFlight.delete(sessionId);
            });
    },

    /**
   * 为某会话建实时 token 估算器（`SessionStreamUnit` 的
   * `tokenEstimatorFactory` 落点）：用会话级提示缓存里的 rates 建计数器；
   * 缓存未就绪/已过期/该会话无模型时返回 null（调用方回退启发式），
   * 同时踢一次解析（下一轮 run 用得上）。
   */
    // nm-style: keep-public — stream-token-estimator.test.ts 直接 import 断言 hint 缓存/TTL 语义，测试锁名
    createForSession: (deps: StreamTokenEstimatorDeps, sessionId: string): IncrementalTokenCounter | null => {
        const entry = ratesBySession.get(sessionId);
        // **过期即淘汰**：判定过期时直接 `delete`，让 prime 的 `has` 早退守卫放行、
        // 重新解析一次；条目留在 map 里会让 prime 被 `has()` 挡死、该会话此后永久
        // 退回启发式（直到被 32 上限 FIFO 偶然淘汰）——TTL 就成了摆设。
        if (entry !== undefined && Date.now() - entry.atMs > RATES_HINT_TTL_MS) {
            ratesBySession.delete(sessionId);
        }
        const rates = ratesBySession.get(sessionId)?.rates;
        if (rates === undefined) {
            // 首轮没赶上预热：本轮按单元启发式兜底，同时踢一次解析（下一轮用得上）。
            StreamTokenEstimator.primeModelHint(deps, sessionId);
            return null;
        }
        return rates != null ? StreamTokenEstimator.create(rates) : null;
    },
} as const;
