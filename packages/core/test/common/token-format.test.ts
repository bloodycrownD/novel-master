/**
 * token 占用来源记号（badge）与完整占用标签的单测（T-LB1/T-LB2）。
 *
 * 标签只有两档：`服务商 =`（基线是服务商返回的真实 usage）与 `启发式 ≈`
 * （九桶权重估，gpt 起点权重不单独成档）。badge 映射的唯一事实来源在
 * `TokenFormat.sourceBadge`；本测试钉住映射与标签拼接。
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { TokenFormat } from "../../src/api/common/tokenizer/token-format.js";
// 公开子路径直出的同一个 namespace（从 @novel-master/core/common 出，单源直连）。
import { TokenFormat as TokenFormatViaCommon } from "@novel-master/core/common";

describe("TokenFormat.sourceBadge（T-LB1 两档映射）", () => {
    it("provider → 服务商 =（基线为服务商返回的真实 usage）", () => {
        assert.deepEqual(TokenFormat.sourceBadge("provider"), { mark: "服务商", connector: "=" });
    });

    it("heuristic → 启发式 ≈（九桶权重估，没学过也是 gpt 起点权重，不单独成档）", () => {
        assert.deepEqual(TokenFormat.sourceBadge("heuristic"), { mark: "启发式", connector: "≈" });
    });

    it("public/common 再导出与真身同源（单源，不是第二份实现）", () => {
        assert.equal(TokenFormatViaCommon, TokenFormat);
    });
});

describe("TokenFormat.contextUsageLabel（T-LB2 完整标签格式）", () => {
    it("有窗口：{mark} {connector} {cur} / {cw} ({pct}%)，单位小写 k/m", () => {
        // 55000/128000 = 42.97% → 43；服务商 = 55k / 128k (43%)。
        assert.equal(TokenFormat.contextUsageLabel(55_000, 128_000, TokenFormat.sourceBadge("provider")), "服务商 = 55k / 128k (43%)");
        assert.equal(TokenFormat.contextUsageLabel(2_400_000, 128_000, TokenFormat.sourceBadge("provider")), "服务商 = 2.4m / 128k (999%)");
    });

    it("pct 封顶 999", () => {
        assert.equal(TokenFormat.contextUsageLabel(2_000_000, 1_000, TokenFormat.sourceBadge("heuristic")), "启发式 ≈ 2m / 1k (999%)");
    });

    it("无窗口：{mark} {connector} {X} tokens", () => {
        assert.equal(TokenFormat.contextUsageLabel(2_345, undefined, TokenFormat.sourceBadge("heuristic")), "启发式 ≈ 2.3k tokens");
        // 窗口非法（<=0）按未知处理。
        assert.equal(TokenFormat.contextUsageLabel(327, 0, TokenFormat.sourceBadge("provider")), "服务商 = 327 tokens");
    });

    it("badge 缺省 → 无前缀形态", () => {
        assert.equal(TokenFormat.contextUsageLabel(64_000, 128_000), "64k / 128k (50%)");
        assert.equal(TokenFormat.contextUsageLabel(327), "327 tokens");
    });

    it("非法 count → 显示 —（有/无窗口、有/无 badge 一致）", () => {
        assert.equal(TokenFormat.contextUsageLabel(Number.NaN, 128_000), "—");
        assert.equal(TokenFormat.contextUsageLabel(-1, undefined, TokenFormat.sourceBadge("provider")), "服务商 = —");
        assert.equal(TokenFormat.count(Number.NaN), "—");
    });
});
