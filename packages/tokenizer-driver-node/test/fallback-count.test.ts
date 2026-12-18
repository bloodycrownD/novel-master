/**
 * 兜底计数（stream-metrics-native ④）：真 tokenizer 加载失败 / 编码表建不起来时，
 * 读数到底从哪来。
 *
 * 这组用例守的是**两级降级顺序**与**兜底单份**：
 * 1. 家族 tokenizer 加载失败 → 退到默认 cl100k **真计数**（不再直接折算）；
 * 2. 连 cl100k 表都建不起来 → 才退到最后一级的字符折算；
 * 3. 两级降级只住在 approximation counter 一处——web / SP 家族的失败路径委托它，
 *    不再有各自的私有 fallbackCount 副本。
 * 三件事都容易被「顺手改回去」，所以都显式钉住。
 */
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { before, describe, it } from "node:test";

import { CHARACTERS_PER_TOKEN_RATIO } from "@novel-master/core/common";
import { TokenizerRegistry } from "@novel-master/core/driver/nmtp";
import { PromptLlmInputCount } from "../../core/dist/internal/domain/manager/tokenizer/count-prompt-llm-input.manager.js";
import { PromptBuilder } from "../../core/dist/internal/domain/manager/prompt/render-prompt.manager.js";
import { TokenCountTools } from "../../core/dist/internal/domain/component/tokenizer/token-count-tools-serializer.js";
import { EncodingCache } from "../src/impl/encoding-cache.js";
import { ApproximationCounter } from "../src/impl/approximation-counter.js";
import { SentencepieceFamilyCounter } from "../src/impl/sentencepiece-family-counter.js";
import { WebTokenizerFamilyCounter, type WebTokenizerFamily } from "../src/impl/web-tokenizer-family-counter.js";
import { TokenizerNodeRegisterForTests } from "../src/register-for-tests.js";
// 绑核心登记表（与同目录 count-prompt-llm-input.test 同款）：兜底计数经近似链管理器行取，计数编排要取行。
import "../../core/dist/api/registry/core-services.js";

// di 整改随迁（只改引用路径/构造方式，期望值不变）：PromptLlmInputCount 对象字面量
// 补成类，本地绑无参实例；serializePromptLlmInput 并进 PromptBuilder.cliText
// （render-prompt.manager），无参构造后绑方法，与原单例语义一致。
const promptLlmInputCount = new PromptLlmInputCount();
const serializePromptLlmInput: PromptBuilder["cliText"] = (...args) => new PromptBuilder().cliText(...args);

/** 一段中文正文：字符折算在它上面低估得最明显。 */
const CHINESE =
    "他把伞收了，窗外的雨顺着玻璃往下淌，街灯在水洼里碎成一片橙。".repeat(20);

/** node 驱动的资产表对这个家族没有条目 ⇒ 加载必然失败 ⇒ 必走兜底。 */
const UNKNOWN_FAMILY = "no-such-family" as unknown as WebTokenizerFamily;

describe("兜底计数口径", () => {
    before(() => {
        TokenizerNodeRegisterForTests.registerForTests();
    });

    it("F1: web 家族加载失败 → 默认 cl100k 真计数（非字符折算）", async () => {
        const reading = await new WebTokenizerFamilyCounter(UNKNOWN_FAMILY).countText(CHINESE);
        assert.equal(reading.estimated, true);
        assert.equal(reading.tokenCount, EncodingCache.countText(CHINESE));
        assert.ok(
            reading.tokenCount > Math.ceil(CHINESE.length / CHARACTERS_PER_TOKEN_RATIO) * 3,
            `web 兜底 ${reading.tokenCount} 应远大于字符折算`,
        );
    });

    it("F2: sentencepiece 家族加载失败 → 默认 cl100k 真计数（非字符折算）", async () => {
        // 失败注入：坏资产根让 `.model` 加载 ENOENT（SP 家族现仅 gemma 一族，
        // 默认资产根下会真加载成功，必须显式制造故障）。
        TokenizerNodeRegisterForTests.registerForTests(join(tmpdir(), "nm-no-such-tokenizer-assets"));
        try {
            const reading = await new SentencepieceFamilyCounter().countText(CHINESE);
            assert.equal(reading.estimated, true);
            assert.equal(reading.tokenCount, EncodingCache.countText(CHINESE));
            assert.ok(
                reading.tokenCount > Math.ceil(CHINESE.length / CHARACTERS_PER_TOKEN_RATIO) * 3,
                `sentencepiece 兜底 ${reading.tokenCount} 应远大于字符折算`,
            );
        } finally {
            TokenizerNodeRegisterForTests.registerForTests();
        }
    });

    it("F3: approximation counter 单份——cl100k 优先读数与 EncodingCache 同源", async () => {
        // web / SP 的降级委托与 heuristic 家族主路径共用这一个实现：读数与
        // EncodingCache.countText（整串增量口径）逐值一致，estimated 恒 true。
        const reading = await new ApproximationCounter().countText(CHINESE);
        assert.equal(reading.estimated, true);
        assert.equal(reading.tokenCount, EncodingCache.countText(CHINESE));
    });

    it("F4: 连 cl100k 表都建不起来 → 才退到最后一级的字符折算", async () => {
        // 注入「构造必失败」的编码表工厂，复现 ranks 资源缺失这类环境级故障。
        EncodingCache.__setFactoryForTests(() => {
            throw new Error("boom: encoding table unavailable");
        });
        try {
            assert.equal(EncodingCache.countText(CHINESE), null);

            const layout = { system: CHINESE, persist: [], dynamic: [] };
            const ctx = { workplaceDisplay: "", messages: [] };
            const counted = await promptLlmInputCount.count({
                layout,
                ctx,
                savedModelId: "openai/my-custom/foo",
                registry: TokenizerRegistry,
            });
            if (!counted.ok) {
                assert.fail(counted.error.message);
            }
            const result = counted.value;
            const serializedResult = await serializePromptLlmInput(layout, ctx);
            if (!serializedResult.ok) {
                assert.fail(serializedResult.error.message);
            }
            const serialized = serializedResult.value + TokenCountTools.serialize(undefined);

            assert.equal(result.counterKind, "heuristic");
            assert.equal(result.estimated, true);
            assert.equal(
                result.tokenCount,
                Math.ceil(serialized.length / CHARACTERS_PER_TOKEN_RATIO),
            );
        } finally {
            // 还原真实构造器（会顺带作废缓存），别把故障留给后续用例。
            EncodingCache.__setFactoryForTests(null);
        }
    });
});
