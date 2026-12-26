import {  describe, it  } from "node:test";
import assert from "node:assert/strict";
import {  ModelSettingsJson  } from "../../src/internal/domain/model/provider/model-settings-from-json.js";
import {  ModelDefaultSettingsFactory  } from "../../src/internal/domain/component/model/model-default-settings.factory.js";
import {  ModelSettings  } from "../../src/api/model/provider/model-settings.js";

function readSettings(raw: unknown): ModelSettings {
    const parsed = ModelSettingsJson.fromJson(raw);
    if (!parsed.ok) {
        assert.fail(parsed.error.message);
    }
    return parsed.value;
}

describe("savedModelSettings schema", () => {
    it("v1 文档读入后升为 v2 内存形态且 thinkingLevel 默认关", () => {
        const settings = readSettings({ schemaVersion: 1, contextWindowTokens: 128_000, sampling: { enabled: false } });
        assert.equal(settings.schemaVersion, 2);
        assert.equal(settings.internal.contextWindowTokens, 128_000);
        assert.equal(ModelSettings.thinkingLevel(settings), "off");
    });

    it("带已移除旧键 tokenCounterMode 的存量设置仍读得出来（v1 顶层与 v2 internal 两形态）", () => {
        // tokenCounterMode 已随启发式 token 估算重构删除：读入口剥掉旧键而不是拒绝——
        // 拒绝（strict 报未知键）会让带旧键的存量 settings_json 整条读不出来。
        const v1 = readSettings({ schemaVersion: 1, contextWindowTokens: 128_000, sampling: { enabled: false }, tokenCounterMode: "tiktoken" });
        assert.equal(v1.internal.contextWindowTokens, 128_000);
        assert.equal(v1.generation.sampling.enabled, false);
        const v2 = readSettings({ schemaVersion: 2, internal: { contextWindowTokens: 128_000, tokenCounterMode: "gemma" }, generation: { sampling: { enabled: false } } });
        assert.equal(v2.internal.contextWindowTokens, 128_000);
        assert.equal(v2.generation.thinkingLevel, "off");
        const garbage = readSettings({ schemaVersion: 2, internal: { contextWindowTokens: 128_000, tokenCounterMode: "not-a-mode" }, generation: { sampling: { enabled: true } } });
        assert.equal(garbage.generation.sampling.enabled, true);
    });

    it("剥掉的旧键不回流写盘：round-trip 输出不再带 tokenCounterMode", () => {
        const legacy = readSettings({ schemaVersion: 2, internal: { contextWindowTokens: 128_000, tokenCounterMode: "tiktoken" }, generation: { sampling: { enabled: false }, thinkingLevel: "high" } });
        const json = ModelSettingsJson.toJson(legacy);
        assert.equal("tokenCounterMode" in json.internal, false);
        assert.equal(readSettings(json).internal.contextWindowTokens, 128_000);
    });

    it("写盘仅输出 v2，新建默认 thinkingLevel 为高", () => {
        const json = ModelSettingsJson.toJson(ModelDefaultSettingsFactory.of("gpt-4o"));
        assert.equal(json.schemaVersion, 2);
        assert.ok("internal" in json);
        assert.ok("generation" in json);
        assert.equal(json.generation.thinkingLevel, "high");
        assert.equal("tokenCounterMode" in json.internal, false);
    });

    it("v2 缺 thinkingLevel 时默认为 off", () => {
        const settings = readSettings({ schemaVersion: 2, internal: { contextWindowTokens: 128_000 }, generation: { sampling: { enabled: false } } });
        assert.equal(ModelSettings.thinkingLevel(settings), "off");
    });

    it("dev-only：旧 thinking.enabled 映射为 thinkingLevel", () => {
        const settings = readSettings({ schemaVersion: 2, internal: { contextWindowTokens: 128_000 }, generation: { sampling: { enabled: false }, thinking: { enabled: true } } });
        assert.equal(ModelSettings.thinkingLevel(settings), "medium");

        const off = readSettings({ schemaVersion: 2, internal: { contextWindowTokens: 128_000 }, generation: { sampling: { enabled: false }, thinking: { enabled: false } } });
        assert.equal(ModelSettings.thinkingLevel(off), "off");
    });

    it("v2 round-trip thinkingLevel", () => {
        const defaults = ModelDefaultSettingsFactory.of("gpt-4o");
        const settings = { ...defaults, generation: { ...defaults.generation, thinkingLevel: "high" as const } };
        const parsed = readSettings(ModelSettingsJson.toJson(settings));
        assert.equal(ModelSettings.thinkingLevel(parsed), "high");
    });
});
