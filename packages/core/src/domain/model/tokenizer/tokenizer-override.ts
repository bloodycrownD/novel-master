/**
 * 分词家族覆盖值：用户对单个模型指定的计数家族（`auto` = 走家族解析表）。
 *
 * @module domain/model/tokenizer/tokenizer-override
 */

import type { TokenizerFamily } from "./token-counter.port.js";

export type TokenizerOverride = TokenizerFamily | "auto" | "heuristic";
