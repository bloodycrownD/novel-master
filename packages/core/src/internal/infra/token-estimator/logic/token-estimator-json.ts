/**
 * 累加器 JSON 编解码：模型列 `token_estimator_json` 的读写两侧。
 *
 * 序列化前用结构校验拦截 NaN / Infinity（JSON 通道会把它们静默写成 null，
 * 污染矩阵）；解析侧坏结构、非有限数、版本不符一律回 null，读侧按空累加器
 * 处理并记日志，不能让模型不可用。
 *
 * @module internal/infra/token-estimator/logic/token-estimator-json
 */

import { Result } from "@/api/common/errors/result.js";
import { assert } from "@/api/common/util/assert.js";
import { Json } from "@/api/common/util/json.js";
import { TokenEstimatorAccumulator, type TokenEstimatorState } from "./token-estimator-accumulator.js";

export const TokenEstimatorJson = {
    /** 状态 → JSON 文本；状态含非有限数是不变量破坏（写入侧的编程错误），assert 拦截。 */
    // nm-style: keep-public — JSON 列写侧不变量：与 parse 成对的序列化口，assert 把住「非法累加器（NaN / Infinity）不得写进 JSON 列」的持久化不变量。
    serialize: (state: TokenEstimatorState): string => {
        assert(TokenEstimatorAccumulator.isValid(state), "token estimator state 结构损坏或含 NaN / Infinity，拒绝序列化");
        return JSON.stringify(state);
    },

    /** JSON 文本或已解析对象 → 状态；坏输入（解析失败、坏结构、NaN、版本不符）回 null。 */
    parse: (json: unknown): TokenEstimatorState | null => {
        const parsed = typeof json === "string" ? Json.parseText(json) : Result.ok(json);
        return parsed.ok && TokenEstimatorAccumulator.isValid(parsed.value) ? parsed.value : null;
    },
} as const;
