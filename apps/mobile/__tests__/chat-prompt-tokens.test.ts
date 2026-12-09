import {TokenFormat} from '@novel-master/core/common';
import {createChatPromptTokens, createPreciseUpgrade, PRECISE_UPGRADE_START_DELAY_MS} from '@/lib/service/chat/impl/chat-prompt-tokens.service';
import type {ChatPromptTokenLabel, ChatPromptTokensDeps, PreciseUpgrade, TokenLabelOptions} from '@/lib/service/chat/port/chat-prompt-tokens.port';
// 取消哨兵类型已归属 core（tokenizer-convergence）：服务与测试用同一份类，
// instanceof 判定才成立（本套件不再 mock 该类型所在的模块，真身直取）。
import {TokenCountCancelledError} from '@novel-master/core/driver/nmtp';

const mockResolvePromptTokensWithBackfill = jest.fn();
const mockResolveTokenCounterModeForModel = jest.fn();
const mockBuildSessionPromptInput = jest.fn();
// 形参写成 rest（而非零参实现）：mock 工厂里要把 unknown[] 原样转发进来，
// 零参签名会让 tsc 报 TS2556（spread 必须有 tuple/ rest 目标）——既有的类型
// 欠账，本轮顺手清掉，免得本文件的 typecheck 信号被这一条常年占着。
const mockSerializePromptLlmInput = jest.fn(
    (..._args: unknown[]) => 'serialized',
);
// 取消指令下发桩（tokenizer-convergence）：服务经注册中心能力槽
// `runtime.tokenCounters.cancelSessionCounts` 下发，不再直引驱动桥子路径——
// 桩挂进 stubDeps 的 tokenCounters（见下方 stubDeps）。
const mockCancelSessionNativeCounts = jest.fn();
// 兜底计数的**驱动版桩**（tokenizer-convergence）：countFallback 走
// `forFamily("heuristic")`（驱动 approximation counter，cl100k 优先），桩给真
// cl100k 读数——与 desktop T-T9c 同款语义：若实现退回 registry.approximation
// （core 字符折算地板，对中文低估八成），中文文本上的断言立刻红。
const {Tiktoken} = require('js-tiktoken/lite');
const cl100kRanks = require('js-tiktoken/ranks/cl100k_base');
const realCl100k = new Tiktoken(cl100kRanks.default ?? cl100kRanks);
const cl100kCount = (text: string): number => realCl100k.encode(text).length;
const mockFamilyCountText = jest.fn(async (text: string) => ({
    tokenCount: cl100kCount(text),
    estimated: true,
}));

// badge/label 走 `@novel-master/core/common` 取 core 真实现（不被本 mock 覆盖），
// 因此本套件断言的标签字符串与 desktop 测试同源对拍（token-source-label T-TL4）。
// 读口薄壳 PromptTokens 已退役（CR r2 finding 1：单行转手 + rawMessages 弃参）：
// CurrentPromptTokens.resolve / serializePromptLlmInput 迁到 tokenizer 直映出口。
// 分支起服务改直调 runtime.providerModels.resolveTokenCounterMode（core 内部
// 委托 TokenCounterMode.resolveForModel），provider 模块 mock 断链退役——
// 替身随归属移到 stubDeps 的 providerModels 上（见下）。
jest.mock('@novel-master/core/factory', () => ({
    ...jest.requireActual('@novel-master/core/factory'),
    // §4-90：app 业务 service 调用点按 createPromptUsage() 机械替换——被测服务
    // 不再直调读口薄壳 CurrentPromptTokens.resolve，改调 PromptUsageService
    // （resolve / serializeInput）。tokenizer 模块命名空间的旧 mock 随之断链
    // （DefaultPromptUsageService 直引 impl 文件，不经出口命名空间），缝挪到
    // 服务工厂这里。桩语义与旧读口 mock 逐字一致：
    // - resolve 按裸结果配置，这里统一包成 Outcome completed（错误通道迁移二期：
    //   core 不再抛弃权哨兵——弃权/失败用 kind 直返或 reject 表达）；
    // - serializeInput 按裸值配置，包成 Result ok。
    createPromptUsage: () => ({
        resolve: async (...args: unknown[]) => {
            const value = await mockResolvePromptTokensWithBackfill(...args);
            if (value != null && typeof value === 'object' && 'tokenCount' in value) {
                return {kind: 'completed' as const, value};
            }
            return value;
        },
        serializeInput: async (...args: unknown[]) => ({
            ok: true as const,
            value: await mockSerializePromptLlmInput(...args),
        }),
    }),
}));
// session-prompt-input 的替身不再走 jest.mock（服务工厂化后 build 经 deps 假件
// 注入，见 stubDeps 的 sessionPromptInput 槽）——mock 模块整体删除。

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
    tokenCounterMode?: string;
    contextWindow?: number | null;
    /** abortRegistry.has 的返回值（run 在途抑制测试用）。 */
    runInFlight?: boolean;
}): ChatPromptTokensDeps {
    return {
        state: {
            getCurrentModelId: jest.fn().mockResolvedValue({
                ok: true,
                value: 'openai/gpt-4o',
            }),
        },
        providerModels: {
            // getContextWindow 端口走 Result（错误通道迁移）：桩按裸值配置，
            // 出口包成 ok——服务侧 `!window.ok` 解包面保持原样。
            getContextWindow: jest.fn().mockResolvedValue({
                ok: true,
                value: overrides?.contextWindow ?? 128_000,
            }),
            getTokenCounterMode: jest
                .fn()
                .mockResolvedValue(overrides?.tokenCounterMode ?? 'auto'),
            // 分支新形态：服务直调 runtime.providerModels.resolveTokenCounterMode
            // （core ProviderModelService.resolveTokenCounterMode →
            // TokenCounterMode.resolveForModel）。替身按真实实现同构：空 id →
            // ok("auto")；非空经存档档位读口取档（本套件的测试缝是
            // mockResolveTokenCounterModeForModel，对齐真实实现的
            // getTokenCounterMode 角色），统一包成 Result ok——服务侧
            // `!counterMode.ok` 解包面保持原样。
            resolveTokenCounterMode: jest
                .fn()
                .mockImplementation(
                    async (savedModelId: string | null | undefined) => {
                        if (savedModelId == null || savedModelId === '') {
                            return {ok: true as const, value: 'auto' as const};
                        }
                        return {
                            ok: true as const,
                            value: await mockResolveTokenCounterModeForModel(savedModelId),
                        };
                    },
                ),
        },
        // 兜底计数（tokenizer-convergence）：countFallback 首选 forFamily("heuristic")
        // （驱动 approximation counter 桩，真 cl100k 读数）；approximation 是
        // 「无驱动注册」时的字符折算回落地板桩；cancelSessionCounts 是取消指令的
        // 能力槽桩（观测下发）。
        tokenCounters: {
            forFamily: jest.fn(() => ({countText: mockFamilyCountText})),
            approximation: {
                countText: jest.fn().mockResolvedValue({tokenCount: 1000, estimated: true}),
            },
            cancelSessionCounts: mockCancelSessionNativeCounts,
        },
        sessions: {
            // 错误通道迁移后走 Result 通道（生产侧 `!ok` 即 throw）。
            getSessionAgentConfig: jest.fn().mockResolvedValue({ok: true, value: {}}),
        },
        // 大结果集读口已换 Outcome（signal-abort-scope 长循环 hooks）。
        messages: {listBySession: jest.fn(async () => ({kind: 'completed' as const, value: []}))},
        // 读口会把它透传给 core 的 resolvePromptTokensWithBackfill（跨重启取 API 值）
        sessionKkv: {
            get: jest.fn().mockResolvedValue(null),
            set: jest.fn(),
            delete: jest.fn(),
            clearDomain: jest.fn(),
            clearSession: jest.fn(),
            listKeys: jest.fn().mockResolvedValue([]),
        },
        // run 在途抑制（chat-prompt-tokens.service 两阶段门控）需要 abortRegistry.has
        abortRegistry: {
            has: jest.fn().mockReturnValue(overrides?.runInFlight ?? false),
            abort: jest.fn(),
        },
        // build 替身随工厂化改走 deps 假件（jest.mock session-prompt-input 已删）。
        sessionPromptInput: {build: mockBuildSessionPromptInput},
        // primeModelHint 薄委托的回退读口（本套件无预热用例，给空壳即可）。
        agentRegistry: {},
    } as unknown as ChatPromptTokensDeps;
}

/** 用例装配：一对工厂产物 + deps（断言要摸桩时经 deps 取，同一份假件）。 */
function stubServices(overrides?: Parameters<typeof stubDeps>[0]): {label: ChatPromptTokenLabel; upgrade: PreciseUpgrade; deps: ChatPromptTokensDeps} {
    const deps = stubDeps(overrides);
    return {label: createChatPromptTokens(deps), upgrade: createPreciseUpgrade(deps), deps};
}

// 延迟槽与轮次号是模块级单例（spec §4.3）：生命周期钩子经套件级实例读写同一份槽。
const suiteUpgrade = createPreciseUpgrade(stubDeps());

describe('chat-prompt-tokens.service', () => {
    beforeEach(() => {
        mockResolvePromptTokensWithBackfill.mockReset();
        mockResolveTokenCounterModeForModel.mockReset();
        mockBuildSessionPromptInput.mockReset();
        mockSerializePromptLlmInput.mockClear();
        mockCancelSessionNativeCounts.mockReset();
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
        mockBuildSessionPromptInput.mockResolvedValue({ok: true, value: {
            definition: {model: 'openai/gpt-4o'},
            layout: {persist: [], dynamic: []},
            ctx: {workplaceDisplay: '', messages: []},
        }});
        mockResolveTokenCounterModeForModel.mockResolvedValue('gemma');
        mockResolvePromptTokensWithBackfill.mockResolvedValue({
            tokenCount: 24_000,
            estimated: false,
            counterKind: 'gemma',
            source: 'local',
        });

        const {label: svc, deps} = stubServices();
        const label = await loadLabelOrThrow(svc, {
            sessionId: 's1',
            projectId: 'p1',
        });

        expect(label).toBe('gemma = 24k / 128k (19%)');
        expect(mockResolvePromptTokensWithBackfill).toHaveBeenCalledWith(
            's1',
            expect.objectContaining({tokenizerOverride: 'gemma'}),
            // 第 3 参透传 sessionKkv：读口据此取跨重启的 API 值；
            // 错误通道迁移二期后 options 恒带 shouldBail（无判据时包装为恒 null）。
            {
                sessionKkv: deps.sessionKkv,
                shouldBail: expect.any(Function),
            },
        );
    });

    it('T-T9: source===api ⇒ label 记号「远程 =」且无估算符', async () => {
        mockBuildSessionPromptInput.mockResolvedValue({ok: true, value: {
            definition: {model: 'openai/gpt-4o'},
            layout: {persist: [], dynamic: []},
            ctx: {workplaceDisplay: '', messages: []},
        }});
        mockResolveTokenCounterModeForModel.mockResolvedValue('auto');
        mockResolvePromptTokensWithBackfill.mockResolvedValue({
            tokenCount: 24_000,
            estimated: false,
            counterKind: 'api',
            source: 'api',
        });

        const label = await loadLabelOrThrow(stubServices().label, {
            sessionId: 's1',
            projectId: 'p1',
        });

        expect(label).toBe('远程 = 24k / 128k (19%)');
    });

    it('T-S6: service 只以 (sessionId, params, options) 调 resolve——rawMessages 不再透传（回填废弃，读口薄壳退役）', async () => {
        mockBuildSessionPromptInput.mockResolvedValue({ok: true, value: {
            definition: {model: 'openai/gpt-4o'},
            layout: {persist: [], dynamic: []},
            ctx: {workplaceDisplay: '', messages: []},
        }});
        mockResolveTokenCounterModeForModel.mockResolvedValue('auto');
        mockResolvePromptTokensWithBackfill.mockResolvedValue({
            tokenCount: 24_000,
            estimated: false,
            counterKind: 'api',
            source: 'api',
        });

        await loadLabelOrThrow(stubServices().label, {
            sessionId: 's1',
            projectId: 'p1',
        });

        expect(mockResolvePromptTokensWithBackfill).toHaveBeenCalledTimes(1);
        const callArgs = mockResolvePromptTokensWithBackfill.mock.calls[0];
        // [0]=sessionId, [1]=params, [2]=options（透传 sessionKkv）；rawMessages
        // 随读口薄壳退役退出签名（CR r2 finding 1），参数列恒 3 个。
        expect(callArgs).toHaveLength(3);
        expect(callArgs[0]).toBe('s1');
        expect(callArgs[1]).toEqual(expect.objectContaining({tokenizerOverride: 'auto'}));
        expect(callArgs[2]).toEqual({
            sessionKkv: expect.objectContaining({get: expect.any(Function)}),
            shouldBail: expect.any(Function),
        });
    });

    it('无模型早退：兜底走 forFamily("heuristic") 真 cl100k 计数（非折算），label 记号 gpt ≈', async () => {
        mockBuildSessionPromptInput.mockResolvedValue({ok: true, value: {
            definition: {},
            layout: {persist: [], dynamic: []},
            ctx: {workplaceDisplay: '', messages: []},
        }});
        // 中文正文才能分开「真 cl100k」与「字符折算」：cl100k 约 1.64 token/字符，
        // 折算（ceil(len/3.35)）对中文低估八成——若实现退回 approximation 地板，断言红。
        // Once：serialize 的默认桩是共享 'serialized'，长文覆写只属于本用例。
        const zh = '夜色如水，林间小径上落满了枯叶，风一吹便沙沙作响。'.repeat(12);
        mockSerializePromptLlmInput.mockReturnValueOnce(zh);

        const {label: svc, deps} = stubServices();
        const label = await loadLabelOrThrow(svc, {
            sessionId: 's1',
            projectId: 'p1',
        });

        // 兜底首选 forFamily("heuristic")（驱动 approximation counter，desktop 同款；
        // T-T10 两端 fallback 同值），真 cl100k 读数直进标签。
        expect(deps.tokenCounters.forFamily).toHaveBeenCalledWith('heuristic', expect.anything());
        expect(mockFamilyCountText).toHaveBeenCalledWith(zh);
        // 无窗口 + heuristic 兜底 → gpt ≈ N tokens（无 ~ 前缀、无 (est.) 后缀）。
        expect(label).toBe(`gpt ≈ ${cl100kCount(zh)} tokens`);
        expect(label).not.toMatch(/^~/);
        expect(label).not.toContain('预估');
    });

    it('T7: ChatPromptTokenLabel.loadResilient 构建失败时兜底也走 forFamily("heuristic")', async () => {
        mockBuildSessionPromptInput.mockRejectedValue(
            new Error('prompt build failed'),
        );
        const {label: svc, deps} = stubServices({contextWindow: null});
        (deps.state.getCurrentModelId as jest.Mock).mockResolvedValue({
            ok: true,
            value: '',
        });
        (deps.messages.listBySession as jest.Mock).mockResolvedValue({
            kind: 'completed',
            value: [
                {
                    role: 'user',
                    content: {blocks: [{type: 'text', text: 'hello'}]},
                    hidden: false,
                },
            ],
        });

        const label = await loadResilientOrThrow(svc, {
            sessionId: 's1',
            projectId: 'p1',
        });

        expect(deps.tokenCounters.forFamily).toHaveBeenCalledWith('heuristic', expect.anything());
        expect(mockFamilyCountText).toHaveBeenCalledWith('user: hello');
        // 与折算地板区分的牙齿在「无模型早退」用例（中文长文）；此处锁链路结构。
        expect(label).toMatch(/^gpt ≈ \S+ tokens$/);
    });

    it('兜底：forFamily 无驱动注册（返回 null）→ 回落 approximation 字符折算地板', async () => {
        mockBuildSessionPromptInput.mockResolvedValue({ok: true, value: {
            definition: {},
            layout: {persist: [], dynamic: []},
            ctx: {workplaceDisplay: '', messages: []},
        }});

        const {label: svc, deps} = stubServices();
        ((deps.tokenCounters.forFamily as jest.Mock)).mockReturnValueOnce(null);
        const label = await loadLabelOrThrow(svc, {
            sessionId: 's1',
            projectId: 'p1',
        });

        expect(deps.tokenCounters.approximation.countText).toHaveBeenCalledWith(
            'serialized',
        );
        expect(label).toBe('gpt ≈ 1k tokens');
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
        mockBuildSessionPromptInput.mockResolvedValue({ok: true, value: {
            definition: {model: 'zai/glm-4.6'},
            layout: {persist: [], dynamic: []},
            ctx: {workplaceDisplay: '', messages: []},
        }});
        mockResolveTokenCounterModeForModel.mockResolvedValue('glm');
        mockResolvePromptTokensWithBackfill.mockImplementation(
            (_sid: string, _params: unknown, options?: unknown) => {
                const preferEstimate = (
                    options as {preferEstimate?: boolean} | undefined
                )?.preferEstimate;
                if (preferEstimate === true) {
                    return Promise.resolve({
                        tokenCount: 30_000,
                        estimated: true,
                        counterKind: 'heuristic',
                        source: 'local',
                    });
                }
                return Promise.resolve({
                    tokenCount: 99_300,
                    estimated: false,
                    counterKind: 'glm',
                    source: 'local',
                });
            },
        );

        const {label: svc} = stubServices({contextWindow: 128_000});
        const upgrades: string[] = [];
        const first = await loadResilientOrThrow(
            svc,
            {projectId: 'p', sessionId: 's-two-phase'},
            label => {
                upgrades.push(label);
            },
        );
        // 首帧：CJK 感知估算档（gpt ≈）立即返回，不等原生整串计数
        expect(first).toBe('gpt ≈ 30k / 128k (23%)');
        // 首帧确实带 preferEstimate
        expect(
            (
                mockResolvePromptTokensWithBackfill.mock.calls[0]![2] as {
                    preferEstimate?: boolean;
                }
            ).preferEstimate,
        ).toBe(true);

        // 后台升级轮：完整口径（家族真分词器）→ 回调换上 glm = 精确标签
        await new Promise(resolve => setImmediate(resolve));
        await new Promise(resolve => setImmediate(resolve));
        expect(upgrades).toEqual(['glm = 99.3k / 128k (78%)']);
        expect(mockResolvePromptTokensWithBackfill).toHaveBeenCalledTimes(2);
    });

    it('升级延迟启动（2026-10-01 侧滑被堵病灶）：首帧后不立刻跑精确计数，越窗才启动', async () => {
        suiteUpgrade.setDelayForTests(PRECISE_UPGRADE_START_DELAY_MS);
        jest.useFakeTimers();
        try {
            mockBuildSessionPromptInput.mockResolvedValue({ok: true, value: {
                definition: {model: 'zai/glm-4.6'},
                layout: {persist: [], dynamic: []},
                ctx: {workplaceDisplay: '', messages: []},
            }});
            mockResolveTokenCounterModeForModel.mockResolvedValue('glm');
            mockResolvePromptTokensWithBackfill.mockImplementation(
                (_sid: string, _params: unknown, options?: unknown) => {
                    const preferEstimate = (
                        options as {preferEstimate?: boolean} | undefined
                    )?.preferEstimate;
                    if (preferEstimate === true) {
                        return Promise.resolve({
                            tokenCount: 30_000,
                            estimated: true,
                            counterKind: 'heuristic',
                            source: 'local',
                        });
                    }
                    return Promise.resolve({
                        tokenCount: 99_300,
                        estimated: false,
                        counterKind: 'glm',
                        source: 'local',
                    });
                },
            );
            const {label: svc} = stubServices({contextWindow: 128_000});
            const upgrades: string[] = [];
            const first = await loadResilientOrThrow(
                svc,
                {projectId: 'p', sessionId: 's-delay'},
                label => {
                    upgrades.push(label);
                },
            );
            expect(first).toBe('gpt ≈ 30k / 128k (23%)');
            // 延迟窗口内：精确档 resolve 一次都没跑（只有首帧估算那一次）——
            // 「进会话立刻交互」的黄金窗口不与秒级整串计数竞争。
            // （token-count-perf-r2 Part D 起窗口=800ms，边界值一律引用常量——
            // 2026-10-01 版本硬编码 2499/1 曾在调窗时静默变错值。）
            await jest.advanceTimersByTimeAsync(PRECISE_UPGRADE_START_DELAY_MS - 1);
            expect(mockResolvePromptTokensWithBackfill).toHaveBeenCalledTimes(1);
            // 越窗启动：完整口径跑完回调升级（fake timers 下微任务由 advance 一并 flush）
            await jest.advanceTimersByTimeAsync(1);
            expect(upgrades).toEqual(['glm = 99.3k / 128k (78%)']);
            expect(mockResolvePromptTokensWithBackfill).toHaveBeenCalledTimes(2);
        } finally {
            jest.useRealTimers();
            suiteUpgrade.setDelayForTests(0);
        }
    });

    it('延迟到期时视图已切走：shouldBailPrecise 命中，升级重活一行不跑', async () => {
        suiteUpgrade.setDelayForTests(PRECISE_UPGRADE_START_DELAY_MS);
        jest.useFakeTimers();
        try {
            mockBuildSessionPromptInput.mockResolvedValue({ok: true, value: {
                definition: {model: 'zai/glm-4.6'},
                layout: {persist: [], dynamic: []},
                ctx: {workplaceDisplay: '', messages: []},
            }});
            mockResolveTokenCounterModeForModel.mockResolvedValue('glm');
            mockResolvePromptTokensWithBackfill.mockImplementation(
                (_sid: string, _params: unknown, options?: unknown) => {
                    const preferEstimate = (
                        options as {preferEstimate?: boolean} | undefined
                    )?.preferEstimate;
                    if (preferEstimate === true) {
                        return Promise.resolve({
                            tokenCount: 30_000,
                            estimated: true,
                            counterKind: 'heuristic',
                            source: 'local',
                        });
                    }
                    return Promise.resolve({
                        tokenCount: 99_300,
                        estimated: false,
                        counterKind: 'glm',
                        source: 'local',
                    });
                },
            );
            // 首帧跑的时候用户还在会话里；升级启动时（越窗后）早已退出——侧滑场景
            const {label: svc} = stubServices({contextWindow: 128_000});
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
            // bail 命中：精确档 resolve 没跑（仍只有首帧估算一次），无升级回调
            expect(mockResolvePromptTokensWithBackfill).toHaveBeenCalledTimes(1);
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
            mockBuildSessionPromptInput.mockResolvedValue({ok: true, value: {
                definition: {model: 'zai/glm-4.6'},
                layout: {persist: [], dynamic: []},
                ctx: {workplaceDisplay: '', messages: []},
            }});
            mockResolveTokenCounterModeForModel.mockResolvedValue('glm');
            mockResolvePromptTokensWithBackfill.mockImplementation(
                (_sid: string, _params: unknown, options?: unknown) => {
                    const preferEstimate = (
                        options as {preferEstimate?: boolean} | undefined
                    )?.preferEstimate;
                    if (preferEstimate === true) {
                        return Promise.resolve({
                            tokenCount: 30_000,
                            estimated: true,
                            counterKind: 'heuristic',
                            source: 'local',
                        });
                    }
                    return Promise.resolve({
                        tokenCount: 99_300,
                        estimated: false,
                        counterKind: 'glm',
                        source: 'local',
                    });
                },
            );
            const {label: svc} = stubServices({contextWindow: 128_000});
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
            expect(mockResolvePromptTokensWithBackfill).toHaveBeenCalledTimes(1);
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
                Promise.resolve({
                    tokenCount: 99_300,
                    estimated: false,
                    counterKind: 'glm',
                    source: 'local',
                }),
            );
            const {label: svc, upgrade} = stubServices({contextWindow: 128_000});
            const upgrades: string[] = [];
            const first = await loadResilientOrThrow(
                svc,
                {projectId: 'p', sessionId: 's-cancel'},
                l => upgrades.push(l),
            );
            expect(first).toBe('gpt ≈ 30k / 128k (23%)');
            // 延迟窗口内：升级还挂着（只有首帧那一次 resolve）。
            // （Part D 起窗口=800ms，1000 会越窗——改引常量半窗。）
            await jest.advanceTimersByTimeAsync(
                Math.floor(PRECISE_UPGRADE_START_DELAY_MS / 2),
            );
            expect(mockResolvePromptTokensWithBackfill).toHaveBeenCalledTimes(1);

            // 收口（换会话 / 卸载时 service 的正式出口）。
            upgrade.cancelDelay('s-cancel');

            // 同会话再次刷新并越窗：第二轮升级确实发生——计数从 2 次（两次首帧）
            // 走到 3 次（+ 一轮精确），回调拿到精确标签。
            const second = await loadResilientOrThrow(
                svc,
                {projectId: 'p', sessionId: 's-cancel'},
                l => upgrades.push(l),
            );
            expect(second).toBe('gpt ≈ 30k / 128k (23%)');
            expect(mockResolvePromptTokensWithBackfill).toHaveBeenCalledTimes(2);
            await jest.advanceTimersByTimeAsync(PRECISE_UPGRADE_START_DELAY_MS);
            expect(upgrades).toEqual(['glm = 99.3k / 128k (78%)']);
            expect(mockResolvePromptTokensWithBackfill).toHaveBeenCalledTimes(3);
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
        mockBuildSessionPromptInput.mockResolvedValue({ok: true, value: {
            definition: {model: 'zai/glm-4.6'},
            layout: {persist: [], dynamic: []},
            ctx: {workplaceDisplay: '', messages: []},
        }});
        mockResolveTokenCounterModeForModel.mockResolvedValue('glm');
        // 精确轮（无 preferEstimate 的那次）挂起，直到取消落地才以取消错收场——
        // 复刻真链路：cancelSessionCounts 能力槽下发 → Kotlin 检查点命中 → reject →
        // 桥翻成 core TokenCountCancelledError 上抛。
        let cancelled = false;
        let rejectInFlight: ((reason?: unknown) => void) | null = null;
        mockResolvePromptTokensWithBackfill.mockImplementation(
            (_sid: string, _params: unknown, options?: unknown) => {
                const preferEstimate = (
                    options as {preferEstimate?: boolean} | undefined
                )?.preferEstimate;
                if (preferEstimate === true) {
                    return Promise.resolve({
                        tokenCount: 30_000,
                        estimated: true,
                        counterKind: 'heuristic',
                        source: 'local',
                    });
                }
                if (cancelled) {
                    return Promise.resolve({
                        tokenCount: 99_300,
                        estimated: false,
                        counterKind: 'glm',
                        source: 'local',
                    });
                }
                return new Promise((_res, rej) => {
                    rejectInFlight = rej;
                });
            },
        );

        const {label: svc, upgrade} = stubServices({contextWindow: 128_000});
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
            expect(mockResolvePromptTokensWithBackfill).toHaveBeenCalledTimes(2);

            // hook 侧正式出口（换会话 / 卸载）：向注册中心能力槽下发取消。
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

    it('T-TC5 取消收口：resolve 段抛取消错时走 bail 同款收口（空串、无 [chat] prompt token warn）', async () => {
        mockBuildSessionPromptInput.mockResolvedValue({ok: true, value: {
            definition: {model: 'zai/glm-4.6'},
            layout: {persist: [], dynamic: []},
            ctx: {workplaceDisplay: '', messages: []},
        }});
        mockResolveTokenCounterModeForModel.mockResolvedValue('glm');

        const {label: svc, deps} = stubServices({contextWindow: 128_000});
        const upgrades: string[] = [];
        const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
        try {
            // 单发读数轮：resolve 段直接抛取消错 → 收成空串哨兵，不回落 fallback。
            mockResolvePromptTokensWithBackfill.mockRejectedValue(
                new TokenCountCancelledError(),
            );
            const label = await loadLabelOrThrow(svc, {
                projectId: 'p',
                sessionId: 's-cancel-label',
            });
            expect(label).toBe('');
            // 没有回落重算（重算一遍恰是取消白做的原因）。
            expect(deps.tokenCounters.forFamily).not.toHaveBeenCalled();

            // 两阶段轮：升级轮的取消同样被 resolve 段 catch 收口 —— 不回调，且
            // PreciseUpgrade.run 的 catch（:386）一行都没碰，故无失败 warn。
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

    it('run 在途抑制：abortRegistry.has 为真时跳过精确升级，run 结束后的刷新补上（2026-09-30 停止失灵病灶）', async () => {
        mockBuildSessionPromptInput.mockResolvedValue({ok: true, value: {
            definition: {model: 'zai/glm-4.6'},
            layout: {persist: [], dynamic: []},
            ctx: {workplaceDisplay: '', messages: []},
        }});
        mockResolveTokenCounterModeForModel.mockResolvedValue('glm');
        mockResolvePromptTokensWithBackfill.mockImplementation(
            (_sid: string, _params: unknown, options?: unknown) => {
                const preferEstimate = (
                    options as {preferEstimate?: boolean} | undefined
                )?.preferEstimate;
                if (preferEstimate === true) {
                    return Promise.resolve({
                        tokenCount: 30_000,
                        estimated: true,
                        counterKind: 'heuristic',
                        source: 'local',
                    });
                }
                return Promise.resolve({
                    tokenCount: 99_300,
                    estimated: false,
                    counterKind: 'glm',
                    source: 'local',
                });
            },
        );

        // run 在途（abortRegistry.has === true）：发送链正在前奏里跑
        let runInFlight = true;
        const {label: svc, deps} = stubServices({contextWindow: 128_000});
        (deps.abortRegistry.has as jest.Mock).mockImplementation(
            () => runInFlight,
        );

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
        // 升级不得启动：只有首帧那一次 resolve，也不进补跑槽（整串装配 + 原生
        // 计数与发送链共享 JS 线程与 SQLite 连接，正是把前奏拖到 11s 的竞争源）
        expect(upgrades).toEqual([]);
        expect(mockResolvePromptTokensWithBackfill).toHaveBeenCalledTimes(1);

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

    it('build 中途弃权（2026-09-30 回滚竞态）：shouldBail 命中返回空串哨兵，不走 fallback、不排升级轮', async () => {
        // 场景还原：回滚触发的刷新在 run 注册前起跑，build 途中 run 起步——
        // 分段 bail 弃权（error-matrix-final R3：沿 null 哨兵返回值到达），读口须按
        // 「保留旧标签」收场（空串），绝不能落进 fallback（那会再算一遍，恰是要避免的竞争）。
        mockBuildSessionPromptInput.mockResolvedValueOnce({ok: true, value: null});
        mockResolveTokenCounterModeForModel.mockResolvedValue('glm');

        const {label: svc, deps} = stubServices({contextWindow: 128_000});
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
        // 弃权即止：resolve 与 fallback 计数都不发生，升级回调不触发。
        expect(mockResolvePromptTokensWithBackfill).not.toHaveBeenCalled();
        expect(deps.tokenCounters.forFamily).not.toHaveBeenCalled();
        await new Promise(resolve => setImmediate(resolve));
        await new Promise(resolve => setImmediate(resolve));
        expect(upgrades).toEqual([]);
    });

    it('build/resolve 边界弃权（r3-chip-1）：build 返回后翻真 → 空串哨兵，getSessionAgentConfig 未被调', async () => {
        // build 段的分段 bail 只管得到 build 段内部；最后一段 bail 到 resolve 派发
        // 之间还夹着 getSessionAgentConfig / resolveSavedModelId / 计数模式解析三次
        // IO，run 起步的窗口正落在这里——没有这道检查点就等于「进得去停不下」。
        mockBuildSessionPromptInput.mockResolvedValue({ok: true, value: {
            definition: {model: 'zai/glm-4.6'},
            layout: {persist: [], dynamic: []},
            ctx: {workplaceDisplay: '', messages: []},
        }});

        let bailed = false;
        const {label: svc, deps} = stubServices({contextWindow: 128_000});
        const upgrades: string[] = [];
        const label = await loadResilientOrThrow(
            svc,
            {projectId: 'p', sessionId: 's-boundary-bail'},
            l => {
                upgrades.push(l);
            },
            {
                // build 已返回后才翻真：build 自己那些分段检查点都放行了。
                shouldBail: () => {
                    bailed = true;
                    return true;
                },
            },
        );

        expect(bailed).toBe(true);
        expect(label).toBe('');
        expect(deps.sessions.getSessionAgentConfig).not.toHaveBeenCalled();
        // 弃权即止：resolve 与 fallback 计数都不发生，后台升级轮不排。
        expect(mockResolvePromptTokensWithBackfill).not.toHaveBeenCalled();
        expect(deps.tokenCounters.forFamily).not.toHaveBeenCalled();
        await new Promise(resolve => setImmediate(resolve));
        await new Promise(resolve => setImmediate(resolve));
        expect(upgrades).toEqual([]);
    });

    it('resolve 段弃权不逃逸（r3-chip-1）：Outcome replaced → 空串哨兵，绝不走 fallback', async () => {
        // 弃权若不走 null 哨兵返回值（error-matrix-final R3），就会一路逃到
        // PreciseUpgrade.start 的 catch / 外层 rejection —— 表现为 unhandled
        // rejection，且首帧回落成「重算一遍」的 fallback（恰是要消灭的竞争）。
        mockBuildSessionPromptInput.mockResolvedValue({ok: true, value: {
            definition: {model: 'zai/glm-4.6'},
            layout: {persist: [], dynamic: []},
            ctx: {workplaceDisplay: '', messages: []},
        }});
        mockResolveTokenCounterModeForModel.mockResolvedValue('glm');
        // 错误通道迁移二期：core 读口不再抛弃权哨兵，改沿 Outcome.cancelled/replaced
        // 返回；service 收成空串哨兵的语义不变。
        mockResolvePromptTokensWithBackfill.mockResolvedValue({kind: 'replaced'});

        const {label: svc, deps} = stubServices({contextWindow: 128_000});
        (deps.messages.listBySession as jest.Mock).mockResolvedValue({
            kind: 'completed',
            value: [
                {
                    role: 'user',
                    content: {blocks: [{type: 'text', text: 'hello'}]},
                    hidden: false,
                },
            ],
        });

        const upgrades: string[] = [];
        const label = await loadResilientOrThrow(
            svc,
            {projectId: 'p', sessionId: 's-resolve-bail'},
            l => {
                upgrades.push(l);
            },
        );

        expect(label).toBe('');
        // fallback 的标志动作一个都没发生（listBySession 拉全量 + 折算计数）。
        expect(deps.messages.listBySession).not.toHaveBeenCalled();
        expect(deps.tokenCounters.forFamily).not.toHaveBeenCalled();
        await new Promise(resolve => setImmediate(resolve));
        await new Promise(resolve => setImmediate(resolve));
        expect(upgrades).toEqual([]);
    });

    it('shouldBail 透传到 resolve 读口（r3-chip-1）：不在调用点时 options 不带该键', async () => {
        mockBuildSessionPromptInput.mockResolvedValue({ok: true, value: {
            definition: {model: 'openai/gpt-4o'},
            layout: {persist: [], dynamic: []},
            ctx: {workplaceDisplay: '', messages: []},
        }});
        mockResolveTokenCounterModeForModel.mockResolvedValue('auto');
        mockResolvePromptTokensWithBackfill.mockResolvedValue({
            tokenCount: 24_000,
            estimated: false,
            counterKind: 'tiktoken',
            source: 'local',
        });

        // ① 传了 shouldBail → 透传到第 3 参 options（core 读口的弃权观察点由此生效）。
        const shouldBail = () => false;
        await loadResilientOrThrow(
            stubServices({contextWindow: 128_000}).label,
            {projectId: 'p', sessionId: 's-bail-passthrough'},
            undefined,
            {shouldBail},
        );
        // 错误通道迁移二期后 service 传的是包装判据（false → null / true → replaced），
        // 断言行为等价而非函数同一性。
        const passthrough = (
            mockResolvePromptTokensWithBackfill.mock.calls[0]![2] as {
                shouldBail: () => unknown;
            }
        ).shouldBail;
        expect(passthrough()).toBeNull();

        // ② 不传 → options 仍带 shouldBail 键（包装判据恒 null，与不传同义）；
        // core 缺省「恒不弃权」，既有调用面零影响。
        mockResolvePromptTokensWithBackfill.mockClear();
        await loadLabelOrThrow(stubServices().label, {
            projectId: 'p',
            sessionId: 's-bail-absent',
        });
        // 二期后 options 恒带 shouldBail（无判据时包装为恒 null）。
        expect(mockResolvePromptTokensWithBackfill.mock.calls[0]![2]).toEqual({
            sessionKkv: expect.objectContaining({get: expect.any(Function)}),
            shouldBail: expect.any(Function),
        });
    });

    it('两阶段：api 命中即精确，不触发后台升级', async () => {
        mockBuildSessionPromptInput.mockResolvedValue({ok: true, value: {
            definition: {model: 'openai/gpt-4o'},
            layout: {persist: [], dynamic: []},
            ctx: {workplaceDisplay: '', messages: []},
        }});
        mockResolveTokenCounterModeForModel.mockResolvedValue('auto');
        mockResolvePromptTokensWithBackfill.mockResolvedValue({
            tokenCount: 50_000,
            estimated: false,
            counterKind: 'api',
            source: 'api',
        });

        const {label: svc} = stubServices({contextWindow: 128_000});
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
        expect(mockResolvePromptTokensWithBackfill).toHaveBeenCalledTimes(1);
    });

    /** 两阶段用例的公共 mock：首帧估算、完整口径按 fabricate 产出。 */
    function mockTwoPhaseResolve(
        fabricate: () => Promise<{
            tokenCount: number;
            estimated: boolean;
            counterKind: string;
            source: 'local';
        }>,
    ): void {
        mockBuildSessionPromptInput.mockResolvedValue({ok: true, value: {
            definition: {model: 'zai/glm-4.6'},
            layout: {persist: [], dynamic: []},
            ctx: {workplaceDisplay: '', messages: []},
        }});
        mockResolveTokenCounterModeForModel.mockResolvedValue('glm');
        mockResolvePromptTokensWithBackfill.mockImplementation(
            (_sid: string, _params: unknown, options?: unknown) => {
                const preferEstimate = (
                    options as {preferEstimate?: boolean} | undefined
                )?.preferEstimate;
                if (preferEstimate === true) {
                    return Promise.resolve({
                        tokenCount: 30_000,
                        estimated: true,
                        counterKind: 'heuristic',
                        source: 'local',
                    });
                }
                return fabricate();
            },
        );
    }

    it('两阶段边界①：升级在途时的刷新不并发堆叠，但落定后按最新首帧补跑一轮', async () => {
        const releaseQueue: Array<() => void> = [];
        mockTwoPhaseResolve(
            () =>
                new Promise(resolve => {
                    releaseQueue.push(() =>
                        resolve({
                            tokenCount: 99_300,
                            estimated: false,
                            counterKind: 'glm',
                            source: 'local',
                        }),
                    );
                }),
        );

        const {label: svc} = stubServices({contextWindow: 128_000});
        const upgrades: string[] = [];
        await loadResilientOrThrow(
            svc,
            {projectId: 'p', sessionId: 's-inflight'},
            l => upgrades.push(l),
        );
        // 升级在途（第一轮尚未放行）时再次刷新：首帧照出估算，后台轮被 inflight
        // 去重——此时 3 次 resolve（两首帧 + 一轮升级），不堆叠并发计数。
        const second = await loadResilientOrThrow(
            svc,
            {projectId: 'p', sessionId: 's-inflight'},
            l => upgrades.push(l),
        );
        expect(second).toBe('gpt ≈ 30k / 128k (23%)');
        expect(mockResolvePromptTokensWithBackfill).toHaveBeenCalledTimes(3);

        // 放行第一轮：第二次刷新已推进新鲜度代数 → 陈旧结果被闸丢弃（不回调）。
        releaseQueue[0]!();
        await new Promise(resolve => setImmediate(resolve));
        await new Promise(resolve => setImmediate(resolve));
        expect(upgrades).toEqual([]);
        // 但丢弃不是终点：补跑槽里排着第二次刷新的升级请求，立刻按它重跑一轮
        // （第 4 次 resolve）——这正是「手动压缩后 chip 永停 gpt ≈」的修复点。
        expect(mockResolvePromptTokensWithBackfill).toHaveBeenCalledTimes(4);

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
                        resolve({
                            tokenCount: 99_300,
                            estimated: false,
                            counterKind: 'glm',
                            source: 'local',
                        }),
                    );
                }),
        );

        const {label: svc} = stubServices({contextWindow: 128_000});
        const upgrades: string[] = [];
        for (let i = 0; i < 3; i++) {
            await loadResilientOrThrow(
                svc,
                {projectId: 'p', sessionId: 's-coalesce'},
                l => upgrades.push(l),
            );
        }
        // 3 次首帧 + 1 轮在途 = 4 次 resolve（后两次刷新只排队、不各起一轮）。
        expect(mockResolvePromptTokensWithBackfill).toHaveBeenCalledTimes(4);

        releaseQueue[0]!();
        await new Promise(resolve => setImmediate(resolve));
        await new Promise(resolve => setImmediate(resolve));
        // 在途轮被闸丢弃；补跑只有一轮（最新一次请求），不是两轮。
        expect(mockResolvePromptTokensWithBackfill).toHaveBeenCalledTimes(5);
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
            return Promise.resolve({
                tokenCount: 99_300,
                estimated: false,
                counterKind: 'glm',
                source: 'local',
            });
        });

        const {label: svc} = stubServices({contextWindow: 128_000});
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
        // 精确标签不得落 UI（否则 chip 长期显示旧家族记号）。
        let family: 'glm' | 'tiktoken' = 'glm';
        const releaseQueue: Array<() => void> = [];
        mockBuildSessionPromptInput.mockImplementation(() => ({
            ok: true,
            value: {
                definition: {model: family === 'glm' ? 'zai/glm-4.6' : 'openai/gpt-4o'},
                layout: {persist: [], dynamic: []},
                ctx: {workplaceDisplay: '', messages: []},
            },
        }));
        mockResolveTokenCounterModeForModel.mockImplementation(() =>
            Promise.resolve(family),
        );
        mockResolvePromptTokensWithBackfill.mockImplementation(
            (_sid: string, _params: unknown, options?: unknown) => {
                const preferEstimate = (
                    options as {preferEstimate?: boolean} | undefined
                )?.preferEstimate;
                if (preferEstimate === true) {
                    return Promise.resolve({
                        tokenCount: 30_000,
                        estimated: true,
                        counterKind: 'heuristic',
                        source: 'local',
                    });
                }
                const familyAtCall = family;
                return new Promise(resolve => {
                    releaseQueue.push(() =>
                        resolve(
                            familyAtCall === 'glm'
                                ? {
                                        tokenCount: 99_300,
                                        estimated: false,
                                        counterKind: 'glm',
                                        source: 'local',
                                    }
                                : {
                                        tokenCount: 24_000,
                                        estimated: false,
                                        counterKind: 'tiktoken',
                                        source: 'local',
                                    },
                        ),
                    );
                });
            },
        );

        const {label: svc} = stubServices({contextWindow: 128_000});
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
