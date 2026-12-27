/**
 * mobile 实时 token 估算器（九桶权重尾窗增量）用例（T-MS3）。
 *
 * encode 已从 js-tiktoken 换成 core 公共估算件 `TokenFeatureBuckets.estimateRaw`
 * （按会话统计下发的九桶权重估）；计数器的固化/尾窗语义归 core
 * `incremental-token-counter` 测试，本套件锁端上三件事：
 * - `create(rates)` 建出的计数器按权重计数（确定性断言，不再对拍编码表真值）；
 * - savedModelId 解析链（三层会话/项目/全局解析已下沉核心 ModelManager.queryBySession，
 *   端上只锁映射语义：命中 → id，读失败/抛错 → null）；
 * - 会话级 rates 提示缓存的命中 / 未就绪用 gpt 起点权重 / TTL 过期淘汰。
 *
 * @module test/stream-token-estimator
 */
import {describe, expect, it, jest, afterEach} from '@jest/globals';
import {type StreamTokenEstimatorDeps, StreamTokenEstimator} from '@/lib/logic/chat/stream-token-estimator';
import {TOKEN_ESTIMATE_START_RATES, TokenFeatureBuckets, type TokenEstimateRates} from '@novel-master/core/common';

/** 让「按权重计数」可判别的特征权重：han 桶 2、其余 0。 */
const HAN_ONLY_RATES: TokenEstimateRates = {han: 2, latin: 0, digit: 0, hangul: 0, cyrillic: 0, emoji: 0, other: 0, message: 0, image: 0};
/** 另一组权重（TTL 用例区分新旧提示）。 */
const LATIN_ONLY_RATES: TokenEstimateRates = {han: 0, latin: 1, digit: 0, hangul: 0, cyrillic: 0, emoji: 0, other: 0, message: 0, image: 0};

describe('实时 token 估算器（九桶权重尾窗增量）', () => {
    it('create(rates)：计数按权重×桶计数（han=2 时四个汉字 = 8）', () => {
        const counter = StreamTokenEstimator.create(HAN_ONLY_RATES);
        counter.push('你好世界');
        // estimateRaw('你好世界', rates) = 4 桶计数 × 2 权重；短文本全在尾窗，读值即全量估算。
        expect(counter.tokens).toBe(8);
    });

    it('create(rates)：权重为 0 的桶不计入，空白不计数（latin=1、han=0 时汉字不计数）', () => {
        const counter = StreamTokenEstimator.create(LATIN_ONLY_RATES);
        counter.push('你好 world');
        // latin 桶只收 5 个字母（空格按算法口径不计数）。
        expect(counter.tokens).toBe(5);
    });

    it('每条估算器状态独立：reset 归零、互不串值', () => {
        const a = StreamTokenEstimator.create(HAN_ONLY_RATES);
        const b = StreamTokenEstimator.create(HAN_ONLY_RATES);
        a.push('你好');
        expect(a.tokens).toBeGreaterThan(0);
        expect(b.tokens).toBe(0);
        a.reset();
        expect(a.tokens).toBe(0);
        expect(b.tokens).toBe(0);
    });

    it('savedModelId 解析链：queryBySession 命中 → id；读失败 / 抛错 → null 不抛', async () => {
        // 三层解析（会话 → 项目 → 全局）已下沉核心 ModelManager.queryBySession；
        // 端上单测锁映射语义：命中带 id，失败与异常都折返 null（估算退 gpt 起点权重）。
        const directDeps: StreamTokenEstimatorDeps = {
            models: {queryBySession: async () => ({ok: true as const, value: {id: 'saved-direct'}})},
            rates: {rates: async () => ({ok: true as const, value: HAN_ONLY_RATES})},
        };
        expect(await StreamTokenEstimator.resolveSavedModelId(directDeps, 's1')).toBe('saved-direct');

        const failedDeps: StreamTokenEstimatorDeps = {
            models: {queryBySession: async () => ({ok: false as const, error: {message: 'no model'} as never})},
            rates: {rates: async () => ({ok: true as const, value: HAN_ONLY_RATES})},
        };
        expect(await StreamTokenEstimator.resolveSavedModelId(failedDeps, 's2')).toBeNull();

        const brokenDeps: StreamTokenEstimatorDeps = {
            models: {
                queryBySession: async () => {
                    throw new Error('session missing');
                },
            },
            rates: {rates: async () => ({ok: true as const, value: HAN_ONLY_RATES})},
        };
        expect(await StreamTokenEstimator.resolveSavedModelId(brokenDeps, 's3')).toBeNull();
    });

    it('会话估算器：prime 落地后按会话权重建计数器（han=2 可判别）', async () => {
        const deps: StreamTokenEstimatorDeps = {
            models: {queryBySession: async () => ({ok: true as const, value: {id: 'saved-1'}})},
            rates: {rates: async () => ({ok: true as const, value: HAN_ONLY_RATES})},
        };
        StreamTokenEstimator.primeModelHint(deps, 'session-rates');
        // 让两层异步解析（savedModelId → rates）落地。
        await new Promise(resolve => setTimeout(resolve, 0));

        const counter = StreamTokenEstimator.createForSession(deps, 'session-rates');
        counter.push('你好');
        expect(counter.tokens).toBe(4);
    });

    it('未预热（或该会话无模型）：createForSession 用 gpt 起点权重建，不抛错', async () => {
        const deps: StreamTokenEstimatorDeps = {
            models: {
                // 模型读口先抛 → resolveSavedModelId catch 兜底 null（rates 口本用例不消费）。
                queryBySession: async () => {
                    throw new Error('session missing');
                },
            },
            rates: {rates: async () => ({ok: true as const, value: HAN_ONLY_RATES})},
        };
        const first = StreamTokenEstimator.createForSession(deps, 'session-broken');
        first.push('你好');
        expect(first.tokens).toBe(TokenFeatureBuckets.estimateRaw('你好', TOKEN_ESTIMATE_START_RATES));
        expect(first.tokens).toBe(1.8738);
        // 后台 prime 已被踢起（解析失败缓存 null），落地后仍按起点权重——不反复打仓储。
        await new Promise(resolve => setTimeout(resolve, 0));
        const second = StreamTokenEstimator.createForSession(deps, 'session-broken');
        second.push('abc');
        expect(second.tokens).toBe(TokenFeatureBuckets.estimateRaw('abc', TOKEN_ESTIMATE_START_RATES));
        expect(second.tokens).toBe(0.6816);
    });

    it('rates 未到位：多次 push 的增量累计等于 estimateRaw(全文, TOKEN_ESTIMATE_START_RATES)', async () => {
        const deps: StreamTokenEstimatorDeps = {
            models: {queryBySession: async () => ({ok: true as const, value: {id: 'saved-unready'}})},
            rates: {rates: async () => ({ok: true as const, value: HAN_ONLY_RATES})},
        };
        const counter = StreamTokenEstimator.createForSession(deps, 'session-unready');
        let full = '';
        for (const chunk of ['你', '好', '世', '界']) {
            counter.push(chunk);
            full += chunk;
            expect(counter.tokens).toBe(TokenFeatureBuckets.estimateRaw(full, TOKEN_ESTIMATE_START_RATES));
        }
        expect(counter.tokens).toBe(3.7476);
        await new Promise(resolve => setTimeout(resolve, 0));
    });
});

/**
 * 会话级 rates 提示缓存的时效（cr-fix-spec metrics/C-2 口径沿用）。
 *
 * `ratesBySession` 是实例私有 Map、没有 `__test__` 导出，因此走**可观测代理**：
 * 观察「createForSession 建出的计数器按哪组权重计数」与「deps.models.queryBySession
 * 的调用计数」。
 */
describe('会话级 rates 提示缓存的 TTL', () => {
    afterEach(() => {
        jest.restoreAllMocks();
    });

    /** 造一个仓储口径的声明式依赖对象；`setRates` 用于模拟「权重随观测更新 / 换模型」。 */
    function createRuntime(initialRates: TokenEstimateRates): {
        readonly deps: StreamTokenEstimatorDeps;
        readonly queryBySession: jest.Mock<() => Promise<{ok: true; value: {id: string}}>>;
        readonly setRates: (rates: TokenEstimateRates) => void;
    } {
        let rates = initialRates;
        // 模型读口（解析链唯一读口，三层解析在核心）；prime 重跑时计数 +1，
        // 用作「过期条目已淘汰」的可观测代理。
        const queryBySession = jest.fn(async () => ({
            ok: true as const,
            value: {id: 'saved-1'},
        }));
        const deps: StreamTokenEstimatorDeps = {
            models: {queryBySession},
            rates: {rates: async () => ({ok: true as const, value: rates})},
        };
        return {
            deps,
            queryBySession,
            setRates: next => {
                rates = next;
            },
        };
    }

    it('过期条目不被采信：读口按 gpt 起点权重估，重新 prime 后取到新权重', async () => {
        const runtime = createRuntime(HAN_ONLY_RATES);
        StreamTokenEstimator.primeModelHint(runtime.deps, 'session-ttl');
        await new Promise(resolve => setTimeout(resolve, 0));

        // TTL 内：提示被采信，按 han=2 计数。
        const before = StreamTokenEstimator.createForSession(runtime.deps, 'session-ttl');
        before.push('你好');
        expect(before.tokens).toBe(4);

        // 权重换成 latin=1 + 时钟越过 10 分钟 TTL：只有「过期条目不被采信」才
        // 看得到这个变化（否则会继续按旧 han=2 权重估算）。
        runtime.setRates(LATIN_ONLY_RATES);
        const realNowMs = Date.now();
        const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(realNowMs + 11 * 60_000);
        try {
            // 读口判定过期 → 不采信旧提示 → 本轮用 gpt 起点权重，并顺手踢一次 prime。
            const expired = StreamTokenEstimator.createForSession(runtime.deps, 'session-ttl');
            expired.push('hello');
            expect(expired.tokens).toBe(TokenFeatureBuckets.estimateRaw('hello', TOKEN_ESTIMATE_START_RATES));
            expect(expired.tokens).toBe(1.1360000000000001);

            // 重新 prime 落地后（条目已被淘汰，prime 的 has 守卫放行）取到新权重
            // ——与过期前那条计数器读值不同 ⟺ 换权重真的被看见了。
            await new Promise(resolve => setTimeout(resolve, 0));
            const fresh = StreamTokenEstimator.createForSession(runtime.deps, 'session-ttl');
            fresh.push('hello');
            expect(fresh.tokens).toBe(5);
        } finally {
            nowSpy.mockRestore();
        }
    });

    it('过期条目已从 Map 淘汰：读口之后 queryBySession 计数 +1（代理断言）', async () => {
        const runtime = createRuntime(HAN_ONLY_RATES);
        StreamTokenEstimator.primeModelHint(runtime.deps, 'session-ttl-delete');
        await new Promise(resolve => setTimeout(resolve, 0));
        // 预热已解析过一轮，计数为 1；此后不再有仓储调用。
        expect(runtime.queryBySession).toHaveBeenCalledTimes(1);

        const realNowMs = Date.now();
        const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(realNowMs + 11 * 60_000);
        try {
            // 读口命中但过期 → 判定为未命中并踢一次 prime。
            StreamTokenEstimator.createForSession(runtime.deps, 'session-ttl-delete');
            await new Promise(resolve => setTimeout(resolve, 0));

            // `queryBySession` 只在 `resolveSavedModelId` 里被调（解析链唯一读口），
            // 而 prime 的早退守卫是 `has()`。计数 +1 ⟺ 过期条目已从 Map 里 delete
            // ⟺ has() 放行了。删掉 `createForSession` 里的 delete，这条必红。
            expect(runtime.queryBySession).toHaveBeenCalledTimes(2);
        } finally {
            nowSpy.mockRestore();
        }
    });
});
