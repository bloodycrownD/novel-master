import {TokenFormat, type TokenEstimateRates} from '@novel-master/core/common';
import type {SessionTokenStats} from '@novel-master/core/model/tokenizer';
import type {ChatPromptTokenLabel} from '@/lib/service/chat/port/chat-prompt-tokens.port';
import {Container} from '@/lib/container';

// 计算单源在核心 PromptUsageService.estimateSession（基线查消息表 + 权重增量，
// 服务商/启发式两档）：读数矩阵归 core test/usage/session-usage*.test.ts 与
// desktop chat-prompt-tokens 测试承接；本套件 stub 该读口，检查端上壳——
// 标签两档加工（core TokenFormat 真实现对拍）、读口入参透传与 run 在途委托。
const mockEstimateSession = jest.fn();
// run 在途判据桩：hook 的冻结/弃权经 isAgentRunInFlight 读核心 run 服务。
const mockIsRunActive = jest.fn();

/** 核心读口 Result 形状快捷包装：stats 沿 ok.value 到达。 */
const okStats = (stats: SessionTokenStats): {ok: true; value: SessionTokenStats} => ({ok: true as const, value: stats});

/** 九桶权重（读数形状要带 rates；标签加工不消费它，数值随意但形状齐全）。 */
const RATES: TokenEstimateRates = {han: 1, latin: 0.3, digit: 1, hangul: 1, cyrillic: 0.3, emoji: 2, other: 0.2, message: 4, image: 1000};

/** 服务商档读数（会话里有带 usage 的基线消息）。 */
const providerStats = (tokenCount: number, contextWindow: number | undefined): SessionTokenStats => ({
    tokenCount,
    contextWindow,
    source: 'provider',
    savedModelId: 'openai/gpt-4o',
    rates: RATES,
});

/** 启发式档读数（无基线，按当前权重整体估）。 */
const heuristicStats = (tokenCount: number, contextWindow: number | undefined): SessionTokenStats => ({
    tokenCount,
    contextWindow,
    source: 'heuristic',
    savedModelId: 'zai/glm-4.6',
    rates: RATES,
});

/** 用例装配：假件逐名登记进登记表，服务实例经 chatPromptTokens 行取（类内取值属性调用时现取）。 */
function stubServices(): {label: ChatPromptTokenLabel} {
    // token 读口仓储行：estimateSession 即本套件的全部读数驱动缝。
    Container.register('promptUsageRepository', {estimateSession: mockEstimateSession} as never);
    // core run 服务仓储行：isRunActive 即 run 在途冻结/弃权的判据缝。
    Container.register('runRepository', {isRunActive: mockIsRunActive} as never);
    // primeModelHint 薄委托的三件注入（本套件无预热用例，空壳即可）。
    Container.register('sessions', {} as never);
    Container.register('agentService', {} as never);
    return {label: Container.get('chatPromptTokens')};
}

describe('chat-prompt-tokens.service（单相）', () => {
    beforeEach(() => {
        mockEstimateSession.mockReset();
        mockIsRunActive.mockReset().mockReturnValue(false);
    });

    it('T-LB1 对拍：service 输出与 core 单源（两档 badge）重算一致', () => {
        // 标签单源在 core TokenFormat.sourceBadge 两档：provider → 服务商 =，heuristic → 启发式 ≈。
        expect(TokenFormat.sourceBadge('provider')).toEqual({mark: '服务商', connector: '='});
        expect(TokenFormat.sourceBadge('heuristic')).toEqual({mark: '启发式', connector: '≈'});
        expect(TokenFormat.contextUsageLabel(24_000, 128_000, TokenFormat.sourceBadge('provider'))).toBe('服务商 = 24k / 128k (19%)');
    });

    it('服务商档：基线 + 增量的读数 → 服务商 = 24k / 128k (19%)', async () => {
        mockEstimateSession.mockResolvedValue(okStats(providerStats(24_000, 128_000)));

        const r = await stubServices().label.loadResilient({sessionId: 's1', projectId: 'p1'});

        if (!r.ok) throw r.error;
        expect(r.value).toBe('服务商 = 24k / 128k (19%)');
        // 会话身份透传读口（单相一次读，无 preferEstimate/兜底链）。
        expect(mockEstimateSession).toHaveBeenCalledWith({projectId: 'p1', sessionId: 's1'});
    });

    it('启发式档：无基线整体估 → 启发式 ≈ 30k / 128k (23%)', async () => {
        mockEstimateSession.mockResolvedValue(okStats(heuristicStats(30_000, 128_000)));

        const r = await stubServices().label.loadResilient({sessionId: 's1', projectId: 'p1'});

        if (!r.ok) throw r.error;
        expect(r.value).toBe('启发式 ≈ 30k / 128k (23%)');
    });

    it('无窗口（无模型/未设置）：不出占比段，只出 token 数', async () => {
        mockEstimateSession.mockResolvedValue(okStats(heuristicStats(16_400, undefined)));

        const r = await stubServices().label.loadResilient({sessionId: 's1', projectId: 'p1'});

        if (!r.ok) throw r.error;
        expect(r.value).toBe('启发式 ≈ 16.4k tokens');
    });

    it('读口已知失败沿 Result 上行：壳不吞错、无兜底重算', async () => {
        // fallback 链已随分词器退役：失败就是失败，hook 侧清标签。
        mockEstimateSession.mockResolvedValue({ok: false as const, error: {message: 'prompt build failed'} as never});

        const r = await stubServices().label.loadResilient({sessionId: 's1', projectId: 'p1'});

        expect(r.ok).toBe(false);
        expect(mockEstimateSession).toHaveBeenCalledTimes(1);
    });

    it('读口弃权（null 哨兵）收成空串：hook 保留旧标签，不重算', async () => {
        // build 分段弃权（刷新起跑后 run 才注册）沿 Result.ok(null) 到达——
        // 壳收成空串哨兵（hook 对空串不写 meta），不走重算。
        mockEstimateSession.mockResolvedValue(okStats(null));

        const r = await stubServices().label.loadResilient({sessionId: 's1', projectId: 'p1'});

        if (!r.ok) throw r.error;
        expect(r.value).toBe('');
        expect(mockEstimateSession).toHaveBeenCalledTimes(1);
    });

    it('shouldBail 判据透传读口：壳不吞判据，未传时入参不带该键', async () => {
        mockEstimateSession.mockResolvedValue(okStats(heuristicStats(30_000, 128_000)));

        // ① 传了 shouldBail → 原样透传（core 读口的弃权观察点由此生效）。
        const shouldBail = () => false;
        await stubServices().label.loadResilient({projectId: 'p', sessionId: 's-bail'}, {shouldBail});
        const passthrough = (mockEstimateSession.mock.calls[0]![0] as {shouldBail?: () => boolean}).shouldBail;
        expect(passthrough).toBe(shouldBail);

        // ② 未传 → 入参不带该键。
        mockEstimateSession.mockClear();
        await stubServices().label.loadResilient({projectId: 'p', sessionId: 's-bail-absent'});
        expect(mockEstimateSession.mock.calls[0]![0]).toEqual({projectId: 'p', sessionId: 's-bail-absent'});
    });

    it('isAgentRunInFlight 薄委托：转发核心 run 服务 isRunActive', () => {
        mockIsRunActive.mockReturnValue(true);
        expect(stubServices().label.isAgentRunInFlight('s-run')).toBe(true);
        expect(mockIsRunActive).toHaveBeenCalledWith('s-run');
    });
});
