import {TokenFormat} from '@novel-master/core/common';
import {ChatPromptTokensService, PreciseUpgrade, PRECISE_UPGRADE_START_DELAY_MS} from '@/lib/service/chat/impl/chat-prompt-tokens.service';
import type {ChatPromptTokenLabel, ChatPromptTokensDeps, TokenLabelOptions} from '@/lib/service/chat/port/chat-prompt-tokens.port';
import type {SessionTokenStats} from '@novel-master/core/model/tokenizer';
// 取消哨兵类型已归属 core（tokenizer-convergence）：服务与测试用同一份类，
// instanceof 判定才成立（本套件不再 mock 该类型所在的模块，真身直取）。
import {TokenCountCancelledError} from '@novel-master/core/driver/nmtp';

// R15 计算段（build → 模型解析 → override → resolve → contextWindow → 消息级兜底）
// 已下沉核心 PromptUsageService（estimateSession / estimateSessionFallback）：
// 读数矩阵（api 基线+增量、preferEstimate、heuristic 家族、cl100k 对拍、无模型
// 早退、approximation 地板）归 core test/service/tokenizer/prompt-usage.service.test.ts
// 与 desktop chat-prompt-tokens.test.ts（T-T9c）承接；本套件 stub 该读口，
// 检查端上调度壳——弃权哨兵映射、标签加工、升级轮节奏（延迟/新鲜度闸/补跑槽）
// 与取消收口。
const mockEstimateSession = jest.fn();
const mockEstimateSessionFallback = jest.fn();
// 取消指令下发桩（tokenizer-convergence → R15）：服务经核心读口能力槽
// `promptUsageRepo.cancelSessionCounts` 下发，不再直引驱动桥子路径。
const mockCancelSessionNativeCounts = jest.fn();
// run 在途判据桩（R14 isRunActive）：run 在途抑制经 deps.runRepo 读核心 run 服务。
const mockIsRunActive = jest.fn();

/** core 读口 Result 形状快捷包装：stats/null 沿 ok.value 到达（null = 弃权，裁决 A）。 */
const okStats = (stats: SessionTokenStats | null): {ok: true; value: SessionTokenStats | null} => ({ok: true as const, value: stats});

/** 首帧估算档读数（两阶段用例公共形状；contextWindow/savedModelId 由 core 读口带出）。 */
const estimateStats = (savedModelId: string): SessionTokenStats => ({
    tokenCount: 30_000,
    estimated: true,
    counterKind: 'heuristic',
    source: 'local',
    contextWindow: 128_000,
    savedModelId,
});

/** 精确档读数（glm 家族）。 */
const preciseGlmStats = (): SessionTokenStats => ({
    tokenCount: 99_300,
    estimated: false,
    counterKind: 'glm',
    source: 'local',
    contextWindow: 128_000,
    savedModelId: 'zai/glm-4.6',
});

/** 错误通道迁移四期：label 读口已知失败沿 Result 上行；测试断言面保持裸值，err 直接炸出。 */
async function loadLabelOrThrow(label: ChatPromptTokenLabel, ...args: Parameters<ChatPromptTokenLabel['load']>) {
    const r = await label.load(...args);
    if (!r.ok) throw r.error;
    return r.value;
}

// 服务公开签名收成单 options 对象（nm style 收口后的形态）；套件里「升级回调 +
// 追加弃权判据」沿用分参写法，这里做一次形态映射，被测行为一字不动。
async function loadResilientOrThrow(
    label: ChatPromptTokenLabel,
    scope: Parameters<ChatPromptTokenLabel['loadResilient']>[0],
    onPreciseUpgrade?: (label: string) => void,
    options?: Omit<TokenLabelOptions, 'onPreciseUpgrade'>,
) {
    const r = await label.loadResilient(scope, {
        ...options,
        onPreciseUpgrade,
    });
    if (!r.ok) throw r.error;
    return r.value;
}

function stubDeps(overrides?: {
    /** runRepo.isRunActive 的返回值（run 在途抑制测试用）。 */
    runInFlight?: boolean;
}): ChatPromptTokensDeps {
    mockIsRunActive.mockReset().mockReturnValue(overrides?.runInFlight ?? false);
    return {
        // token 读口仓储行（R15 合并单源）：estimateSession / estimateSessionFallback /
        // cancelSessionCounts 三成员即本套件的全部读数驱动缝。
        promptUsageRepo: {
            estimateSession: mockEstimateSession,
            estimateSessionFallback: mockEstimateSessionFallback,
            cancelSessionCounts: mockCancelSessionNativeCounts,
        },
        // core run 服务仓储行（R14）：isRunActive 即 run 在途抑制的判据缝。
        runRepo: {isRunActive: mockIsRunActive},
        // primeModelHint 薄委托的三件注入（本套件无预热用例，空壳即可）。
        sessions: {} as ChatPromptTokensDeps['sessions'],
        providerModels: {} as ChatPromptTokensDeps['providerModels'],
        agentRegistry: {} as ChatPromptTokensDeps['agentRegistry'],
    };
}

/** 用例装配：一对服务实例 + deps（断言要摸桩时经 deps 取，同一份假件）。 */
function stubServices(overrides?: Parameters<typeof stubDeps>[0]): {label: ChatPromptTokenLabel; upgrade: PreciseUpgrade; deps: ChatPromptTokensDeps} {
    const deps = stubDeps(overrides);
    return {label: new ChatPromptTokensService(deps), upgrade: new PreciseUpgrade(deps), deps};
}

// 延迟槽与轮次号是模块级单例（spec §4.3）：生命周期钩子经套件级实例读写同一份槽。
const suiteUpgrade = new PreciseUpgrade(stubDeps());

describe('chat-prompt-tokens.service', () => {
    beforeEach(() => {
        mockEstimateSession.mockReset();
        mockEstimateSessionFallback.mockReset();
        mockCancelSessionNativeCounts.mockReset();
        mockIsRunActive.mockReset().mockReturnValue(false);
        // 存量两阶段用例在微任务节奏下断言升级轮：置 0 = 立即启动（旧行为）。
        // 「延迟启动/视图弃权」的专项用例在自己体内还原默认值再调回。
        suiteUpgrade.setDelayForTests(0);
    });

    afterEach(() => {
        // 兜底还原：新用例若因超时被 jest 强杀，try/finally 不保证执行，
        // 假计时器残留会让后续所有用例的 setImmediate 等待挂死（连环超时）。
        jest.useRealTimers();
        suiteUpgrade.setDelayForTests(PRECISE_UPGRADE_START_DELAY_MS);
    });

    it('T-TL4 对拍：service 输出与 core 单源（badge + label）重算一致（家族精确档）', () => {
        const result = {
            tokenCount: 24_000,
            estimated: false,
            counterKind: 'gemma',
            source: 'local' as const,
        };
        const contextWindow = 128_000;
        const badge = TokenFormat.sourceBadge(
            result.source,
            result.counterKind,
            result.estimated,
        );
        // 与 desktop T-T9b 同口径：local + 家族名 + est=false → 家族展示名 =。
        expect(badge).toEqual({mark: 'gemma', connector: '='});
        expect(
            TokenFormat.contextUsageLabel(result.tokenCount, contextWindow, badge),
        ).toBe('gemma = 24k / 128k (19%)');
    });

    it('ChatPromptTokenLabel.load 家族精确档：gemma = 24k / 128k (19%)', async () => {
        mockEstimateSession.mockResolvedValue(okStats({
            tokenCount: 24_000,
            estimated: false,
            counterKind: 'gemma',
            source: 'local',
            contextWindow: 128_000,
            savedModelId: 'openai/gpt-4o',
        }));

        const {label: svc} = stubServices();
        const label = await loadLabelOrThrow(svc, {
            sessionId: 's1',
            projectId: 'p1',
        });

        expect(label).toBe('gemma = 24k / 128k (19%)');
        // load 走完整口径（preferEstimate=false）；会话身份透传读口（R15 读口收
        // 单参对象，tokenizerOverride/序列化产物等计算段参数已全部下沉核心）。
        expect(mockEstimateSession).toHaveBeenCalledWith({
            projectId: 'p1',
            sessionId: 's1',
            preferEstimate: false,
        });
    });

    it('T-T9: source===api ⇒ label 记号「远程 =」且无估算符', async () => {
        mockEstimateSession.mockResolvedValue(okStats({
            tokenCount: 24_000,
            estimated: false,
            counterKind: 'api',
            source: 'api',
            contextWindow: 128_000,
            savedModelId: 'openai/gpt-4o',
        }));

        const label = await loadLabelOrThrow(stubServices().label, {
            sessionId: 's1',
            projectId: 'p1',
        });

        expect(label).toBe('远程 = 24k / 128k (19%)');
    });

    it('T-S6: service 以最小入参调读口——rawMessages/序列化产物不再经壳透传（R15 读口收单参对象）', async () => {
        mockEstimateSession.mockResolvedValue(okStats({
            tokenCount: 24_000,
            estimated: false,
            counterKind: 'api',
            source: 'api',
            contextWindow: 128_000,
            savedModelId: 'openai/gpt-4o',
        }));

        await loadLabelOrThrow(stubServices().label, {
            sessionId: 's1',
            projectId: 'p1',
        });

        expect(mockEstimateSession).toHaveBeenCalledTimes(1);
        const callArgs = mockEstimateSession.mock.calls[0];
        // [0]=读口入参对象：会话身份 + 完整口径标记恰三个键。rawMessages/序列化串
        // 随计算段下沉（R15）退出壳的签名——壳不再收消息与 build 产物。
        expect(callArgs).toHaveLength(1);
        expect(callArgs[0]).toEqual({projectId: 'p1', sessionId: 's1', preferEstimate: false});
    });

    it('无模型兜底档标签加工：无窗口 + heuristic ⇒ gpt ≈ N tokens（无 ~ 前缀、无 (est.) 后缀）', async () => {
        // 读数矩阵（无模型早退走 heuristic 家族真分词器、折算地板分档）归 core
        // PromptTokenUsage（desktop T-T9c 对拍）；壳侧锁「fallback 读数 → 标签」
        // 的加工形态：无 contextWindow 时不出占比段、估算符为 ≈。
        mockEstimateSession.mockRejectedValue(new Error('prompt build failed'));
        mockEstimateSessionFallback.mockResolvedValue(okStats({
            tokenCount: 16_400,
            estimated: true,
            counterKind: 'heuristic',
            source: 'local',
            contextWindow: undefined,
            savedModelId: undefined,
        }));

        const {label: svc} = stubServices();
        const label = await loadResilientOrThrow(svc, {
            sessionId: 's1',
            projectId: 'p1',
        });

        expect(label).toBe('gpt ≈ 16.4k tokens');
        expect(label).not.toMatch(/^~/);
        expect(label).not.toContain('预估');
    });

    it('T7: ChatPromptTokenLabel.loadResilient 读口已知失败时回落消息级兜底', async () => {
        // 构建失败等读口已知失败（R15 后沿 Result.err 到达）→ resilient 回落
        // estimateSessionFallback；fallback 读数经同一 format 加工出标签。
        mockEstimateSession.mockResolvedValue({ok: false as const, error: {message: 'prompt build failed'} as never});
        mockEstimateSessionFallback.mockResolvedValue(okStats({
            tokenCount: 12,
            estimated: true,
            counterKind: 'heuristic',
            source: 'local',
            contextWindow: undefined,
            savedModelId: undefined,
        }));

        const {label: svc} = stubServices();

        const label = await loadResilientOrThrow(svc, {
            sessionId: 's1',
            projectId: 'p1',
        });

        expect(mockEstimateSessionFallback).toHaveBeenCalledTimes(1);
        expect(mockEstimateSessionFallback).toHaveBeenCalledWith({projectId: 'p1', sessionId: 's1'});
        expect(label).toMatch(/^gpt ≈ \S+ tokens$/);
    });

    it('兜底读口弃权沿 null 到达 → 空串哨兵（保留旧标签，不再重算）', async () => {
        // 消息级兜底的弃权面（R15 裁决 A：null 是数据不是错误）：壳收成空串哨兵。
        mockEstimateSession.mockRejectedValue(new Error('prompt build failed'));
        mockEstimateSessionFallback.mockResolvedValue(okStats(null));

        const {label: svc} = stubServices();
        const label = await loadResilientOrThrow(svc, {
            sessionId: 's1',
            projectId: 'p1',
        });

        expect(label).toBe('');
    });

    it('T-S7（重写）：tiktoken 精确档与 heuristic 兜底档的记号分档（旧 formatCounterKindLabel 已退役）', () => {
        // 旧断言（api/heuristic → 「自动」）随 format-counter-kind-label 退役删除；
        // 新体系下同输入的记号断言（与 core T-TL1 单源映射一致）。
        expect(TokenFormat.sourceBadge('local', 'tiktoken', false)).toEqual({
            mark: 'gpt',
            connector: '=',
        });
        expect(TokenFormat.sourceBadge('local', 'heuristic', true)).toEqual({
            mark: 'gpt',
            connector: '≈',
        });
    });

    it('两阶段：首帧估算即回 + 后台精确升级回调（切模型后不再干等原生计数）', async () => {
        mockEstimateSession.mockImplementation(
            (input: {preferEstimate?: boolean}) => {
                if (input.preferEstimate === true) {
                    return Promise.resolve(okStats(estimateStats('zai/glm-4.6')));
                }
                return Promise.resolve(okStats(preciseGlmStats()));
            },
        );

        const {label: svc} = stubServices();
        const upgrades: string[] = [];
        const first = await loadResilientOrThrow(
            svc,
            {projectId: 'p', sessionId: 's-two-phase'},
            label => {
                upgrades.push(label);
            },
        );
        // 首帧：估算档（gpt ≈）立即返回，不等原生整串计数
        expect(first).toBe('gpt ≈ 30k / 128k (23%)');
        // 首帧确实带 preferEstimate（读口入参单对象的第一键面）
        expect(
            (
                mockEstimateSession.mock.calls[0]![0] as {
                    preferEstimate?: boolean;
                }
            ).preferEstimate,
        ).toBe(true);

        // 后台升级轮：完整口径（家族真分词器）→ 回调换上 glm = 精确标签
        await new Promise(resolve => setImmediate(resolve));
        await new Promise(resolve => setImmediate(resolve));
        expect(upgrades).toEqual(['glm = 99.3k / 128k (78%)']);
        expect(mockEstimateSession).toHaveBeenCalledTimes(2);
    });

    it('升级延迟启动（2026-10-01 侧滑被堵病灶）：首帧后不立刻跑精确计数，越窗才启动', async () => {
        suiteUpgrade.setDelayForTests(PRECISE_UPGRADE_START_DELAY_MS);
        jest.useFakeTimers();
        try {
            mockEstimateSession.mockImplementation(
                (input: {preferEstimate?: boolean}) => {
                    if (input.preferEstimate === true) {
                        return Promise.resolve(okStats(estimateStats('zai/glm-4.6')));
                    }
                    return Promise.resolve(okStats(preciseGlmStats()));
                },
            );
            const {label: svc} = stubServices();
            const upgrades: string[] = [];
            const first = await loadResilientOrThrow(
                svc,
                {projectId: 'p', sessionId: 's-delay'},
                label => {
                    upgrades.push(label);
                },
            );
            expect(first).toBe('gpt ≈ 30k / 128k (23%)');
            // 延迟窗口内：精确档读口一次都没跑（只有首帧估算那一次）——
            // 「进会话立刻交互」的黄金窗口不与秒级整串计数竞争。
            // （token-count-perf-r2 Part D 起窗口=800ms，边界值一律引用常量——
            // 2026-10-01 版本硬编码 2499/1 曾在调窗时静默变错值。）
            await jest.advanceTimersByTimeAsync(PRECISE_UPGRADE_START_DELAY_MS - 1);
            expect(mockEstimateSession).toHaveBeenCalledTimes(1);
            // 越窗启动：完整口径跑完回调升级（fake timers 下微任务由 advance 一并 flush）
            await jest.advanceTimersByTimeAsync(1);
            expect(upgrades).toEqual(['glm = 99.3k / 128k (78%)']);
            expect(mockEstimateSession).toHaveBeenCalledTimes(2);
        } finally {
            jest.useRealTimers();
            suiteUpgrade.setDelayForTests(0);
        }
    });

    it('延迟到期时视图已切走：shouldBailPrecise 命中，升级重活一行不跑', async () => {
        suiteUpgrade.setDelayForTests(PRECISE_UPGRADE_START_DELAY_MS);
        jest.useFakeTimers();
        try {
            mockEstimateSession.mockImplementation(
                (input: {preferEstimate?: boolean}) => {
                    if (input.preferEstimate === true) {
                        return Promise.resolve(okStats(estimateStats('zai/glm-4.6')));
                    }
                    return Promise.resolve(okStats(preciseGlmStats()));
                },
            );
            // 首帧跑的时候用户还在会话里；升级启动时（越窗后）早已退出——侧滑场景
            const {label: svc} = stubServices();
            const upgrades: string[] = [];
            let viewOnConversation = true;
            const first = await loadResilientOrThrow(
                svc,
                {projectId: 'p', sessionId: 's-bail'},
                label => {
                    upgrades.push(label);
                },
                {shouldBailPrecise: () => !viewOnConversation},
            );
            expect(first).toBe('gpt ≈ 30k / 128k (23%)');
            viewOnConversation = false;
            await jest.advanceTimersByTimeAsync(PRECISE_UPGRADE_START_DELAY_MS);
            // bail 命中：精确档读口没跑（仍只有首帧估算一次），无升级回调
            expect(mockEstimateSession).toHaveBeenCalledTimes(1);
            expect(upgrades).toEqual([]);
        } finally {
            jest.useRealTimers();
            suiteUpgrade.setDelayForTests(0);
        }
    });

    it('延迟窗口内会话身份已换（cr2-E-2）：shouldBailPrecise 在窗口中改判，越窗后升级不发生', async () => {
        // 与上一条「视图已切走」互为对照：这里**视图仍在 conversation**，唯一变的是
        // 会话身份（hook 侧 tokenLabelSessionRef 已指到别的会话）。hook 判据升级成
        // 双条件就是为了覆盖这条——只看视图的话旧会话的 2.2s 计数照跑。
        suiteUpgrade.setDelayForTests(PRECISE_UPGRADE_START_DELAY_MS);
        jest.useFakeTimers();
        try {
            mockEstimateSession.mockImplementation(
                (input: {preferEstimate?: boolean}) => {
                    if (input.preferEstimate === true) {
                        return Promise.resolve(okStats(estimateStats('zai/glm-4.6')));
                    }
                    return Promise.resolve(okStats(preciseGlmStats()));
                },
            );
            const {label: svc} = stubServices();
            const upgrades: string[] = [];
            const inConversation = true;
            let shownSessionId = 's-identity';
            const first = await loadResilientOrThrow(
                svc,
                {projectId: 'p', sessionId: 's-identity'},
                label => {
                    upgrades.push(label);
                },
                // hook 侧 `chatSubviewRef.current !== 'conversation' ||
                //            tokenLabelSessionRef.current !== sessionId` 的等价物
                {
                    shouldBailPrecise: () =>
                        !inConversation || shownSessionId !== 's-identity',
                },
            );
            expect(first).toBe('gpt ≈ 30k / 128k (23%)');
            // 首帧窗口内用户切到了别的会话（视图没切，仍在 conversation）
            shownSessionId = 's-other';
            await jest.advanceTimersByTimeAsync(PRECISE_UPGRADE_START_DELAY_MS);
            expect(mockEstimateSession).toHaveBeenCalledTimes(1);
            expect(upgrades).toEqual([]);
        } finally {
            jest.useRealTimers();
            suiteUpgrade.setDelayForTests(0);
        }
    });

    it('cancel 收口回归（cr2-E-2 硬约束）：取消挂起的延迟升级后，同会话下一轮刷新仍真升级', async () => {
        // 收口语义的牙齿：只清 timer 不清 inflight/queued 的朴素实现，会让该会话
        // 的精确升级**永久楔死在估算档**——timer 被清 ⇒ PreciseUpgrade.run 永不
        // 执行 ⇒ finally（inflight/queued 的唯一清理点）永不跑 ⇒ 后续升级请求
        // 全被挡进补跑槽、无人排空。本用例的末条断言在那种实现下必红。
        suiteUpgrade.setDelayForTests(PRECISE_UPGRADE_START_DELAY_MS);
        jest.useFakeTimers();
        try {
            mockTwoPhaseResolve(() =>
                Promise.resolve(preciseGlmStats()),
            );
            const {label: svc, upgrade} = stubServices();
            const upgrades: string[] = [];
            const first = await loadResilientOrThrow(
                svc,
                {projectId: 'p', sessionId: 's-cancel'},
                l => upgrades.push(l),
            );
            expect(first).toBe('gpt ≈ 30k / 128k (23%)');
            // 延迟窗口内：升级还挂着（只有首帧那一次读口）。
            // （Part D 起窗口=800ms，1000 会越窗——改引常量半窗。）
            await jest.advanceTimersByTimeAsync(
                Math.floor(PRECISE_UPGRADE_START_DELAY_MS / 2),
            );
            expect(mockEstimateSession).toHaveBeenCalledTimes(1);

            // 收口（换会话 / 卸载时 service 的正式出口）。
            upgrade.cancelDelay('s-cancel');

            // 同会话再次刷新并越窗：第二轮升级确实发生——读数从 2 次（两次首帧）
            // 走到 3 次（+ 一轮精确），回调拿到精确标签。
            const second = await loadResilientOrThrow(
                svc,
                {projectId: 'p', sessionId: 's-cancel'},
                l => upgrades.push(l),
            );
            expect(second).toBe('gpt ≈ 30k / 128k (23%)');
            expect(mockEstimateSession).toHaveBeenCalledTimes(2);
            await jest.advanceTimersByTimeAsync(PRECISE_UPGRADE_START_DELAY_MS);
            expect(upgrades).toEqual(['glm = 99.3k / 128k (78%)']);
            expect(mockEstimateSession).toHaveBeenCalledTimes(3);
        } finally {
            jest.useRealTimers();
            suiteUpgrade.setDelayForTests(0);
        }
    });

    it('T-TC4 在途轮取消：撤掉的那轮收口空串、不回调，inflight 清干净后同会话新一轮仍真升级', async () => {
        // 与上面 L568 那条**并存且语义相反**：那条锁「延迟窗口里收口 → 下一轮仍能
        // 升级」，本条锁「已经过了桥、在途中被原生 cancel 撤掉 → 不回调、不楔死」。
        // 收口的另一半铁律：PreciseUpgrade.cancel 只发指令、**不碰生命周期**——
        // 那轮自己的 finally 仍是 inflight/补跑槽的唯一清理点。若外部代摘 inflight，
        // 本条末段的新一轮升级永远进不了 PreciseUpgrade.run（必红）。
        suiteUpgrade.setDelayForTests(0);
        // 精确轮（无 preferEstimate 的那次）挂起，直到取消落地才以取消错收场——
        // 复刻真链路：cancelSessionCounts 能力槽下发 → Kotlin 检查点命中 → reject →
        // 桥翻成 core TokenCountCancelledError 上抛。
        let cancelled = false;
        let rejectInFlight: ((reason?: unknown) => void) | null = null;
        mockEstimateSession.mockImplementation(
            (input: {preferEstimate?: boolean}) => {
                if (input.preferEstimate === true) {
                    return Promise.resolve(okStats(estimateStats('zai/glm-4.6')));
                }
                if (cancelled) {
                    return Promise.resolve(okStats(preciseGlmStats()));
                }
                return new Promise((_res, rej) => {
                    rejectInFlight = rej;
                });
            },
        );

        const {label: svc, upgrade} = stubServices();
        const upgrades: string[] = [];
        const scope = {projectId: 'p', sessionId: 's-cancel-inflight'};
        const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
        try {
            const first = await loadResilientOrThrow(svc, scope, l =>
                upgrades.push(l),
            );
            expect(first).toBe('gpt ≈ 30k / 128k (23%)');
            // 精确轮已起跑并挂在整串计数上（在途）。
            await new Promise(resolve => setImmediate(resolve));
            expect(mockEstimateSession).toHaveBeenCalledTimes(2);

            // hook 侧正式出口（换会话 / 卸载）：向核心读口能力槽下发取消。
            upgrade.cancel(scope.sessionId);
            expect(mockCancelSessionNativeCounts).toHaveBeenCalledWith(
                's-cancel-inflight',
            );

            // 原生取消落地：该轮以 core TokenCountCancelledError 收场。
            rejectInFlight!(new TokenCountCancelledError());
            await new Promise(resolve => setImmediate(resolve));
            await new Promise(resolve => setImmediate(resolve));
            // 不回调、不留痕：取消不是失败（无 [chat] prompt token … failed warn）。
            expect(upgrades).toEqual([]);
            expect(warnSpy).not.toHaveBeenCalled();

            // 关键：会话没被楔死。取消后再刷新一轮，精确升级照常跑起来并回调。
            cancelled = true;
            const second = await loadResilientOrThrow(
                svc,
                scope,
                l => upgrades.push(l),
            );
            expect(second).toBe('gpt ≈ 30k / 128k (23%)');
            await new Promise(resolve => setImmediate(resolve));
            await new Promise(resolve => setImmediate(resolve));
            expect(upgrades).toEqual(['glm = 99.3k / 128k (78%)']);
        } finally {
            warnSpy.mockRestore();
        }
    });

    it('T-TC5 取消收口：读口抛取消错时走 bail 同款收口（空串、无 [chat] prompt token warn）', async () => {
        const {label: svc} = stubServices();
        const upgrades: string[] = [];
        const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
        try {
            // 单发读数轮：读口直接抛取消错 → 收成空串哨兵，不回落 fallback。
            mockEstimateSession.mockRejectedValue(
                new TokenCountCancelledError(),
            );
            const label = await loadLabelOrThrow(svc, {
                projectId: 'p',
                sessionId: 's-cancel-label',
            });
            expect(label).toBe('');
            // 没有回落重算（重算一遍恰是取消白做的原因）。
            expect(mockEstimateSessionFallback).not.toHaveBeenCalled();

            // 两阶段轮：升级轮的取消同样被读口 catch 收口 —— 不回调，且
            // PreciseUpgrade.run 的 catch 一行都没碰，故无失败 warn。
            mockTwoPhaseResolve(() =>
                Promise.reject(new TokenCountCancelledError()),
            );
            const first = await loadResilientOrThrow(
                svc,
                {projectId: 'p', sessionId: 's-cancel-upgrade'},
                l => upgrades.push(l),
            );
            expect(first).toBe('gpt ≈ 30k / 128k (23%)');
            await new Promise(resolve => setImmediate(resolve));
            await new Promise(resolve => setImmediate(resolve));
            expect(upgrades).toEqual([]);
            expect(warnSpy).not.toHaveBeenCalled();
        } finally {
            warnSpy.mockRestore();
        }
    });

    it('run 在途抑制：runRepo.isRunActive 为真时跳过精确升级，run 结束后的刷新补上（2026-09-30 停止失灵病灶）', async () => {
        mockEstimateSession.mockImplementation(
            (input: {preferEstimate?: boolean}) => {
                if (input.preferEstimate === true) {
                    return Promise.resolve(okStats(estimateStats('zai/glm-4.6')));
                }
                return Promise.resolve(okStats(preciseGlmStats()));
            },
        );

        // run 在途（isRunActive === true）：发送链正在前奏里跑
        let runInFlight = true;
        const {label: svc} = stubServices();
        mockIsRunActive.mockImplementation(() => runInFlight);

        const upgrades: string[] = [];
        const first = await loadResilientOrThrow(
            svc,
            {projectId: 'p', sessionId: 's-inflight'},
            label => {
                upgrades.push(label);
            },
        );
        // 首帧估算档照常（gpt ≈）
        expect(first).toBe('gpt ≈ 30k / 128k (23%)');
        await new Promise(resolve => setImmediate(resolve));
        await new Promise(resolve => setImmediate(resolve));
        // 升级不得启动：只有首帧那一次读口，也不进补跑槽（整串装配 + 原生
        // 计数与发送链共享 JS 线程与 SQLite 连接，正是把前奏拖到 11s 的竞争源）
        expect(upgrades).toEqual([]);
        expect(mockEstimateSession).toHaveBeenCalledTimes(1);

        // run 结束后的刷新（真实链路：onSettled → transcript 变化触发）：门放开，
        // 升级照常补上
        runInFlight = false;
        const second = await loadResilientOrThrow(
            svc,
            {projectId: 'p', sessionId: 's-inflight'},
            label => {
                upgrades.push(label);
            },
        );
        expect(second).toBe('gpt ≈ 30k / 128k (23%)');
        await new Promise(resolve => setImmediate(resolve));
        await new Promise(resolve => setImmediate(resolve));
        expect(upgrades).toEqual(['glm = 99.3k / 128k (78%)']);
    });

    it('读口弃权（null 哨兵）：返回空串哨兵，不走 fallback、不排升级轮（2026-09-30 回滚竞态）', async () => {
        // 场景还原：回滚触发的刷新在 run 注册前起跑，读口计算途中 run 起步——
        // 分段弃权（error-matrix-final R3：沿 null 哨兵返回值到达），读口须按
        // 「保留旧标签」收场（空串），绝不能落进 fallback（那会再算一遍，恰是要避免的竞争）。
        // 计算段内部的分段 bail 检查点矩阵归 core（prompt-usage.service.test.ts
        // r3-chip-1 段）；壳侧锁 null 哨兵的收场语义。
        mockEstimateSession.mockResolvedValue(okStats(null));

        const {label: svc} = stubServices();
        const upgrades: string[] = [];
        const label = await loadResilientOrThrow(
            svc,
            {projectId: 'p', sessionId: 's-bail'},
            l => {
                upgrades.push(l);
            },
            {shouldBail: () => true},
        );

        expect(label).toBe('');
        // 弃权即止：fallback 读口不发生，升级回调不触发。
        expect(mockEstimateSessionFallback).not.toHaveBeenCalled();
        await new Promise(resolve => setImmediate(resolve));
        await new Promise(resolve => setImmediate(resolve));
        expect(upgrades).toEqual([]);
    });

    it('shouldBail 判据透传读口（r3-chip-1）：壳不吞判据，判据翻转在读口侧生效', async () => {
        // 判据本体（build 返回后翻真 → 弃权）的检查点住 core 计算段；壳侧锁
        // 「options.shouldBail 原样透传到读口入参」——壳若吞掉判据，core 的
        // 弃权观察点就永久失明。
        mockEstimateSession.mockImplementation((input: {preferEstimate?: boolean; shouldBail?: () => boolean}) => {
            // 复刻 core 读口的判据消费点：派发前调一次，真值即弃权（null）。
            if (input.shouldBail?.()) {
                return Promise.resolve(okStats(null));
            }
            return Promise.resolve(okStats(preciseGlmStats()));
        });

        let bailed = false;
        const {label: svc} = stubServices();
        const upgrades: string[] = [];
        const label = await loadResilientOrThrow(
            svc,
            {projectId: 'p', sessionId: 's-boundary-bail'},
            l => {
                upgrades.push(l);
            },
            {
                // 判据在读口派发前即翻真：壳必须把这份判据送进读口入参，
                // core 的检查点才能拦住本轮。
                shouldBail: () => {
                    bailed = true;
                    return true;
                },
            },
        );

        expect(bailed).toBe(true);
        expect(label).toBe('');
        expect(mockEstimateSession).toHaveBeenCalledTimes(1);
        // 判据确实到达读口（壳不吞）。
        const input = mockEstimateSession.mock.calls[0]![0] as {shouldBail?: () => boolean};
        expect(typeof input.shouldBail).toBe('function');
        expect(input.shouldBail!()).toBe(true);
        // 弃权即止：fallback 不发生，后台升级轮不排。
        expect(mockEstimateSessionFallback).not.toHaveBeenCalled();
        await new Promise(resolve => setImmediate(resolve));
        await new Promise(resolve => setImmediate(resolve));
        expect(upgrades).toEqual([]);
    });

    it('弃权不逃逸（r3-chip-1）：null 哨兵 → 空串哨兵，绝不走 fallback', async () => {
        // 弃权若不走 null 哨兵返回值（error-matrix-final R3），就会一路逃到
        // PreciseUpgrade.start 的 catch / 外层 rejection —— 表现为 unhandled
        // rejection，且首帧回落成「重算一遍」的 fallback（恰是要消灭的竞争）。
        mockEstimateSession.mockResolvedValue(okStats(null));

        const {label: svc} = stubServices();

        const upgrades: string[] = [];
        const label = await loadResilientOrThrow(
            svc,
            {projectId: 'p', sessionId: 's-resolve-bail'},
            l => {
                upgrades.push(l);
            },
        );

        expect(label).toBe('');
        // fallback 的标志动作一个都没发生（读口未被二次调用）。
        expect(mockEstimateSessionFallback).not.toHaveBeenCalled();
        expect(mockEstimateSession).toHaveBeenCalledTimes(1);
        await new Promise(resolve => setImmediate(resolve));
        await new Promise(resolve => setImmediate(resolve));
        expect(upgrades).toEqual([]);
    });

    it('shouldBail 透传到读口入参（r3-chip-1）：不在调用点时入参不带该键', async () => {
        mockEstimateSession.mockResolvedValue(okStats({
            tokenCount: 24_000,
            estimated: false,
            counterKind: 'tiktoken',
            source: 'local',
            contextWindow: 128_000,
            savedModelId: 'openai/gpt-4o',
        }));

        // ① 传了 shouldBail → 透传到读口入参（core 读口的弃权观察点由此生效）。
        const shouldBail = () => false;
        await loadResilientOrThrow(
            stubServices().label,
            {projectId: 'p', sessionId: 's-bail-passthrough'},
            undefined,
            {shouldBail},
        );
        // 壳原样透传（同一判据函数），core 读口自行决定何时消费。
        const passthrough = (
            mockEstimateSession.mock.calls[0]![0] as {
                shouldBail?: () => boolean;
            }
        ).shouldBail;
        expect(passthrough).toBe(shouldBail);

        // ② load 单发（无 options）→ 入参不带 shouldBail 键（core 缺省「恒不弃权」，
        //    既有调用面零影响）。
        mockEstimateSession.mockClear();
        await loadLabelOrThrow(stubServices().label, {
            projectId: 'p',
            sessionId: 's-bail-absent',
        });
        expect(mockEstimateSession.mock.calls[0]![0]).toEqual({
            projectId: 'p',
            sessionId: 's-bail-absent',
            preferEstimate: false,
        });
    });

    it('两阶段：api 命中即精确，不触发后台升级', async () => {
        mockEstimateSession.mockResolvedValue(okStats({
            tokenCount: 50_000,
            estimated: false,
            counterKind: 'api',
            source: 'api',
            contextWindow: 128_000,
            savedModelId: 'openai/gpt-4o',
        }));

        const {label: svc} = stubServices();
        const upgrades: string[] = [];
        const label = await loadResilientOrThrow(
            svc,
            {projectId: 'p', sessionId: 's-two-phase-api'},
            l => {
                upgrades.push(l);
            },
        );
        expect(label).toBe('远程 = 50k / 128k (39%)');
        await new Promise(resolve => setImmediate(resolve));
        expect(upgrades).toEqual([]);
        expect(mockEstimateSession).toHaveBeenCalledTimes(1);
    });

    /** 两阶段用例的公共桩：首帧估算、完整口径按 fabricate 产出。 */
    function mockTwoPhaseResolve(
        fabricate: () => Promise<SessionTokenStats>,
    ): void {
        mockEstimateSession.mockImplementation(
            (input: {preferEstimate?: boolean}) => {
                if (input.preferEstimate === true) {
                    return Promise.resolve(okStats(estimateStats('zai/glm-4.6')));
                }
                return fabricate().then(okStats);
            },
        );
    }

    it('两阶段边界①：升级在途时的刷新不并发堆叠，但落定后按最新首帧补跑一轮', async () => {
        const releaseQueue: Array<() => void> = [];
        mockTwoPhaseResolve(
            () =>
                new Promise(resolve => {
                    releaseQueue.push(() =>
                        resolve(preciseGlmStats()),
                    );
                }),
        );

        const {label: svc} = stubServices();
        const upgrades: string[] = [];
        await loadResilientOrThrow(
            svc,
            {projectId: 'p', sessionId: 's-inflight'},
            l => upgrades.push(l),
        );
        // 升级在途（第一轮尚未放行）时再次刷新：首帧照出估算，后台轮被 inflight
        // 去重——此时 3 次读口（两首帧 + 一轮升级），不堆叠并发计数。
        const second = await loadResilientOrThrow(
            svc,
            {projectId: 'p', sessionId: 's-inflight'},
            l => upgrades.push(l),
        );
        expect(second).toBe('gpt ≈ 30k / 128k (23%)');
        expect(mockEstimateSession).toHaveBeenCalledTimes(3);

        // 放行第一轮：第二次刷新已推进新鲜度代数 → 陈旧结果被闸丢弃（不回调）。
        releaseQueue[0]!();
        await new Promise(resolve => setImmediate(resolve));
        await new Promise(resolve => setImmediate(resolve));
        expect(upgrades).toEqual([]);
        // 但丢弃不是终点：补跑槽里排着第二次刷新的升级请求，立刻按它重跑一轮
        // （第 4 次读口）——这正是「手动压缩后 chip 永停 gpt ≈」的修复点。
        expect(mockEstimateSession).toHaveBeenCalledTimes(4);

        releaseQueue[1]!();
        await new Promise(resolve => setImmediate(resolve));
        await new Promise(resolve => setImmediate(resolve));
        expect(upgrades).toEqual(['glm = 99.3k / 128k (78%)']);
    });

    it('两阶段边界④：在途期间连发多次刷新只补跑最新一次（补跑槽覆盖，不堆叠）', async () => {
        const releaseQueue: Array<() => void> = [];
        mockTwoPhaseResolve(
            () =>
                new Promise(resolve => {
                    releaseQueue.push(() =>
                        resolve(preciseGlmStats()),
                    );
                }),
        );

        const {label: svc} = stubServices();
        const upgrades: string[] = [];
        for (let i = 0; i < 3; i++) {
            await loadResilientOrThrow(
                svc,
                {projectId: 'p', sessionId: 's-coalesce'},
                l => upgrades.push(l),
            );
        }
        // 3 次首帧 + 1 轮在途 = 4 次读口（后两次刷新只排队、不各起一轮）。
        expect(mockEstimateSession).toHaveBeenCalledTimes(4);

        releaseQueue[0]!();
        await new Promise(resolve => setImmediate(resolve));
        await new Promise(resolve => setImmediate(resolve));
        // 在途轮被闸丢弃；补跑只有一轮（最新一次请求），不是两轮。
        expect(mockEstimateSession).toHaveBeenCalledTimes(5);
        releaseQueue[1]!();
        await new Promise(resolve => setImmediate(resolve));
        await new Promise(resolve => setImmediate(resolve));
        expect(upgrades).toEqual(['glm = 99.3k / 128k (78%)']);
    });

    it('两阶段边界②：后台轮失败无回调、inflight 释放后下次刷新可再次启动升级', async () => {
        let upgradeAttempts = 0;
        mockTwoPhaseResolve(() => {
            upgradeAttempts += 1;
            if (upgradeAttempts === 1) {
                return Promise.reject(new Error('count-boom'));
            }
            return Promise.resolve(preciseGlmStats());
        });

        const {label: svc} = stubServices();
        const upgrades: string[] = [];
        // 第一次升级 reject：保持首帧估算标签、无回调。
        await loadResilientOrThrow(
            svc,
            {projectId: 'p', sessionId: 's-retry'},
            l => upgrades.push(l),
        );
        await new Promise(resolve => setImmediate(resolve));
        await new Promise(resolve => setImmediate(resolve));
        expect(upgrades).toEqual([]);

        // inflight 已释放：下一次刷新重新启动升级（第二次不 reject）→ 回调到位。
        await loadResilientOrThrow(
            svc,
            {projectId: 'p', sessionId: 's-retry'},
            l => upgrades.push(l),
        );
        await new Promise(resolve => setImmediate(resolve));
        await new Promise(resolve => setImmediate(resolve));
        expect(upgrades).toEqual(['glm = 99.3k / 128k (78%)']);
        expect(upgradeAttempts).toBe(2);
    });

    it('两阶段边界③（B-1 场景②）：升级在途切模型 → 旧家族精确标签被新鲜度闸丢弃，补跑轮按新模型到位', async () => {
        // 同会话切模型：model A（glm）升在途，切到 model B（tiktoken）后 A 的
        // 精确标签不得落 UI（否则 chip 长期显示旧家族记号）。savedModelId 随读数
        // 带出（R15 前由壳侧解析链产出，矩阵等价）。
        let family: 'glm' | 'tiktoken' = 'glm';
        const releaseQueue: Array<() => void> = [];
        mockEstimateSession.mockImplementation(
            (input: {preferEstimate?: boolean}) => {
                const savedModelId = family === 'glm' ? 'zai/glm-4.6' : 'openai/gpt-4o';
                if (input.preferEstimate === true) {
                    return Promise.resolve(okStats(estimateStats(savedModelId)));
                }
                const familyAtCall = family;
                return new Promise(resolve => {
                    releaseQueue.push(() =>
                        resolve(
                            okStats(
                                familyAtCall === 'glm'
                                    ? preciseGlmStats()
                                    : {
                                            tokenCount: 24_000,
                                            estimated: false,
                                            counterKind: 'tiktoken',
                                            source: 'local',
                                            contextWindow: 128_000,
                                            savedModelId: 'openai/gpt-4o',
                                        },
                            ),
                        ),
                    );
                });
            },
        );

        const {label: svc} = stubServices();
        const upgrades: string[] = [];
        // ① model A 首帧 + 升级在途。
        await loadResilientOrThrow(
            svc,
            {projectId: 'p', sessionId: 's-switch-model'},
            l => upgrades.push(l),
        );
        // ② 切到 model B 并刷新：新首帧（推进新鲜度代数）；旧轮按「切模型」路径
        //    被主动取消（tokenizer-switch-stall），B 的升级轮立刻起跑。
        family = 'tiktoken';
        const afterSwitch = await loadResilientOrThrow(
            svc,
            {projectId: 'p', sessionId: 's-switch-model'},
            l => upgrades.push(l),
        );
        expect(afterSwitch).toBe('gpt ≈ 30k / 128k (23%)');
        // 切模型必须下发原生取消：切模型前 gemini/gemma 走 SP 整串 encode 实测 8.4s
        // （已转 HF，但 13.7MB 词表首次加载 + 整串 encode 仍是秒级），光靠 gen 闸
        // 丢弃结果仍要白跑一整轮，占着单线程 executor 把后续刷新全堵在队列里。
        expect(mockCancelSessionNativeCounts).toHaveBeenCalledWith(
            's-switch-model',
        );
        // ③ 放行 A 的升级：gen 已变 → 丢弃，不回调旧家族标签；B 轮已在跑。
        releaseQueue[0]!();
        await new Promise(resolve => setImmediate(resolve));
        await new Promise(resolve => setImmediate(resolve));
        expect(upgrades).toEqual([]);
        expect(releaseQueue.length).toBe(2);
        // ④ 放行 B 轮：它是 B 的计数，gen 未再推进 → 到位的是 B 的家族标签。
        releaseQueue[1]!();
        await new Promise(resolve => setImmediate(resolve));
        await new Promise(resolve => setImmediate(resolve));
        expect(upgrades).toEqual(['gpt = 24k / 128k (19%)']);
    });
});
