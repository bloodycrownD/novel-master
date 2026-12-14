import {  describe, it  } from "node:test";
import assert from "node:assert/strict";
import {  SavedModelSettingsJson  } from "../../src/internal/domain/model/provider/saved-model-settings-from-json.js";
import {  DefaultSavedModelSettings  } from "../../src/internal/domain/manager/provider/default-saved-model-settings.manager.js";
import {  SavedModelSettings  } from "../../src/api/model/provider/saved-model-settings.js";
import {  freshCore, getInternalRow  } from "../helpers/fresh-core.js";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";

// di 测试改道（对象装配方案「测试」节）：DefaultSavedModelSettings 补成类登记内部行
// defaultSavedModelSettings，静态调用改取行后调实例方法（无依赖，freshCore 只为绑定 CoreContainer）。
freshCore({} as TdbcConnection);
const defaultSavedModelSettings: DefaultSavedModelSettings = getInternalRow("defaultSavedModelSettings");

function readSettings(raw: unknown): SavedModelSettings {
    const parsed = SavedModelSettingsJson.fromJson(raw);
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
        assert.equal(SavedModelSettings.tokenCounterMode(settings), "auto");
        assert.equal(SavedModelSettings.thinkingLevel(settings), "off");
    });

    it("缺失 tokenCounterMode 时默认为 auto", () => {
        const settings = readSettings({ schemaVersion: 1, contextWindowTokens: 128_000, sampling: { enabled: false } });
        assert.equal(SavedModelSettings.tokenCounterMode(settings), "auto");
    });

    it("未知/已移除家族的 tokenCounterMode 读取时回退 auto 不抛错", () => {
        // 2026-12 收窄移除九家族：读路径不再 refine 拒绝（拒绝会让旧库整条设置
        // 读不出来），任何未知值经 parse 归一化 auto；写入侧由 service 的
        // isValid 补丁校验兜住。
        const v1Legacy = readSettings({ schemaVersion: 1, contextWindowTokens: 128_000, sampling: { enabled: false }, tokenCounterMode: "llama3" });
        assert.equal(SavedModelSettings.tokenCounterMode(v1Legacy), "auto");
        const v2Removed = readSettings({ schemaVersion: 2, internal: { contextWindowTokens: 128_000, tokenCounterMode: "mistral" }, generation: { sampling: { enabled: false } } });
        assert.equal(SavedModelSettings.tokenCounterMode(v2Removed), "auto");
        const garbage = readSettings({ schemaVersion: 1, contextWindowTokens: 128_000, sampling: { enabled: false }, tokenCounterMode: "not-a-mode" });
        assert.equal(SavedModelSettings.tokenCounterMode(garbage), "auto");
    });

    it("v2 文档 round-trip tokenCounterMode", () => {
        const defaults = defaultSavedModelSettings.of("gpt-4o");
        const settings = { ...defaults, internal: { ...defaults.internal, tokenCounterMode: "gemma" as const } };
        const json = SavedModelSettingsJson.toJson(settings);
        assert.equal(json.schemaVersion, 2);
        assert.equal(json.internal.tokenCounterMode, "gemma");
        const parsed = readSettings(json);
        assert.equal(SavedModelSettings.tokenCounterMode(parsed), "gemma");
    });

    it("写盘仅输出 v2，新建默认 thinkingLevel 为高", () => {
        const json = SavedModelSettingsJson.toJson(defaultSavedModelSettings.of("gpt-4o"));
        assert.equal(json.schemaVersion, 2);
        assert.ok("internal" in json);
        assert.ok("generation" in json);
        assert.equal(json.generation.thinkingLevel, "high");
    });

    it("v2 缺 thinkingLevel 时默认为 off", () => {
        const settings = readSettings({ schemaVersion: 2, internal: { contextWindowTokens: 128_000, tokenCounterMode: "auto" }, generation: { sampling: { enabled: false } } });
        assert.equal(SavedModelSettings.thinkingLevel(settings), "off");
    });

    it("dev-only：旧 thinking.enabled 映射为 thinkingLevel", () => {
        const settings = readSettings({ schemaVersion: 2, internal: { contextWindowTokens: 128_000, tokenCounterMode: "auto" }, generation: { sampling: { enabled: false }, thinking: { enabled: true } } });
        assert.equal(SavedModelSettings.thinkingLevel(settings), "medium");

        const off = readSettings({ schemaVersion: 2, internal: { contextWindowTokens: 128_000, tokenCounterMode: "auto" }, generation: { sampling: { enabled: false }, thinking: { enabled: false } } });
        assert.equal(SavedModelSettings.thinkingLevel(off), "off");
    });

    it("v2 round-trip thinkingLevel", () => {
        const defaults = defaultSavedModelSettings.of("gpt-4o");
        const settings = { ...defaults, generation: { ...defaults.generation, thinkingLevel: "high" as const } };
        const parsed = readSettings(SavedModelSettingsJson.toJson(settings));
        assert.equal(SavedModelSettings.thinkingLevel(parsed), "high");
    });
});
