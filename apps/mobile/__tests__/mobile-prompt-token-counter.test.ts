/**
 * tokenizer-driver-rn 家族计数器测试（原 NMTP RN 驱动入口测试，tokenizer-convergence
 * 起计数入口收敛为「每家族一个实现类，经 TokenizerRnRegister 注册进 core 的
 * TokenizerFamilyRegistry」；本套件经 register + forFamily 构造被测实例，同时
 * 钉住注册中心装配与家族路由）。
 *
 * 套件住 apps/mobile（RN jest 环境现成：react-native mock + core dist 映射齐备；
 * rn 驱动包无 jest 基建，迁移成本大于收益——见台账）。
 */
const mockCountPrompt = jest.fn();
const mockCountPromptCancelable = jest.fn();
const mockCancelCount = jest.fn();

const nativeBridgeState = {
    available: true,
};

jest.mock('react-native', () => ({
    Platform: {OS: 'android'},
    NativeModules: {
        NovelMasterTokenizer: {
            countPrompt: (...args: unknown[]) => mockCountPrompt(...args),
            // 取消链路（tokenizer-native-cancel）新方法：四参可取消计数 + 无 Promise
            // 的取消指令下发。既有 countPrompt 一行不动（RN 0.85 双路径 arity 硬校验）。
            countPromptCancelable: (...args: unknown[]) =>
                mockCountPromptCancelable(...args),
            cancelCount: (...args: unknown[]) => mockCancelCount(...args),
        },
    },
}));

jest.mock('@novel-master/tokenizer-driver-rn/android-native-bridge', () => {
    const actual = jest.requireActual(
        '@novel-master/tokenizer-driver-rn/android-native-bridge',
    );
    return {
        ...actual,
        AndroidNativeBridge: {
            ...actual.AndroidNativeBridge,
            isTokenizerAvailable: () => nativeBridgeState.available,
            // countPrompt 用**真实实现**：Kotlin 契约变更（fa Step 4）后原生失败一律
            // promise.reject，本文件靠真实桥现成的 catch→null 分支承接 reject、断言
            // JS 侧兜底路径；底层调用经 react-native mock 落到 mockCountPrompt
            // （三参同序，与既有断言兼容）。
        },
    };
});

// 兜底路径（原生不可用 / heuristic 家族 / 未知家族回落）走驱动自己的 cl100k
// 编码表。这里给一份**真 ranks**：「原生不可用时的读数到底有多大」正是要钉住的
// 东西，用真表才量得出「远大于折算」这个差距（用 mock 假表量出来的倍数没有意义）。
const {Tiktoken} = require('js-tiktoken/lite');
const cl100kRanksModule = require('js-tiktoken/ranks/cl100k_base');
const realCl100k = new Tiktoken(cl100kRanksModule.default ?? cl100kRanksModule);
const cl100kCount = (text: string): number => realCl100k.encode(text).length;

import {createPromptUsage} from '@novel-master/core/factory';
import {TokenCountCancelledError, type TokenCounter} from '@novel-master/core/driver/nmtp';
import {ChunkSplitter, promptWholeCache, tokenChunkCache, TokenChunkCache} from '../test-utils/core-shim';
import type {TokenizerFamily} from '@novel-master/core/driver/nmtp';
import type {TokenizerOverride} from '@novel-master/core/model/tokenizer';
import {TokenizerFamilyRegistry} from '@novel-master/core/driver/nmtp';
import {AndroidNativeBridge, TokenizerRnRegister, Encoding, EncodingCache} from '@novel-master/tokenizer-driver-rn';

/** token 用量读口服务单例（六读口零件不再从出口转出；countPromptLlmInput 逐字转调 PromptLlmInputCount.count）。 */
const promptUsage = createPromptUsage();

/** 块键求值（L2 局部性断言用）：ChunkSplitter 切块后逐块 chunkHash16。 */
function chunkHashes(text: string): string[] {
    return ChunkSplitter.splitText(text).map(chunk => TokenChunkCache.chunkHash16(chunk));
}

/** 中文正文（100 字符；折算会低估约 2 倍）。 */
const ZH_TEXT =
    '夜色如水，林间小径上落满了枯叶，风一吹便沙沙作响。她停下脚步，抬头望向灯火。';

// 装配（幂等 mount）：把七家族工厂 + driverName + 取消能力槽挂进 core 注册中心
// 单例——后续用例经 forFamily 构造被测实例，与生产（connection.ts）同一条装配路。
TokenizerRnRegister.register();

/** 经 register + forFamily 构造家族计数器（模型上下文按需带 sessionId）。 */
function familyCounter(family: TokenizerFamily, vendorModelId: string, override: TokenizerOverride = 'auto', sessionId?: string): TokenCounter {
    const counter = TokenizerFamilyRegistry.forFamily(family, {
        model: {vendorModelId, tokenizerOverride: override, ...(sessionId != null ? {sessionId} : {})},
    });
    if (counter == null) {
        throw new Error(`family not registered: ${family}`);
    }
    return counter;
}

/** 读数断言面按裸值取：Result err 直接炸出。 */
async function countOk(params: {
    savedModelId: string;
    sessionId?: string;
    tokenizerOverride?: TokenizerOverride;
}) {
    const counted = await promptUsage.countPromptLlmInput({
        layout: {persist: [], dynamic: []},
        ctx: {workplaceDisplay: '', messages: []},
        registry: TokenizerFamilyRegistry,
        ...params,
    });
    if (!counted.ok) throw counted.error;
    return counted.value;
}

describe('tokenizer-driver-rn 家族注册（TokenizerRnRegister → TokenizerFamilyRegistry）', () => {
    it('七家族全注册 + driverName "rn"（T-T3 装配面；取消能力槽 relay 由 T-TC3 用例锁）', () => {
        // registeredFamilies 观测口已删（生产零消费，nm-style DEAD）；装配完整性
        // 改走 forFamily 探测：未注册返回 null、已注册返回构造实例（纯内存绑定）。
        for (const family of ['claude', 'deepseek', 'gemma', 'glm', 'heuristic', 'qwen2', 'tiktoken'] as const) {
            expect(TokenizerFamilyRegistry.forFamily(family, {model: {vendorModelId: 'openai/gpt-4o', tokenizerOverride: 'auto'}})).not.toBeNull();
        }
        expect(TokenizerFamilyRegistry.driverName).toBe('rn');
        expect(TokenizerFamilyRegistry.cancelSessionCounts).toBeDefined();
    });
});

describe('tokenizer-driver-rn 家族计数器（native 路由 / WEB 家族）', () => {
    beforeEach(() => {
        mockCountPrompt.mockReset();
        mockCountPromptCancelable.mockReset();
        mockCancelCount.mockReset();
        nativeBridgeState.available = true;
    });

    afterEach(() => {
        // 编码表单例是模块级缓存：故障注入用例改了构造器，必须还原，
        // 否则会把「构造失败不再重试」的 null 缓存漏给后续用例。
        EncodingCache.__setFactoryForTests(null);
        EncodingCache.__resetForTests();
    });

    it('calls native bridge for claude family', async () => {
        mockCountPrompt.mockResolvedValue({
            tokenCount: 42,
            counterKind: 'claude',
            estimated: false,
        });

        const reading = await familyCounter('claude', 'anthropic/claude-3-5-sonnet').countText('system prompt body');

        expect(mockCountPrompt).toHaveBeenCalledWith(
            'system prompt body',
            'claude',
            'anthropic/claude-3-5-sonnet',
        );
        // 缺 sessionId 的轮走**旧三参**（二分口径，spec r2-P0）：既有的
        // toHaveBeenCalledWith 三参形态本身就是「恰好三个实参」的强断言，
        // 这里再补一条「新方法零调用」，把「现状行为不变」钉死。
        expect(mockCountPromptCancelable).not.toHaveBeenCalled();
        expect(reading).toEqual({tokenCount: 42, estimated: false});
    });

    it('calls native bridge for gemma family (gemini model id)', async () => {
        mockCountPrompt.mockResolvedValue({
            tokenCount: 8,
            counterKind: 'gemma',
            estimated: false,
        });

        const reading = await familyCounter('gemma', 'gemini-2.0-flash').countText('You are helpful.\n\nuser: Hello');

        expect(mockCountPrompt).toHaveBeenCalledWith(
            'You are helpful.\n\nuser: Hello',
            'gemma',
            'gemini-2.0-flash',
        );
        expect(reading.estimated).toBe(false);
        expect(reading.tokenCount).toBe(8);
    });

    it('原生不可用时改走 cl100k 真分词器（不再折算），读数恒近似档', async () => {
        nativeBridgeState.available = false;

        const reading = await familyCounter('claude', 'claude-3-5-sonnet').countText('abcdefghij');

        expect(mockCountPrompt).not.toHaveBeenCalled();
        expect(reading).toEqual({tokenCount: cl100kCount('abcdefghij'), estimated: true});
        // estimated:true = 上层不会把 cl100k 近似当家族精确读数（manager 归一后
        // counterKind="heuristic"、压缩阈值照乘 0.85）。
    });

    it('对照：原生不可用时中文读数远大于字符折算（钉住 cl100k 兜底真的生效）', async () => {
        nativeBridgeState.available = false;

        const reading = await familyCounter('claude', 'claude-3-5-sonnet').countText(ZH_TEXT);

        const fold = Math.ceil(ZH_TEXT.length / 3.35);
        // 折算对中文低估 82%~84%：cl100k 约 1.64 token/字符（≈0.61 字符/token），
        // 真值应是折算的 2 倍上下。1.5× 是保守下界，真值若与折算持平就说明兜底
        // 没生效。
        expect(reading.tokenCount).toBeGreaterThan(fold * 1.5);
        expect(reading.tokenCount).toBe(cl100kCount(ZH_TEXT));
        expect(reading.estimated).toBe(true);
    });

    it('原生桥 reject（Kotlin 新契约）：JS 桥 catch→null 承接，走 cl100k 兜底报近似档', async () => {
        // fa Step 4 后 Kotlin 失败一律 promise.reject（不再 resolve 折算值）；
        // JS 侧由桥现成的 catch→null 分支承接，落兜底计数（T-FA5）。
        mockCountPrompt.mockRejectedValue(new Error('TOKENIZER_COUNT_FAILED'));

        const reading = await familyCounter('gemma', 'gemini-2.0-flash').countText('short prompt');

        expect(reading).toEqual({tokenCount: cl100kCount('short prompt'), estimated: true});
    });

    it('家族词表原生失败 → 原生 cl100k 近似（不落 JS 兜底）', async () => {
        // 2026-11-06 兜底路由：家族构造失败时先过桥一次 tiktoken/cl100k_base，
        // 算力留在原生 executor 上（真机 107K 字符 7.9s → 757ms）。N 故意取与
        // cl100kCount 不同的值——读数等于 N 才证明它来自原生第二次过桥，而不是
        // JS 侧那条同样算 cl100k、结果却分不清的兜底路径。
        const nativeApprox = cl100kCount('short prompt') + 7;
        mockCountPrompt
            .mockRejectedValueOnce(new Error('TOKENIZER_COUNT_FAILED'))
            .mockResolvedValueOnce({tokenCount: nativeApprox, counterKind: 'tiktoken', estimated: false});

        // 不带 sessionId：带了会走 countPromptCancelable，mockCountPrompt 恒 0。
        const reading = await familyCounter('gemma', 'gemini-2.0-flash').countText('short prompt');

        expect(reading).toEqual({tokenCount: nativeApprox, estimated: true});
        expect(mockCountPrompt).toHaveBeenCalledTimes(2);
        expect(mockCountPrompt).toHaveBeenLastCalledWith(
            'short prompt',
            'tiktoken',
            'cl100k_base',
        );
    });

    it('编码表建不起来时降级到字符折算，且失败不重试（缓存 null）', async () => {
        let attempts = 0;
        EncodingCache.__setFactoryForTests(() => {
            attempts += 1;
            throw new Error('ranks unavailable');
        });
        EncodingCache.__resetForTests();
        const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});

        try {
            const first = await familyCounter('claude', 'claude-3-5-sonnet').countText('abcdefghij');
            const second = await familyCounter('claude', 'claude-3-5-sonnet').countText('abcdefghij');

            const fold = Math.ceil(10 / 3.35);
            expect(first).toEqual({tokenCount: fold, estimated: true});
            expect(second).toEqual(first);
            // 「构造失败缓存 null 且不重试」是刻意的降级：同进程内反复重试同一条
            // 必然失败的构造只是白烧 CPU。若这条红了，说明失败被重试了。
            expect(attempts).toBe(1);
        } finally {
            warnSpy.mockRestore();
        }
    });

    it('字符折算仅剩最后一降级：3.35 口径本身不变（编码表建不起来时才用）', async () => {
        EncodingCache.__setFactoryForTests(() => null as never);
        EncodingCache.__resetForTests();
        try {
            const reading = await familyCounter('heuristic', 'local/any').countText('abcdefghij');
            expect(reading.tokenCount).toBe(Math.ceil(10 / 3.35));
            expect(reading.estimated).toBe(true);
        } finally {
            EncodingCache.__setFactoryForTests(null);
            EncodingCache.__resetForTests();
        }
    });

    it('heuristic 家族原生优先：桥 null 落 JS cl100k 兜底（无折算落点）', async () => {
        // 原生优先（token-count-perf-r2 Part C）：mock 未设返回值 = 桥 null → 落 JS
        // 分块兜底（既有口径）。
        const reading = await familyCounter('heuristic', 'local/any').countText(ZH_TEXT);

        expect(reading).toEqual({tokenCount: cl100kCount(ZH_TEXT), estimated: true});
        // 试过原生（cl100k_base 槽），失败才落的 JS。
        expect(mockCountPrompt).toHaveBeenCalledWith(ZH_TEXT, 'tiktoken', 'cl100k_base');
    });

    it('heuristic 原生成功（Part C）：读数=原生直编码、恒近似档（换算力不换口径）', async () => {
        mockCountPrompt.mockResolvedValue({
            tokenCount: 123,
            counterKind: 'tiktoken',
            estimated: false,
        });

        const reading = await familyCounter('heuristic', 'local/any').countText(ZH_TEXT);
        // 不加 overhead（兜底口径是裸文本近似，非 OpenAI 消息包装）；estimated
        // 恒 true——对未知家族这依然是近似读数，压缩阈值 0.85 系数照吃。
        expect(reading).toEqual({tokenCount: 123, estimated: true});
    });
});

describe('tokenizer-driver-rn tiktoken 家族（native-first 三层回退 / cr-tok-1）', () => {
    beforeEach(() => {
        mockCountPrompt.mockReset();
        mockCountPromptCancelable.mockReset();
        mockCancelCount.mockReset();
        nativeBridgeState.available = true;
    });

    afterEach(() => {
        EncodingCache.__setFactoryForTests(null);
        EncodingCache.__resetForTests();
    });

    it('GPT 家族 o200k 表域：原生优先过桥（vendorModelId 槽=编码名），桥回 null 落 js 档同口径真值', async () => {
        // 原生优先（token-count-perf-r2）：tiktoken 家族先过桥，第三参（vendorModelId
        // 槽）承载 JS 已解析的**编码名**——Kotlin 侧 family=="tiktoken" 时据此选词表。
        // mock 未设返回值 = 桥 resolve undefined → 驱动按「原生无结果」落回 js 档
        // （三层回退链：原生 → js-tiktoken → 其内部 cl100k 兜底）。
        // vendor 前缀形态（openai/gpt-4o）：直查不认识 → 走 core 映射第二跳 → o200k。
        const en = await familyCounter('tiktoken', 'openai/gpt-4o').countText('system prompt for gpt');
        expect(mockCountPrompt).toHaveBeenCalledTimes(1);
        expect(mockCountPrompt).toHaveBeenCalledWith(
            'system prompt for gpt',
            'tiktoken',
            'o200k_base',
        );
        expect(en).toEqual({tokenCount: 12, estimated: false});

        // 中文双字节同表复核。期望值来源：node 精确档（WASM tiktoken o200k 表 +
        // 同一段 core countOpenAiStyleMessages）在 worktree 现跑取得——同算法同表，
        // 容差 0（T-FA6 对拍口径）。
        const zh = await familyCounter('tiktoken', 'openai/gpt-4o').countText(ZH_TEXT);
        expect(zh).toEqual({tokenCount: 47, estimated: false});
    });

    it('GPT 原生成功：count = 原生直编码 + JS 补 overhead（T-G3/T-G7）', async () => {
        mockCountPrompt.mockResolvedValue({
            // Kotlin 直编码整串的裸计数（对拍门 T-G2 已证与 js 裸 encode 同值域）。
            tokenCount: 99,
            counterKind: 'tiktoken',
            estimated: false,
        });

        const reading = await familyCounter('tiktoken', 'openai/gpt-4o').countText('system prompt for gpt');
        // overhead（非 0301 公式）= 3 (perMessage) + encode('system') + 3 (尾部)：
        // 与 js 档同一 core countOpenAiStyleMessages 空串口径——公式
        // 单源保持在 TS，Kotlin 不复刻（真表 encode('system')=1，故 7）。
        expect(reading).toEqual({tokenCount: 99 + 7, estimated: false});
        expect(mockCountPrompt).toHaveBeenCalledWith(
            'system prompt for gpt',
            'tiktoken',
            'o200k_base',
        );
    });

    it('GPT 家族 cl100k 表域（裸模型名直查命中）：同口径真值；连续两次计数第二次不炸（无 free）', async () => {
        // 裸标准 id（gpt-4）直查即命中 cl100k，不走映射第二跳。期望值同上：node
        // 精确档现跑（WASM cl100k 表 + core countOpenAiStyleMessages）。
        const first = await familyCounter('tiktoken', 'gpt-4').countText(ZH_TEXT);
        expect(first).toEqual({tokenCount: 63, estimated: false});

        // 无 free 行为锁定（T-FA6）：编码表是共享单例，连续两次计数第二次必须复用
        // 同一句柄且仍报精确档。真 js-tiktoken 句柄**没有** free 方法——若实现误调
        // free 会 TypeError 落进 catch 变近似档；断言第二次仍同值即钉住「绝不 free」。
        const second = await familyCounter('tiktoken', 'gpt-4').countText(ZH_TEXT);
        expect(second).toEqual(first);
        expect(second.estimated).toBe(false);
    });

    it('gpt 档原生失败（非取消 reject）→ 落 js 档读数不变（cr2-B-08①）', async () => {
        // 真实桥对非取消错误 catch→null（cr 评审确认：原生路径的 catch
        // 非取消分支是不可达防御），本用例钉住「桥失败→三层回退链落 js 档」的
        // 端到端行为——读数与纯 js 档逐字节一致。
        mockCountPrompt.mockRejectedValue(new Error('TOKENIZER_COUNT_FAILED'));

        const reading = await familyCounter('tiktoken', 'openai/gpt-4o').countText('system prompt for gpt');
        expect(reading).toEqual({tokenCount: 12, estimated: false});
        expect(mockCountPrompt).toHaveBeenCalledTimes(1);
    });

    it('gpt 档 JS 编码表建不起来 → 放弃原生路线落字符折算（cr2-B-08④/B-10）', async () => {
        // overhead 公式需要真表（公式单源在 TS）——表建不起来时即便原生词表在
        // 包里也进不去精确档：原生→null，js 档同样建不起表→折算。
        EncodingCache.__setFactoryForTests(() => null as never);
        try {
            const reading = await familyCounter('tiktoken', 'openai/gpt-4o').countText(ZH_TEXT);
            expect(reading).toEqual({
                tokenCount: Math.ceil(ZH_TEXT.length / 3.35),
                estimated: true,
            });
            // 原生路线确实被放弃（桥零调用）。
            expect(mockCountPrompt).not.toHaveBeenCalled();
            expect(mockCountPromptCancelable).not.toHaveBeenCalled();
        } finally {
            EncodingCache.__setFactoryForTests(null);
            EncodingCache.__resetForTests();
        }
    });

    it('p50k 域出界：走 cl100k 兜底报近似档（边界声明，不冒充精确）', async () => {
        // 真 p50k 域代表是 text-davinci-003（completion 系，tiktoken 官方映射
        // p50k_base）。注意 gpt-3.5-turbo-0301 **不是** p50k——官方映射里 chat 系
        // 0301 就是 cl100k_base，那条路径走的是精确档（与 node 同口径），不是兜底。
        // 另外出界判定必须发生在 core 模型名映射**之前**：core 会把 text-davinci-003
        // 改写成 gpt-3.5-turbo（cl100k），映射后再判就把 p50k 模型冒充成精确读数了。
        const reading = await familyCounter('tiktoken', 'text-davinci-003').countText(ZH_TEXT);
        expect(reading).toEqual({tokenCount: cl100kCount(ZH_TEXT), estimated: true});
        // 出界模型根本不发起过桥（cr2-B-08③）：一旦有人把 Encoding.resolve
        // 的 null 判定挪到过桥之后，读数仍可能对、这里必红。
        expect(mockCountPrompt).not.toHaveBeenCalled();
        expect(mockCountPromptCancelable).not.toHaveBeenCalled();
    });

    it('Encoding.resolve 三态：出界（p50k 域）null、命中两表、不认识 null（T-T5/T-T10）', () => {
        expect(Encoding.resolve('text-davinci-003')).toBeNull();
        expect(Encoding.resolve('gpt-4o')).toBe('o200k_base');
        expect(Encoding.resolve('gpt-4')).toBe('cl100k_base');
        expect(Encoding.resolve('openai/gpt-4o')).toBe('o200k_base');
        // 非 tiktoken 家族（直查不认识、第二跳仅对 tiktoken 放行）→ null。
        expect(Encoding.resolve('claude-3-5-sonnet')).toBeNull();
    });

    it('cr-tok-1（T-T5）：override 强制档 estimated:true——auto 解析不出 tiktoken 家族的模型被强制走 tiktoken', async () => {
        // claude 模型 auto 解析为 claude 家族；tokenizerOverride='tiktoken' 时
        // manager 路由到 tiktoken 计数器，读数是 cl100k/o200k 对 claude 的**近似**
        // ——不得谎报精确（否则标签漏 gpt ≈、压缩阈值跳过 0.85）。
        const reading = await familyCounter('tiktoken', 'anthropic/claude-3-5-sonnet', 'tiktoken').countText('system prompt body');
        expect(reading.estimated).toBe(true);
        // gpt 系模型（auto 即 tiktoken）同路径仍是精确档。
        const gpt = await familyCounter('tiktoken', 'openai/gpt-4o', 'tiktoken').countText('system prompt body');
        expect(gpt.estimated).toBe(false);
    });

    it('假表注入（旧 setEncodingSourceForTests 形态迁移）：__setFactoryForTests 控制表源分支', async () => {
        EncodingCache.__setFactoryForTests(() => ({
            encode: (text: string) => ({length: text.length}),
        }));
        EncodingCache.__resetForTests();

        // 假表按「字符数」计：js 档包装 = 3 (perMessage) + encode('system') +
        // encode(content) + 3 (尾部) = 3 + 6 + 6 + 3 = 18。验证 js 档的表取用口
        // 确实经 EncodingCache（注入工厂接管）。
        const reading = await familyCounter('tiktoken', 'openai/gpt-4o').countText('abcdef');
        expect(reading).toEqual({tokenCount: 18, estimated: false});
    });
});

/**
 * T-TC5（message-token-cache Step 3）rn 侧：驱动层 L1/L2 的调用计数断言——
 * tokenizer-convergence 起 L1 上移 manager，本组经 core PromptUsageService 端口
 * （countPromptLlmInput = PromptLlmInputCount.count 逐字转调）+ rn 注册表走全链
 * （同时也锁 manager 家族路由与 rn 驱动的过桥配合）。
 */
describe('T-TC5 驱动缓存（message-token-cache Step 3 / rn，经 manager 全链）', () => {
    beforeEach(() => {
        mockCountPrompt.mockReset();
        nativeBridgeState.available = true;
        // L1/L2 是进程级单例：跨用例清空，避免被上方既有用例的缓存条目污染。
        promptWholeCache.clearForTests();
        tokenChunkCache.clearForTests();
    });

    afterEach(() => {
        EncodingCache.__setFactoryForTests(null);
        EncodingCache.__resetForTests();
    });

    it('native 档：同输入两次计数，第二次原生桥调用 0 次（L1 命中不过桥）', async () => {
        mockCountPrompt.mockResolvedValue({
            tokenCount: 42,
            counterKind: 'claude',
            estimated: false,
        });
        const params = {
            savedModelId: 'anthropic/claude-3-5-sonnet',
        };

        const first = await countOk(params);
        expect(first.tokenCount).toBe(42);
        // counterKind 归一（manager）：estimated:false → 家族名。
        expect(first.counterKind).toBe('claude');
        expect(mockCountPrompt).toHaveBeenCalledTimes(1);

        const second = await countOk(params);
        expect(second.tokenCount).toBe(42);
        expect(second.counterKind).toBe('claude');
        expect(second.estimated).toBe(false);
        expect(mockCountPrompt).toHaveBeenCalledTimes(
            1,
        );
    });

    it('JS 档：同输入两次计数，第二次编码表 encode 调用 0 次（L1 命中）', async () => {
        let encodeCalls = 0;
        EncodingCache.__setFactoryForTests(() => ({
            encode: (text: string) => {
                encodeCalls += 1;
                return {length: text.length};
            },
        }));
        EncodingCache.__resetForTests();

        const params = {
            savedModelId: 'openai/gpt-4o',
        };
        const first = await countOk(params);
        expect(first.counterKind).toBe('tiktoken');
        const callsAfterFirst = encodeCalls;
        expect(callsAfterFirst).toBeGreaterThan(0);

        const second = await countOk(params);
        expect(second.tokenCount).toBe(first.tokenCount);
        // 原生优先（token-count-perf-r2）：第一轮 tiktoken 先过桥一次（mock 未设
        // 返回值 = 桥 null → 落 js 档完成计数）；第二轮 L1 命中在 manager 早退，
        // 桥与 encode 都零新增。
        expect(mockCountPrompt).toHaveBeenCalledTimes(1);
        expect(encodeCalls).toBe(callsAfterFirst);
    });

    it('JS 档：改一处正文后仅变化块重算（新增 encode 调用 = 变化块数 + 2 次 role encode）', async () => {
        let encodeCalls = 0;
        EncodingCache.__setFactoryForTests(() => ({
            encode: (text: string) => {
                encodeCalls += 1;
                return {length: text.length};
            },
        }));
        EncodingCache.__resetForTests();

        // 无标点连续中文：块内无自然边界，增量计数器对每块恰好 1 次 encode
        // （夹具控制，见 describe 头注记）。L2 块缓存端口按 manager 同款拼装注入
        // （tokenizer-convergence 起实现不持缓存、由构造注入消费），未变化块命中
        // 后零 encode，这条「局部性」断言才成立。
        const scope = TokenChunkCache.buildCounterScope({vendorModelId: 'openai/gpt-4o', tokenizerFamily: 'tiktoken', driverName: 'rn'});
        const chunks = {
            lookup: (chunk: string) => tokenChunkCache.lookup(TokenChunkCache.chunkHash16(chunk), scope),
            record: (chunk: string, count: number) => tokenChunkCache.record(TokenChunkCache.chunkHash16(chunk), scope, count),
        };
        const deps = {model: {vendorModelId: 'openai/gpt-4o', tokenizerOverride: 'auto' as TokenizerOverride}, chunks};

        const baseText =
            '这是一段完全没有标点与空白的连续中文正文用来验证编辑局部性'.repeat(6);
        const first = await TokenizerFamilyRegistry.forFamily('tiktoken', deps)!.countText(baseText);
        expect(first.estimated).toBe(false);
        const callsAfterFirst = encodeCalls;
        expect(callsAfterFirst).toBeGreaterThan(0);

        const editedText = baseText.replace('连续', '衔接');
        expect(editedText).not.toBe(baseText);
        const second = await TokenizerFamilyRegistry.forFamily('tiktoken', deps)!.countText(editedText);
        expect(second.estimated).toBe(false);

        const hashesA = chunkHashes(baseText);
        const hashesB = chunkHashes(editedText);
        expect(hashesA.length).toBe(hashesB.length);
        let changedChunks = 0;
        for (let i = 0; i < hashesA.length; i += 1) {
            if (hashesA[i] !== hashesB[i]) {
                changedChunks += 1;
            }
        }
        expect(changedChunks).toBe(1);
        // +2 次 overhead encode（token-count-perf-r2 原生优先路径的已知低效）：
        // 原生档过桥前预算一次 + 桥 null 回退后 js 档内再算一次（role "system"
        // 恒 1 段），外加变化块 1 次——回退轮的重复 overhead 只是单 token 串的
        // 一次 encode，刻意不为此加参数传递复杂度。
        expect(encodeCalls - callsAfterFirst).toBe(changedChunks + 2);
    });
});

/**
 * 取消链路（tokenizer-native-cancel）rn 驱动面：T-TC1/T-TC2/T-TC8②。
 *
 * 本套件的 bridge 是 `{...actual}`——家族计数器用**真实桥**
 * （只在 `isTokenizerAvailable` 上开缝），所以「驱动生成 requestId →
 * 桥内二分口径选新方法 → in-flight 登记/注销 → 取消 code 识别」整条缝是通的，
 * 底层三个方法才落到 react-native mock 上。取消哨兵类型是 core 的
 * TokenCountCancelledError（tokenizer-convergence：类型归属 core）。
 */
describe('取消链路（tokenizer-native-cancel / rn 家族计数器）', () => {
    beforeEach(() => {
        mockCountPrompt.mockReset();
        mockCountPromptCancelable.mockReset();
        mockCancelCount.mockReset();
        nativeBridgeState.available = true;
        // L1/L2 是进程级单例：跨用例清空，取消用例的「未写缓存」断言才成立。
        promptWholeCache.clearForTests();
        tokenChunkCache.clearForTests();
    });

    afterEach(() => {
        EncodingCache.__setFactoryForTests(null);
        EncodingCache.__resetForTests();
    });

    it('sessionId 在场 → 走 countPromptCancelable 四参，旧三参 countPrompt 不被调', async () => {
        mockCountPromptCancelable.mockResolvedValue({
            tokenCount: 42,
            counterKind: 'claude',
            estimated: false,
        });

        const reading = await familyCounter('claude', 'anthropic/claude-3-5-sonnet', 'auto', 's-1').countText('system prompt body');

        // 四参同序（serialized, family, vendorModelId, requestId），
        // requestId 形态 `${sessionId}:${seq}`——seq 是驱动层模块自增，
        // 断言只钉形态（前缀 + 单段自增数字），不钉具体数值（跨用例不保证从 1 起）。
        expect(mockCountPromptCancelable).toHaveBeenCalledTimes(1);
        const args = mockCountPromptCancelable.mock.calls[0] as string[];
        expect(args.slice(0, 3)).toEqual([
            'system prompt body',
            'claude',
            'anthropic/claude-3-5-sonnet',
        ]);
        expect(args[3]).toMatch(/^s-1:\d+$/);
        expect(mockCountPrompt).not.toHaveBeenCalled();
        expect(reading).toEqual({tokenCount: 42, estimated: false});
    });

    it('同会话多轮各自拿到不同 requestId（不会互相覆盖取消归属）', async () => {
        mockCountPromptCancelable.mockResolvedValue({
            tokenCount: 1,
            counterKind: 'claude',
            estimated: false,
        });
        const counter = familyCounter('claude', 'anthropic/claude-3-5-sonnet', 'auto', 's-1');
        for (let i = 0; i < 2; i += 1) {
            await counter.countText('body');
        }

        const ids = mockCountPromptCancelable.mock.calls.map(
            (call: string[]) => call[3],
        );
        expect(new Set(ids).size).toBe(2);
        ids.forEach((id: string) => expect(id).toMatch(/^s-1:\d+$/));
    });

    it('取消 reject（TOKENIZER_COUNT_CANCELLED）：上抛 core TokenCountCancelledError，不落兜底', async () => {
        // 取消载荷形态 = Kotlin `promise.reject(code, message)` 在 JS 侧的投影：
        // 带 `code` 字段的 Error 形态（原生 reject 载荷，非 Error 实例）。
        mockCountPromptCancelable.mockRejectedValue({
            code: 'TOKENIZER_COUNT_CANCELLED',
            message: 'cancelled',
        });

        // 不 resolve 成近似兜底读数——取消落兜底等于先占原生队列再烧
        // JS 线程，比不取消更贵。这是 T-TC1 的驱动面断言（bridge 侧识别由真
        // countPrompt 完成，缝在本套件是通的）。
        await expect(
            familyCounter('claude', 'anthropic/claude-3-5-sonnet', 'auto', 's-1').countText(ZH_TEXT),
        ).rejects.toBeInstanceOf(TokenCountCancelledError);
        expect(mockCountPrompt).not.toHaveBeenCalled();
    });

    it('gpt 原生轮可取消（T-G6）：四参且槽收编码名；取消上抛不落 js 档', async () => {
        mockCountPromptCancelable.mockRejectedValue({
            code: 'TOKENIZER_COUNT_CANCELLED',
            message: 'cancelled',
        });

        // gpt 家族（token-count-perf-r2）首次获得可取消能力：sessionId 在场 →
        // 走四参可取消方法，第三参（vendorModelId 槽）= 编码名。
        await expect(
            familyCounter('tiktoken', 'openai/gpt-4o', 'auto', 's-9').countText(ZH_TEXT),
        ).rejects.toBeInstanceOf(TokenCountCancelledError);

        expect(mockCountPromptCancelable).toHaveBeenCalledTimes(1);
        const args = mockCountPromptCancelable.mock.calls[0] as string[];
        expect(args.slice(0, 3)).toEqual([ZH_TEXT, 'tiktoken', 'o200k_base']);
        expect(args[3]).toMatch(/^s-9:\d+$/);
        // 取消不得落 js 档重算（否则比不取消更贵）。
        expect(mockCountPrompt).not.toHaveBeenCalled();
    });

    it('heuristic 原生轮可取消（cr2-B-08②）：取消上抛不落 JS 兜底', async () => {
        // Part C 的原生兜底是独立于 gpt 档的另一条链——取消吞成回退的话，
        // 兜底家族的侧滑取消会白付一次 JS 全量重算。
        mockCountPromptCancelable.mockRejectedValue({
            code: 'TOKENIZER_COUNT_CANCELLED',
            message: 'cancelled',
        });

        await expect(
            familyCounter('heuristic', 'local/any', 'auto', 's-10').countText(ZH_TEXT),
        ).rejects.toBeInstanceOf(TokenCountCancelledError);

        expect(mockCountPromptCancelable).toHaveBeenCalledTimes(1);
        const args = mockCountPromptCancelable.mock.calls[0] as string[];
        // heuristic 档过桥借用 tiktoken 家族 + cl100k_base 编码名（Part C）。
        expect(args.slice(0, 3)).toEqual([ZH_TEXT, 'tiktoken', 'cl100k_base']);
        expect(args[3]).toMatch(/^s-10:\d+$/);
        expect(mockCountPrompt).not.toHaveBeenCalled();
    });

    it('探针并发隔离（cr2-B-01）：同会话双轮在途交错，收尾日志各报各的 route', async () => {
        // R6 已知形态：chip 精确轮 + 压缩预热轮同会话并发。A 轮（gpt，过桥在途）
        // 期间 B 轮（claude）跑完——旧模块级探针下 A 收尾会打出 B 的 route=native；
        // 局部对象化后 A 必须仍报 native-gpt。
        let resolveA!: (value: {tokenCount: number; counterKind: string; estimated: boolean}) => void;
        mockCountPromptCancelable.mockImplementationOnce(
            () =>
                new Promise(resolve => {
                    resolveA = resolve;
                }),
        );
        mockCountPromptCancelable.mockImplementationOnce(async () => ({
            tokenCount: 7,
            counterKind: 'claude',
            estimated: false,
        }));

        const infoSpy = jest.spyOn(console, 'info').mockImplementation(() => {});
        try {
            const roundA = familyCounter('tiktoken', 'openai/gpt-4o', 'auto', 's-x').countText(ZH_TEXT);
            // 让 A 停在过桥在途，B 完整跑完并打出收尾日志。
            await Promise.resolve();
            const roundB = familyCounter('claude', 'anthropic/claude-3-5-sonnet', 'auto', 's-x').countText('body b');
            await roundB;
            resolveA({tokenCount: 5, counterKind: 'tiktoken', estimated: false});
            const resultA = await roundA;

            expect(resultA).toEqual({tokenCount: 12, estimated: false});
            const lines = infoSpy.mock.calls.map(call => String(call[0]));
            const lineA = lines.find(l => l.includes('family=tiktoken'));
            const lineB = lines.find(l => l.includes('family=claude'));
            expect(lineB).toBeDefined();
            expect(lineB).toContain('route=native');
            // 关键断言：A 的收尾报自己的 native-gpt，而不是被 B 覆写的 native。
            expect(lineA).toBeDefined();
            expect(lineA).toContain('route=native-gpt');
        } finally {
            infoSpy.mockRestore();
        }
    });

    it('取消轮不写 L1：同输入下一轮重新过桥（取消不污染缓存）', async () => {
        const params = {
            savedModelId: 'anthropic/claude-3-5-sonnet',
            sessionId: 's-1',
        };

        mockCountPromptCancelable.mockRejectedValueOnce({
            code: 'TOKENIZER_COUNT_CANCELLED',
            message: 'cancelled',
        });
        await expect(promptUsage.countPromptLlmInput({
            layout: {persist: [], dynamic: []},
            ctx: {workplaceDisplay: '', messages: []},
            registry: TokenizerFamilyRegistry,
            ...params,
        })).rejects.toBeInstanceOf(TokenCountCancelledError);

        // 第二轮原生正常返回：必须**再过一次桥**——若取消轮把结果写进了 L1，
        // 这里会零桥调用直接返回，那正是「取消污染缓存」回归。
        mockCountPromptCancelable.mockResolvedValue({
            tokenCount: 7,
            counterKind: 'claude',
            estimated: false,
        });
        const second = await countOk(params);
        expect(mockCountPromptCancelable).toHaveBeenCalledTimes(2);
        expect(second.tokenCount).toBe(7);
        expect(second.counterKind).toBe('claude');
    });

    it('T-TC3：在途轮 cancel → cancelCount 收到该轮 requestId（registry 能力槽→桥→Kotlin 接力）', async () => {
        // 挂起轮：原生 promise 不 resolve，模拟「计数在途」窗口。
        let resolveCount!: (v: {
            tokenCount: number;
            counterKind: string;
            estimated: boolean;
        }) => void;
        mockCountPromptCancelable.mockImplementation(
            () =>
                new Promise(resolve => {
                    resolveCount = resolve;
                }),
        );
        const pending = familyCounter('claude', 'anthropic/claude-3-5-sonnet', 'auto', 's-1').countText('body');
        // 过桥同步段（登记 in-flight）在首拍内完成。
        await Promise.resolve();

        // 经注册中心能力槽下发（app 的取消编排同款路径，不再直引桥）。
        TokenizerFamilyRegistry.cancelSessionCounts!('s-1');
        expect(mockCancelCount).toHaveBeenCalledTimes(1);
        expect(mockCancelCount.mock.calls[0][0]).toMatch(/^s-1:\d+$/);

        resolveCount({tokenCount: 7, counterKind: 'claude', estimated: false});
        await expect(pending).resolves.toEqual({tokenCount: 7, estimated: false});
        // finally 注销后同会话再 cancel：无在途记录，零指令。
        mockCancelCount.mockClear();
        TokenizerFamilyRegistry.cancelSessionCounts!('s-1');
        expect(mockCancelCount).not.toHaveBeenCalled();
    });

    it('T-TC3：无在途记录（含 null/undefined）→ cancelSessionCounts no-op 不抛', () => {
        expect(() => TokenizerFamilyRegistry.cancelSessionCounts!('s-none')).not.toThrow();
        expect(() => AndroidNativeBridge.cancelSessionCounts(null)).not.toThrow();
        expect(() => AndroidNativeBridge.cancelSessionCounts(undefined)).not.toThrow();
        expect(mockCancelCount).not.toHaveBeenCalled();
    });

    it('T-TC8①：旧壳缺 countPromptCancelable → 带 sessionId 仍走旧三参（现状行为不变）', async () => {
        const {NativeModules} = require('react-native');
        const token = NativeModules.NovelMasterTokenizer;
        const cancelable = token.countPromptCancelable;
        delete token.countPromptCancelable;
        try {
            mockCountPrompt.mockResolvedValue({
                tokenCount: 42,
                counterKind: 'claude',
                estimated: false,
            });
            const reading = await familyCounter('claude', 'anthropic/claude-3-5-sonnet', 'auto', 's-1').countText('body');
            expect(mockCountPrompt).toHaveBeenCalledTimes(1);
            expect(mockCountPromptCancelable).not.toHaveBeenCalled();
            expect(reading.tokenCount).toBe(42);
        } finally {
            token.countPromptCancelable = cancelable;
        }
    });

    it('T-TC8①：旧壳缺 cancelCount → 能力槽下发静默 no-op（有在途也发不出指令）', async () => {
        const {NativeModules} = require('react-native');
        const token = NativeModules.NovelMasterTokenizer;
        const cancel = token.cancelCount;
        delete token.cancelCount;
        try {
            let resolveCount!: (v: {
                tokenCount: number;
                counterKind: string;
                estimated: boolean;
            }) => void;
            mockCountPromptCancelable.mockImplementation(
                () =>
                    new Promise(resolve => {
                        resolveCount = resolve;
                    }),
            );
            const pending = familyCounter('claude', 'anthropic/claude-3-5-sonnet', 'auto', 's-1').countText('body');
            await Promise.resolve();
            // cancelCountAvailable() 为假：只发不出的指令必须静默吞掉，不炸取消链路。
            expect(() => TokenizerFamilyRegistry.cancelSessionCounts!('s-1')).not.toThrow();
            resolveCount({tokenCount: 1, counterKind: 'claude', estimated: false});
            await expect(pending).resolves.toMatchObject({tokenCount: 1});
        } finally {
            token.cancelCount = cancel;
        }
    });
});
