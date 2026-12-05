/**
 * T9 (spec §测试策略): global `tokenCounter.mode` must have no public preferences read path.
 * Per-model `tokenCounterMode` validation helpers remain exported; only the preferences loader is banned.
 */
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import * as core from "@novel-master/core";
import * as provider from "@novel-master/core/provider";
import * as tokenizerPub from "@novel-master/core/tokenizer";
import * as tokenizer from "../../../src/infra/tokenizer/index.js";
import * as readPref from "../../../src/infra/tokenizer/logic/read-token-counter-mode-pref.js";
import {  TOKEN_COUNTER_MODE_OPTIONS, TOKEN_COUNTER_MODE_SELECT_OPTIONS  } from "../../../src/domain/provider/model/token-counter-mode-options.js";

const BANNED_EXPORTS = ["readTokenCounterModeFromPreferences"] as const;

function assertNotExported(
    mod: Record<string, unknown>,
    exportName: (typeof BANNED_EXPORTS)[number],
    label: string,
): void {
    assert.equal(
        mod[exportName],
        undefined,
        `${exportName} must not be exported from ${label}`,
    );
}

describe("T9 tokenCounter.mode no public read path", () => {
    for (const name of BANNED_EXPORTS) {
        it(`${name} is not exported from @novel-master/core`, () => {
            assertNotExported(core as Record<string, unknown>, name, "@novel-master/core");
        });

        it(`${name} is not exported from infra/tokenizer`, () => {
            assertNotExported(
                tokenizer as Record<string, unknown>,
                name,
                "infra/tokenizer",
            );
        });

        it(`${name} is not exported from read-token-counter-mode-pref module`, () => {
            assertNotExported(
                readPref as Record<string, unknown>,
                name,
                "read-token-counter-mode-pref",
            );
        });
    }

    it("saved-model validation helpers are not exported from main entry", () => {
        const mainEntry = core as Record<string, unknown>;
        assert.equal(mainEntry.parseTokenCounterModePref, undefined);
        assert.equal(mainEntry.isValidTokenCounterModePref, undefined);
        assert.equal(mainEntry.TOKEN_COUNTER_MODE_PREF_KEY, undefined);
    });

    it("saved-model 校验只剩 isValid 走 tokenizer 公开面，解析器与 pref 键已收窄", () => {
        // isValidTokenCounterModePref 已从 provider 门面撤到 tokenizer 公开面；
        // provider 上它与解析器、pref 键一样保持 undefined。
        const tokenizerSurface = tokenizerPub as Record<string, unknown>;
        assert.equal(typeof (tokenizerSurface.TokenCounterModePref as { isValid?: unknown } | undefined)?.isValid, "function");
        const pub = provider as Record<string, unknown>;
        assert.equal(pub.isValidTokenCounterModePref, undefined);
        assert.equal(pub.parseTokenCounterModePref, undefined);
        assert.equal(pub.TOKEN_COUNTER_MODE_PREF_KEY, undefined);
    });
});

describe("T-S8 heuristic removed from user-selectable options", () => {
    it("TOKEN_COUNTER_MODE_OPTIONS no longer lists heuristic", () => {
        assert.equal(
            (TOKEN_COUNTER_MODE_OPTIONS as readonly string[]).includes("heuristic"),
            false,
        );
        // 2026-12 收窄后保留四项核心选项
        assert.deepEqual([...TOKEN_COUNTER_MODE_OPTIONS], [
            "auto",
            "tiktoken",
            "claude",
            "gemma",
        ]);
    });

    it("TOKEN_COUNTER_MODE_SELECT_OPTIONS no longer lists heuristic", () => {
        const values = TOKEN_COUNTER_MODE_SELECT_OPTIONS.map((o) => o.value);
        assert.equal(values.includes("heuristic"), false);
        assert.equal(values.includes("auto"), true);
    });

    it("TokenCounterModePref.parse normalizes legacy 'heuristic' to 'auto'", () => {
        assert.equal(readPref.TokenCounterModePref.parse("heuristic"), "auto");
        // 其他正常值不受影响
        assert.equal(readPref.TokenCounterModePref.parse("tiktoken"), "tiktoken");
        assert.equal(readPref.TokenCounterModePref.parse("auto"), "auto");
    });

    it("TokenCounterModePref.parse 已移除家族/未知值回退 auto（存量偏好不抛错）", () => {
        // 2026-12 收窄移除九家族：存量库里存的 llama3/mistral 读出来归一化 auto。
        assert.equal(readPref.TokenCounterModePref.parse("llama3"), "auto");
        assert.equal(readPref.TokenCounterModePref.parse("mistral"), "auto");
        assert.equal(readPref.TokenCounterModePref.parse("not-a-mode"), "auto");
    });

    it("TokenCounterModePref.isValid 仍接受 'heuristic'（宽容旧数据），已移除家族拒绝（写入校验）", () => {
        assert.equal(readPref.TokenCounterModePref.isValid("heuristic"), true);
        assert.equal(readPref.TokenCounterModePref.isValid("tiktoken"), true);
        assert.equal(readPref.TokenCounterModePref.isValid("llama3"), false);
        assert.equal(readPref.TokenCounterModePref.isValid("mistral"), false);
    });
});
