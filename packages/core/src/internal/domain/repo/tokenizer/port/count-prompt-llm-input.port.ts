/**
 * 计数契约类型（参数/结果，manager 编排消费；契约成员实引 model 类型与 repo 层端口
 * Pick，契约随接口走才不造向上引用）。
 *
 * @module domain/repo/tokenizer/port/count-prompt-llm-input.port
 */

import type { TokenCounterKind, TokenizerFamily } from "@/internal/domain/model/tokenizer/tokenizer-family.js";

export interface PromptTokenCountResult {
    readonly tokenCount: number;
    readonly counterKind: TokenCounterKind;
    readonly estimated: boolean;
    readonly savedModelId: string;
    readonly vendorModelId: string;
    readonly tokenizerFamily: TokenizerFamily;
}
