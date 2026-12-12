/**
 * T-T1 / T-T2：家族注册中心语义 + core 字符折算 approximation 对拍。
 *
 * T-T1 锁：mount 同家族覆盖（重复注册 = 覆盖）、forFamily 未注册返回 null、
 * getTokenizerOverride 槽透传、driverName 注册携带且只读暴露（"node"/"rn" 同值）、
 * 无驱动时 core 默认 approximation 可用。T-T2 锁 3.35 口径不漂移（Kotlin 互指）。
 * F1 段为模型→家族解析表（TokenizerFamilyResolver 单源回归）。
 */
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { CoreInternal } from "../../../src/api/registry/core-internal.js";
import {  CHARACTERS_PER_TOKEN_RATIO, HeuristicTokenCounter  } from "../../../src/internal/domain/component/tokenizer/heuristic-token-counter.js";
import {  TokenizerFamilyResolver  } from "../../../src/internal/domain/component/tokenizer/resolve-tokenizer-family.js";
import {  counterFactoryDeps, fakeCounterFactory, mountTokenizerRegistryForTests  } from "../../helpers/mount-tokenizer-registry-for-tests.js";
import {  freshCore  } from "../../helpers/fresh-core.js";

// 注册中心行取件经 CoreInternal（helper mount 同通道）：本文件不建库，装一代最小
// 条目供取件（tokenizerFamilyRegistry 行构造不消费 conn，与 count-prompt-llm-input 同款）。
freshCore({} as unknown as Parameters<typeof freshCore>[0]);

describe("TokenizerFamilyRegistry（T-T1 注册中心语义）", () => {
    // 对象装配：模块单例退役，注册中心经登记表 tokenizerFamilyRegistry 行实例断言（mount 见 helper）。
    const registry = () => CoreInternal.get("tokenizerFamilyRegistry");
    it("mount 同家族覆盖：forFamily 取到后注册的工厂产物", () => {
        const first = fakeCounterFactory("tiktoken", { tokenCount: 11 });
        const second = fakeCounterFactory("tiktoken", { tokenCount: 22 });
        mountTokenizerRegistryForTests({ families: { tiktoken: first.factory } });
        const gotFirst = registry().forFamily("tiktoken", counterFactoryDeps());
        assert.ok(gotFirst != null);
        void registry().forFamily("tiktoken", counterFactoryDeps());
        assert.equal(first.depsSeen.length, 2, "夹具前提：覆盖前产物来自 first 工厂");

        // 覆盖语义走生产注册口 mount（registerFamily 单家族口已删：生产零消费）。
        registry().mount({ factories: { tiktoken: second.factory } });
        const gotSecond = registry().forFamily("tiktoken", counterFactoryDeps());
        assert.ok(gotSecond != null);
        assert.equal(second.depsSeen.length, 1, "覆盖后产物来自 second 工厂");
        assert.equal(first.depsSeen.length, 2, "first 工厂不再被调用（同家族覆盖语义）");
    });

    it("forFamily 未注册家族返回 null（manager 回落 approximation）", () => {
        mountTokenizerRegistryForTests({ families: { tiktoken: fakeCounterFactory("tiktoken").factory } });
        assert.equal(registry().forFamily("claude", counterFactoryDeps()), null);
        assert.equal(registry().forFamily("gemma", counterFactoryDeps()), null);
    });

    it("getTokenizerOverride 槽透传（desktop 注 prefs / mobile 注会话 pref 的能力槽）", async () => {
        mountTokenizerRegistryForTests({ getTokenizerOverride: async () => "heuristic" });
        assert.equal(await registry().getTokenizerOverride?.(), "heuristic");
        // 未注入时槽为 undefined（消费方经 ?. 调用）。
        mountTokenizerRegistryForTests();
        assert.equal(registry().getTokenizerOverride, undefined);
    });

    it("driverName 注册携带且只读暴露（node / rn 同值断言）", () => {
        mountTokenizerRegistryForTests({ driverName: "node" });
        assert.equal(registry().driverName, "node");
        mountTokenizerRegistryForTests({ driverName: "rn" });
        assert.equal(registry().driverName, "rn");
        // 未挂驱动时为空串（L1 scope 的 driverName 段缺省值，见 buildCounterScope）。
        mountTokenizerRegistryForTests({ driverName: "" });
        assert.equal(registry().driverName, "");
    });

    it("无驱动注册时 core 默认 approximation 可用（字符折算兜底）", async () => {
        mountTokenizerRegistryForTests();
        assert.ok(registry().approximation instanceof HeuristicTokenCounter);
        const reading = await registry().approximation.countText("abcd");
        assert.deepEqual(reading, { tokenCount: 2, estimated: true });
        // forFamily("heuristic") 走预注册工厂，同样可用。
        const viaFamily = registry().forFamily("heuristic", counterFactoryDeps());
        assert.ok(viaFamily != null);
        assert.deepEqual(await viaFamily.countText("abcd"), { tokenCount: 2, estimated: true });
    });

    it("mount 多家族共存：各家族 forFamily 均可用，core 预注册 heuristic 不被冲掉", () => {
        mountTokenizerRegistryForTests({ families: { tiktoken: fakeCounterFactory("tiktoken").factory, claude: fakeCounterFactory("claude").factory } });
        assert.ok(registry().forFamily("tiktoken", counterFactoryDeps()) != null);
        assert.ok(registry().forFamily("claude", counterFactoryDeps()) != null);
        assert.ok(registry().forFamily("heuristic", counterFactoryDeps()) != null, "core 预注册 heuristic 与驱动家族共存");
    });

    it("clearForTests 清空驱动注册的家族，仅保留 core 预注册 heuristic（残留会令同进程后续用例假绿）", () => {
        mountTokenizerRegistryForTests({ families: { tiktoken: fakeCounterFactory("tiktoken").factory } });
        assert.ok(registry().forFamily("tiktoken", counterFactoryDeps()) != null, "夹具前提：复位前 tiktoken 已注册");
        mountTokenizerRegistryForTests();
        assert.equal(registry().forFamily("tiktoken", counterFactoryDeps()), null, "驱动注册的家族复位后必须消失");
        assert.ok(registry().forFamily("heuristic", counterFactoryDeps()) != null, "core 字符折算预注册复位后仍可用");
    });
});

describe("core 字符折算 approximation（T-T2 对拍：ceil(len/3.35) 口径不漂移）", () => {
    const counter = new HeuristicTokenCounter();

    const cases: Array<[string, string]> = [
        ["空串", ""],
        ["纯 ascii", "hello world twelve"],
        ["中文正文", "夜色如水，林间小径上落满了枯叶。她停下脚步，抬头望向灯火。"],
        ["中英混合长文", "She 望向灯火 count 别停 tokens 继续走 1234567890 end."],
    ];

    for (const [name, text] of cases) {
        it(`T-T2: ${name} → countText 与 ceil(text.length/3.35) 逐值一致`, async () => {
            const reading = await counter.countText(text);
            assert.equal(reading.tokenCount, Math.ceil(text.length / CHARACTERS_PER_TOKEN_RATIO));
            assert.equal(reading.estimated, true, "字符折算恒为估算档（不是任何模型自身的真分词器）");
        });
    }
});

describe("resolveTokenizerFamily（F1：模型→家族解析表，core 单源回归）", () => {
    const cases: Array<[string, string]> = [
        ["openai/claude-3-5-sonnet", "claude"],
        ["gemini-2.0-flash", "gemma"],
        ["gpt-4o-mini", "tiktoken"],
        ["gpt-5.2", "tiktoken"],
        ["gpt-6", "tiktoken"],
        ["my-custom/foo", "heuristic"],
        ["anthropic/claude-3-opus", "claude"],
        // 2026-12 收窄：已移除家族的模型名落 heuristic（cl100k 近似）。
        ["meta-llama/Llama-3-70b", "heuristic"],
        ["mistral-large", "heuristic"],
        ["qwen2.5-72b", "qwen2"],
        ["command-r-plus", "heuristic"],
        ["glm-4.6", "glm"],
        ["deepseek-chat", "deepseek"],
    ];

    for (const [model, expected] of cases) {
        it(`F1: ${model} → ${expected}`, () => {
            assert.equal(TokenizerFamilyResolver.resolve(model), expected);
        });
    }

    it("override 非 auto 时跳过子串表（heuristic 强制与家族强制）", () => {
        assert.equal(TokenizerFamilyResolver.resolve("openai/gpt-4o", "heuristic"), "heuristic");
        assert.equal(TokenizerFamilyResolver.resolve("anthropic/claude-3", "tiktoken"), "tiktoken");
    });

    it("toTiktokenModel：gpt / o 系落到对应编码表，都不认识回落 gpt-3.5-turbo", () => {
        const cases: Array<[string, string]> = [
            ["gpt-3.5-turbo-0301", "gpt-3.5-turbo-0301"],
            ["gpt-6", "o1"],
            ["gpt-5", "gpt-5"],
            ["openai/gpt-4o-mini", "gpt-4o"],
            ["gpt-4.1-mini", "gpt-4o"],
            ["gpt-4-32k", "gpt-4-32k"],
            ["o3-mini", "o1"],
            ["o1", "o1"],
            ["provider/o3.max", "o1"],
            ["o3-provider", "gpt-3.5-turbo"],
            ["gpt-4", "gpt-4"],
            ["gpt-3.5-turbo", "gpt-3.5-turbo"],
            ["text-davinci-003", "gpt-3.5-turbo"],
            ["my-custom/foo", "gpt-3.5-turbo"],
            ["anthropic/claude-3", "gpt-3.5-turbo"],
        ];
        for (const [model, expected] of cases) {
            assert.equal(TokenizerFamilyResolver.toTiktokenModel(model), expected, model);
        }
    });

    it("家族判定与编码表同表：toTiktokenModel 命中 gpt / o 系规则的模型，resolve 必为 tiktoken", () => {
        for (const model of ["gpt-3.5-turbo-0301", "gpt-6", "gpt-5.2", "gpt-4o-mini", "gpt-4.1", "gpt-4-32k", "o1-preview", "o3-mini", "o1", "o3", "gpt-4", "gpt-3.5-turbo", "code-davinci-002"]) {
            assert.equal(TokenizerFamilyResolver.resolve(model), "tiktoken", model);
        }
    });
});
