/**
 * T-T7 / T-T6(manager)：PromptLlmInputCount 编排收口。
 *
 * 锁：L1 命中早退（计数器零调用）、miss 写回、scope/键形态与现驱动逐字节一致
 * （driverName 同值不断源 + L2 注入端口的 scope 正确）、口径归一两组对拍——
 * ①除 tiktoken 强制档外全档 tokenCount/counterKind/estimated 与现驱动产出一致；
 * ②tiktoken 强制档预期变化单列（旧 "tiktoken"+true → 归一 "heuristic"+true）；
 * countApproximate 与旧 countHeuristicOnly 同输入对拍同值；取消穿透（manager
 * 不吞 TokenCountCancelledError、取消轮不写 L1）；计数异常兜底（非取消异常退
 * heuristic 兜底档，旧驱动 catch-all 语义随编排上移）。
 */
import assert from "node:assert/strict";
import {  afterEach, beforeEach, describe, it  } from "node:test";
import { PromptLlmInputCount } from "../../../src/internal/domain/manager/tokenizer/count-prompt-llm-input.manager.js";
import { TokenCountCancelledError, TokenizerRegistry, type TokenCounterFactory } from "@/api/driver/nmtp.js";
import { TokenChunkCache } from "../../../src/internal/domain/manager/tokenizer/token-chunk-cache.manager.js";
import type { TokenChunkCachePort } from "@/api/model/tokenizer/token-chunk-cache.js";
import type { CountPromptLlmInputParams } from "@/api/model/tokenizer/count-prompt-llm-input-params.js";
import { TokenCountTools } from "../../../src/internal/domain/component/tokenizer/serialize-tools-for-token-count.js";
import { CHARACTERS_PER_TOKEN_RATIO } from "@/api/common/tokenizer/heuristic-token-count.js";
import { Result } from "../../../src/api/common/errors/either.js";
import type { AppError } from "../../../src/api/common/errors/app-error.js";
import type { SavedModel } from "@/api/model/provider/saved-model.js";
import {  fakeCounterFactory, mountTokenizerRegistryForTests, chunkCountingFakeFactory  } from "../../helpers/w2-rest-tokenizer-fixtures.js";
import { PromptBuilder } from "../../../src/internal/domain/manager/prompt/render-prompt.manager.js";
import {  freshCore, getInternalRow, registerInternalRow  } from "../../helpers/fresh-core.js";
import {  SqliteSavedModelRepository  } from "../../../src/internal/domain/repo/provider/impl/sqlite-saved-model.repository.js";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";

// di 测试改道（对象装配方案「测试」节）：serializePromptLlmInput（= PromptBuilder.cliText）
// 取行后绑方法；家族注册中心改用 TokenizerRegistry 登记表常量（行 tokenizerFamilyRegistry
// 退役），registry 是数据参数，直接传常量。
freshCore({} as TdbcConnection);
const serializePromptLlmInput: PromptBuilder["cliText"] = (...args) => getInternalRow("promptBuilder").cliText(...args);
// di 测试改道（对象装配方案「测试」节）：PromptLlmInputCount 对象字面量补成类登记内部行
// promptLlmInputCount，行实例方法 count / countApproximate 与原单例语义一致。
const promptLlmInputCount = getInternalRow("promptLlmInputCount");
// 两层 token 缓存随驱动系统 F.3 补成类登记常驻内部行，测试经行取同一实例
// （manager 的取值属性取的就是这两行；预灌/清缓存的用例必须命中同一份状态）。
const promptWholeCache = getInternalRow("promptWholeCache");
const tokenChunkCache = getInternalRow("tokenChunkCache");

const MODEL_ID = "openai/gpt-4o";
const DRIVER_NAME = "node";

function baseParams(overrides?: Partial<CountPromptLlmInputParams>): CountPromptLlmInputParams {
    return {
        layout: { persist: [], dynamic: [] },
        ctx: { workplaceDisplay: "", messages: [] },
        savedModelId: MODEL_ID,
        registry: TokenizerRegistry,
        ...overrides,
    };
}

/** 现驱动 scope 拼装的字面契约：四段以字面 `\u0000` 六字符文本分隔（token-chunk-cache 头注释）。 */
function expectedScope(vendorModelId: string, override: string, family: string): string {
    return [vendorModelId, override, family, DRIVER_NAME].join("\\u0000");
}

async function serializedOf(params: CountPromptLlmInputParams): Promise<string> {
    const serialized = await serializePromptLlmInput(params.layout, params.ctx);
    assert.ok(serialized.ok);
    return serialized.value + TokenCountTools.serialize(params.tools);
}

describe("PromptLlmInputCount.count（T-T7 manager 编排收口）", () => {
    let tiktokenFake: ReturnType<typeof chunkCountingFakeFactory>;

    beforeEach(() => {
        tiktokenFake = chunkCountingFakeFactory("tiktoken");
        mountTokenizerRegistryForTests({ families: { tiktoken: tiktokenFake.factory } });
        promptWholeCache.clearForTests();
        tokenChunkCache.clearForTests();
    });

    afterEach(() => {
        promptWholeCache.clearForTests();
        tokenChunkCache.clearForTests();
    });

    it("T-T7: L1 miss 写回、命中早退（计数器零调用），读数逐值一致", async () => {
        const params = baseParams({ layout: { persist: [], dynamic: [], system: "夜色如水林间小径" } });
        const first = await promptLlmInputCount.count(params);
        assert.ok(first.ok);
        assert.equal(tiktokenFake.calls.length, 1, "L1 miss → 计数器一次调用");
        assert.ok(first.value.tokenCount > 0, "夹具前提：切块求和产出非零读数");
        assert.equal(first.value.counterKind, "tiktoken", "精确档 counterKind 如实报家族（estimated:false）");
        assert.equal(first.value.estimated, false);
        assert.equal(first.value.tokenizerFamily, "tiktoken");
        assert.equal(promptWholeCache.stats().entries, 1, "L1 写回一条");

        const second = await promptLlmInputCount.count(params);
        assert.ok(second.ok);
        assert.equal(tiktokenFake.calls.length, 1, "L1 命中早退：计数器零额外调用");
        assert.deepEqual(
            [second.value.tokenCount, second.value.counterKind, second.value.estimated],
            [first.value.tokenCount, first.value.counterKind, first.value.estimated],
            "命中读数与首次逐值一致",
        );
    });

    it("T-T7: L1 scope/键形态与现驱动逐字节一致（字面四段 join，driverName 同值不断源）", async () => {
        // 预先按「字面拼装的现驱动键」灌一条 L1 读数：manager 命中它 ⇔ manager 拼
        // 出的 scope 与 contentHash 与现驱动逐字节相同。
        const params = baseParams({ layout: { persist: [], dynamic: [], system: "夜色如水林间小径" } });
        const serialized = await serializedOf(params);
        const scope = expectedScope(MODEL_ID, "auto", "tiktoken");
        promptWholeCache.record("", scope, TokenChunkCache.chunkHash16(serialized), { tokenCount: 777, counterKind: "tiktoken", estimated: false });

        const result = await promptLlmInputCount.count(params);
        assert.ok(result.ok);
        assert.equal(result.value.tokenCount, 777, "命中预灌读数 ⇔ scope/键形态逐字节一致");
        assert.equal(tiktokenFake.calls.length, 0, "L1 命中不进计数器");
    });

    it("T-T7: 注入给计数器的 L2 端口 scope 与 manager 拼装一致（实现不拼键）", async () => {
        // 预灌一条 L2 块计数（键 = 字面拼装的现驱动 scope）；假计数器把整串当一块
        // 经注入端口查——命中即证明注入端口的 scope 与 manager 拼装逐字节一致。
        const params = baseParams({ layout: { persist: [], dynamic: [], system: "夜色如水林间小径" } });
        const serialized = await serializedOf(params);
        const scope = expectedScope(MODEL_ID, "auto", "tiktoken");
        tokenChunkCache.record(TokenChunkCache.chunkHash16(serialized), scope, 55);

        const injected: TokenChunkCachePort[] = [];
        const factory: TokenCounterFactory = (deps) => {
            injected.push(deps.chunks!);
            return {
                family: "tiktoken",
                countText: async (text: string) => ({ tokenCount: deps.chunks!.lookup(text) ?? 42, estimated: false }),
            };
        };
        mountTokenizerRegistryForTests({ families: { tiktoken: factory } });

        const result = await promptLlmInputCount.count(params);
        assert.ok(result.ok);
        assert.equal(injected.length, 1, "构造注入：每次 count 恰好注入一次 L2 端口");
        assert.equal(result.value.tokenCount, 55, "假计数器经注入端口命中预灌块计数");
        assert.deepEqual(injected[0]!.lookup(serialized), 55, "注入端口的 scope 段与 manager 拼装一致");
    });

    it("T-T7 组①: 全档分布对拍——除强制档外 tokenCount/counterKind/estimated 与现驱动产出逐值一致", async () => {
        // 精确档（家族真分词器，estimated:false）→ counterKind 如实报家族。
        const tiktokenFixed = fakeCounterFactory("tiktoken", { tokenCount: 11, estimated: false });
        const claudeFake = fakeCounterFactory("claude", { tokenCount: 222, estimated: false });
        const gemmaFake = fakeCounterFactory("gemma", { tokenCount: 333, estimated: false });
        const glmFake = fakeCounterFactory("glm", { tokenCount: 444, estimated: false });
        mountTokenizerRegistryForTests({ families: { tiktoken: tiktokenFixed.factory, claude: claudeFake.factory, gemma: gemmaFake.factory, glm: glmFake.factory } });

        const cases: Array<[string, ReturnType<typeof fakeCounterFactory>, string, number]> = [
            ["openai/gpt-4o", tiktokenFixed, "tiktoken", 11],
            ["anthropic/claude-3-5-sonnet", claudeFake, "claude", 222],
            ["google/gemma-2-9b", gemmaFake, "gemma", 333],
            ["zai/glm-4.6", glmFake, "glm", 444],
        ];
        for (const [model, probe, family, count] of cases) {
            promptWholeCache.clearForTests();
            const result = await promptLlmInputCount.count(baseParams({ savedModelId: model }));
            assert.ok(result.ok, model);
            assert.deepEqual(
                { counterKind: result.value.counterKind, estimated: result.value.estimated, tokenizerFamily: result.value.tokenizerFamily, tokenCount: result.value.tokenCount },
                { counterKind: family, estimated: false, tokenizerFamily: family, tokenCount: count },
                `${model} 精确档与现驱动分布一致`,
            );
            assert.equal(probe.depsSeen.length, 1, `${model} 路由命中自己的家族计数器`);
        }

        // 降级档（资产失败 → cl100k 近似，estimated:true）→ counterKind 降 heuristic，
        // 不冒充家族精确（fallback-caliber-align 口径）。
        promptWholeCache.clearForTests();
        const degraded = fakeCounterFactory("claude", { tokenCount: 10, estimated: true });
        mountTokenizerRegistryForTests({ families: { claude: degraded.factory } });
        const degradedResult = await promptLlmInputCount.count(baseParams({ savedModelId: "anthropic/claude-3-5-sonnet" }));
        assert.ok(degradedResult.ok);
        assert.deepEqual(
            { counterKind: degradedResult.value.counterKind, estimated: degradedResult.value.estimated, tokenizerFamily: degradedResult.value.tokenizerFamily },
            { counterKind: "heuristic", estimated: true, tokenizerFamily: "claude" },
            "降级档与现驱动分布一致（counterKind 降 heuristic、tokenizerFamily 如实）",
        );
    });

    it("T-T7 组②: tiktoken 强制档预期变化——旧 \"tiktoken\"+estimated:true 归一为 \"heuristic\"+true", async () => {
        // 旧 node 驱动该档 cr-tok-1 只置 estimated、counterKind 恒 "tiktoken"（账 10）；
        // manager 归一公式 estimated ? "heuristic" : family 把它归到 heuristic。
        promptWholeCache.clearForTests();
        const forced = fakeCounterFactory("tiktoken", { tokenCount: 555, estimated: true });
        mountTokenizerRegistryForTests({ families: { tiktoken: forced.factory } });

        const result = await promptLlmInputCount.count(baseParams({ savedModelId: "anthropic/claude-3-5-sonnet", tokenizerOverride: "tiktoken" }));
        assert.ok(result.ok);
        assert.equal(result.value.tokenCount, 555);
        assert.equal(result.value.estimated, true, "estimated 数值不变（cr-tok-1 语义）");
        assert.equal(result.value.counterKind, "heuristic", "唯一分布变化点：强制档归一为 heuristic");
        assert.equal(result.value.tokenizerFamily, "tiktoken", "tokenizerFamily 仍如实填解析家族（诊断口径不变）");
    });

    it("无驱动注册的家族回落 approximation（core 字符折算，不抛错）", async () => {
        mountTokenizerRegistryForTests({ families: {} });
        const params = baseParams({ savedModelId: "my-custom/foo", layout: { persist: [], dynamic: [], system: "夜色如水林间小径" } });
        const serialized = await serializedOf(params);
        const result = await promptLlmInputCount.count(params);
        assert.ok(result.ok);
        assert.equal(result.value.tokenCount, Math.ceil(serialized.length / CHARACTERS_PER_TOKEN_RATIO));
        assert.equal(result.value.counterKind, "heuristic");
        assert.equal(result.value.estimated, true);
        assert.equal(promptWholeCache.stats().entries, 1, "approximation 轮同样受益于 L1");
    });

    it("override 解析链：显式实参 > 注册中心偏好槽 > auto", async () => {
        const slotFake = fakeCounterFactory("tiktoken", { tokenCount: 9, estimated: false });
        mountTokenizerRegistryForTests({ families: { tiktoken: slotFake.factory }, getTokenizerOverride: async () => "heuristic" });

        // 无显式 override → 槽值 heuristic 生效（tiktoken 计数器零调用）。
        const viaSlot = await promptLlmInputCount.count(baseParams());
        assert.ok(viaSlot.ok);
        assert.equal(slotFake.depsSeen.length, 0, "槽值 heuristic → 家族 heuristic → 不取 tiktoken 计数器");
        assert.equal(viaSlot.value.counterKind, "heuristic");

        // 显式 override 压过槽值。
        const explicit = await promptLlmInputCount.count(baseParams({ tokenizerOverride: "tiktoken" }));
        assert.ok(explicit.ok);
        assert.equal(slotFake.depsSeen.length, 1, "显式 tiktoken → 取 tiktoken 计数器");
        assert.equal(explicit.value.counterKind, "tiktoken");
    });

    it("savedModels 解析：savedModelId → vendorModelId 决定家族路由", async () => {
        const glmFake = fakeCounterFactory("glm", { tokenCount: 444, estimated: false });
        mountTokenizerRegistryForTests({ families: { glm: glmFake.factory } });
        // di 测试改道（账本归位波次）：savedModels 仓储改经取值属性现取——假 findById 经 repos 行按类拦
        // （agent-runner 测试同款；其余仓储转投真 repos），断言零改动。
        const realRepos = getInternalRow("repos");
        registerInternalRow("repos", {
            get: (ctor, ...rest) =>
                ctor === SqliteSavedModelRepository
                    ? ({
                        findById: async (id: string): Promise<Result<SavedModel | null, AppError>> => id === "uuid-glm" ? Result.ok({ id: "uuid-glm", providerId: "zai", vendorModelId: "zai/glm-4.6", modelName: "glm-4.6", settings: {} as SavedModel["settings"], createdAtMs: 0, updatedAtMs: 0 }) : Result.ok(null),
                    } as unknown as SqliteSavedModelRepository)
                    : realRepos.get(ctor, ...rest),
            execute: (fn) => realRepos.execute(fn),
        } as typeof realRepos);
        const result = await promptLlmInputCount.count(baseParams({ savedModelId: "uuid-glm", resolveVendorModelId: true }));
        assert.ok(result.ok);
        assert.equal(result.value.vendorModelId, "zai/glm-4.6");
        assert.equal(result.value.counterKind, "glm");
        assert.equal(glmFake.depsSeen.length, 1, "家族路由命中 glm 计数器");

        const miss = await promptLlmInputCount.count(baseParams({ savedModelId: "uuid-unknown", resolveVendorModelId: true }));
        assert.ok(miss.ok);
        assert.equal(miss.value.vendorModelId, "uuid-unknown", "findById miss → savedModelId 原样作 vendor id");
    });

    it("sessionId 随构造上下文传入计数器（取消归属信息源，r2-P2-4 透传口径）", async () => {
        promptWholeCache.clearForTests();
        await promptLlmInputCount.count(baseParams({ sessionId: "sess-cancel-1" }));
        assert.equal(tiktokenFake.depsSeen[0]!.model.sessionId, "sess-cancel-1", "取消归属随模型上下文绑定到实例");
        assert.equal(tiktokenFake.depsSeen[0]!.model.vendorModelId, MODEL_ID);
        assert.equal(tiktokenFake.depsSeen[0]!.model.tokenizerOverride, "auto");
    });
});

describe("PromptLlmInputCount.countApproximate（T-T7：与旧 countHeuristicOnly 同输入对拍同值）", () => {
    beforeEach(() => {
        mountTokenizerRegistryForTests({ families: { tiktoken: chunkCountingFakeFactory("tiktoken").factory } });
        promptWholeCache.clearForTests();
        tokenChunkCache.clearForTests();
    });

    afterEach(() => {
        promptWholeCache.clearForTests();
        tokenChunkCache.clearForTests();
    });

    it("无 tools：serialize + approximation，值与 ceil(len/3.35) 一致（旧口径）", async () => {
        const params = baseParams({ layout: { persist: [], dynamic: [], system: "夜色如水，林间小径上落满了枯叶。" } });
        const serialized = await serializedOf(params);
        const result = await promptLlmInputCount.countApproximate(params);
        assert.ok(result.ok);
        assert.equal(result.value.tokenCount, Math.ceil(serialized.length / CHARACTERS_PER_TOKEN_RATIO), "与旧 countHeuristicOnly 的 ceil(字符/3.35) 同值");
        assert.equal(result.value.counterKind, "heuristic");
        assert.equal(result.value.estimated, true);
        assert.equal(result.value.tokenizerFamily, "tiktoken");
        assert.equal(promptWholeCache.stats().entries, 0, "兜底路径不进 L1");
        assert.equal(tokenChunkCache.stats().total, 0, "兜底路径不进 L2");
    });

    it("带 tools：tools 段与提示词同串计数（比不带大；空数组与不带一致）", async () => {
        const tools = [{ type: "function" as const, name: "read_file", description: "读文件", inputSchema: { type: "object" as const, properties: { path: { type: "string" as const } }, required: ["path"] } }];
        const without = await promptLlmInputCount.countApproximate(baseParams());
        const withTools = await promptLlmInputCount.countApproximate(baseParams({ tools }));
        const withEmpty = await promptLlmInputCount.countApproximate(baseParams({ tools: [] }));
        assert.ok(without.ok && withTools.ok && withEmpty.ok);
        assert.ok(withTools.value.tokenCount > without.value.tokenCount, "带 tools 应更大（与 API promptTokens 含 tools 口径可比）");
        assert.equal(withEmpty.value.tokenCount, without.value.tokenCount, "空 tools 拼接恒等");
    });

    it("registry 为空（无驱动工厂）时同样可用：approximation 即 core 字符折算", async () => {
        mountTokenizerRegistryForTests();
        const result = await promptLlmInputCount.countApproximate(baseParams());
        assert.ok(result.ok);
        assert.equal(result.value.counterKind, "heuristic");
        assert.equal(result.value.estimated, true);
    });
});

describe("取消穿透（T-T6 manager 侧：不吞取消、取消轮不写 L1）", () => {
    beforeEach(() => {
        promptWholeCache.clearForTests();
        tokenChunkCache.clearForTests();
    });

    afterEach(() => {
        promptWholeCache.clearForTests();
        tokenChunkCache.clearForTests();
    });

    it("计数器抛 TokenCountCancelledError → 原样上抛；manager 不 catch 成兜底", async () => {
        const cancelled = fakeCounterFactory("tiktoken", { onCount: async () => { throw new TokenCountCancelledError("cancelled"); } });
        mountTokenizerRegistryForTests({ families: { tiktoken: cancelled.factory } });

        await assert.rejects(
            () => promptLlmInputCount.count(baseParams()),
            (e: unknown) => e instanceof TokenCountCancelledError,
            "取消沿异常通道穿透，不得落 approximation 兜底重算（C3）",
        );
        assert.equal(promptWholeCache.stats().entries, 0, "取消轮到不了 L1 写回");
        assert.equal(cancelled.calls.length, 1);
    });

    it("取消后的下一轮仍走计数器（不是被吞成静默 miss）", async () => {
        let failOnce = true;
        const flaky = fakeCounterFactory("tiktoken", {
            onCount: async () => {
                if (failOnce) {
                    failOnce = false;
                    throw new TokenCountCancelledError("cancelled");
                }
                return { tokenCount: 7, estimated: false };
            },
        });
        mountTokenizerRegistryForTests({ families: { tiktoken: flaky.factory } });

        await assert.rejects(() => promptLlmInputCount.count(baseParams()), TokenCountCancelledError);
        const retry = await promptLlmInputCount.count(baseParams());
        assert.ok(retry.ok);
        assert.equal(retry.value.tokenCount, 7, "下一轮计数器正常出数（取消不是缓存态）");
        assert.equal(promptWholeCache.stats().entries, 1, "正常轮照常写回 L1");
    });

    it("未注册家族 + approximation 回落照常返回（manager 不 catch 的对照轮）", async () => {
        mountTokenizerRegistryForTests({ families: {} });
        // 无驱动家族（heuristic）走 core approximation——字符折算不抛取消；本用例
        // 作上一条的对照：manager 对 approximation 路径照常返回完整读数。
        const result = await promptLlmInputCount.count(baseParams({ savedModelId: "my-custom/foo" }));
        assert.ok(result.ok);
        assert.equal(result.value.counterKind, "heuristic");
    });
});

describe("计数异常兜底（旧驱动 catch-all 语义随编排上移）", () => {
    beforeEach(() => {
        promptWholeCache.clearForTests();
        tokenChunkCache.clearForTests();
    });

    afterEach(() => {
        promptWholeCache.clearForTests();
        tokenChunkCache.clearForTests();
    });

    it("计数器抛非取消异常 → 退 heuristic 兜底档近似读数，压缩评估照常（不打挂调用方）", async () => {
        const boom = fakeCounterFactory("claude", { onCount: async () => { throw new Error("boom: wasm encode"); } });
        mountTokenizerRegistryForTests({ families: { claude: boom.factory } });
        const params = baseParams({ savedModelId: "anthropic/claude-3-5-sonnet", layout: { persist: [], dynamic: [], system: "夜色如水林间小径" } });
        const serialized = await serializedOf(params);

        const result = await promptLlmInputCount.count(params);
        assert.ok(result.ok, "计数异常必须被 manager 兜住：实现内未防护的 encode 异常不得打挂压缩评估链路");
        assert.equal(boom.calls.length, 1, "异常源家族计数器被调一次");
        assert.deepEqual(
            { tokenCount: result.value.tokenCount, counterKind: result.value.counterKind, estimated: result.value.estimated, tokenizerFamily: result.value.tokenizerFamily },
            { tokenCount: Math.ceil(serialized.length / CHARACTERS_PER_TOKEN_RATIO), counterKind: "heuristic", estimated: true, tokenizerFamily: "claude" },
            "兜底读数恒 estimated:true、归一 heuristic，tokenizerFamily 仍如实填解析家族",
        );
        assert.equal(promptWholeCache.stats().entries, 1, "兜底轮照常写 L1（与旧 catch-all 一致，估算档不落盘语义不变）");
    });

    it("驱动注册了 heuristic 工厂时兜底消费它（cl100k 口径位），无驱动才落字符折算 approximation", async () => {
        const boom = fakeCounterFactory("glm", { onCount: async () => { throw new Error("boom: sp encode"); } });
        const heuristicFake = fakeCounterFactory("heuristic", { tokenCount: 99, estimated: true });
        mountTokenizerRegistryForTests({ families: { glm: boom.factory, heuristic: heuristicFake.factory } });

        const result = await promptLlmInputCount.count(baseParams({ savedModelId: "zai/glm-4.6" }));
        assert.ok(result.ok);
        assert.equal(result.value.tokenCount, 99, "兜底走注册表的 heuristic 工厂（旧 fallbackCount 的 cl100k 口径位），不是字符折算 approximation");
        assert.deepEqual([result.value.counterKind, result.value.estimated], ["heuristic", true]);
        assert.equal(heuristicFake.calls.length, 1, "heuristic 兜底档恰被调一次");
    });
});
