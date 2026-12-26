/**
 * token 占用来源记号（badge）与完整占用标签的单测（T-LB1/T-LB2，两档版）。
 *
 * badge 映射此前散在 desktop main service、desktop renderer 的
 * SessionDetailDrawer、mobile service 三处各写一遍三元表达式，改一处忘另两处
 * 就会出现「主进程标签与 chip 打架」。本测试钉住 core 侧这份唯一事实来源。
 *
 * 真分词器退役后来源只有两档（启发式估算重构拍板）：`服务商 =`（基线是服务商
 * 返回的真实 usage）与 `启发式 ≈`（按九桶权重估，gpt 起点权重兜底、不单独成档）。
 */
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";

import {  TokenFormat  } from "../../../src/api/common/tokenizer/token-format.js";
// 公开子路径直出的同一个 namespace（p22 起从 @novel-master/core/common 出，单源直连）。
import {  TokenFormat as TokenFormatViaProvider  } from "@novel-master/core/common";

describe("TokenFormat.sourceBadge（T-LB1 两档映射）", () => {
    it("source=provider → 服务商 =（服务商返回的真实 usage 基线）", () => {
        assert.deepEqual(TokenFormat.sourceBadge("provider"), {
            mark: "服务商",
            connector: "=",
        });
    });

    it("source=heuristic → 启发式 ≈（九桶权重估，gpt 起点权重兜底不单独成档）", () => {
        assert.deepEqual(TokenFormat.sourceBadge("heuristic"), {
            mark: "启发式",
            connector: "≈",
        });
    });

    it("public/provider 再导出与 common 真身同源（单源，不是第二份实现）", () => {
        assert.equal(TokenFormatViaProvider, TokenFormat);
    });
});

describe("TokenFormat.contextUsageLabel（T-LB2 完整标签格式）", () => {
    it("有窗口：{mark} {connector} {cur} / {cw} ({pct}%)，单位小写 k/m（2026-09-29 拍板）", () => {
        // 55000/128000 = 42.97% → 43；55k / 128k (43%)。
        assert.equal(
            TokenFormat.contextUsageLabel(
                55_000,
                128_000,
                TokenFormat.sourceBadge("provider"),
            ),
            "服务商 = 55k / 128k (43%)",
        );
        assert.equal(
            TokenFormat.contextUsageLabel(
                2_400_000,
                128_000,
                TokenFormat.sourceBadge("heuristic"),
            ),
            "启发式 ≈ 2.4m / 128k (999%)",
        );
    });

    it("pct 封顶 999（同旧实现）", () => {
        assert.equal(
            TokenFormat.contextUsageLabel(
                2_000_000,
                1_000,
                TokenFormat.sourceBadge("heuristic"),
            ),
            "启发式 ≈ 2m / 1k (999%)",
        );
    });

    it("无窗口：{mark} {connector} {X} tokens", () => {
        assert.equal(
            TokenFormat.contextUsageLabel(
                2_345,
                undefined,
                TokenFormat.sourceBadge("heuristic"),
            ),
            "启发式 ≈ 2.3k tokens",
        );
        // 窗口非法（<=0）按未知处理。
        assert.equal(
            TokenFormat.contextUsageLabel(
                327,
                0,
                TokenFormat.sourceBadge("provider"),
            ),
            "服务商 = 327 tokens",
        );
    });

    it("badge 缺省 → 无前缀形态（旧调用方纯数字场景）", () => {
        assert.equal(TokenFormat.contextUsageLabel(64_000, 128_000), "64k / 128k (50%)");
        assert.equal(TokenFormat.contextUsageLabel(327), "327 tokens");
    });

    it("非法 count → 显示 —（有/无窗口、有/无 badge 一致）", () => {
        assert.equal(TokenFormat.contextUsageLabel(Number.NaN, 128_000), "—");
        assert.equal(
            TokenFormat.contextUsageLabel(
                -1,
                undefined,
                TokenFormat.sourceBadge("provider"),
            ),
            "服务商 = —",
        );
        assert.equal(TokenFormat.count(Number.NaN), "—");
    });

    it("formatContextUsageLabel 传 badge 对象时输出前缀形态（无 ~ 前缀、无 estimated 参数）", () => {
        assert.equal(
            TokenFormat.contextUsageLabel(64_000, 128_000, {
                mark: "服务商",
                connector: "=",
            }),
            "服务商 = 64k / 128k (50%)",
        );
    });
});
