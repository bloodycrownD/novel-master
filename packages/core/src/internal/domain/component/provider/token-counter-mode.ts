/**
 * Resolves per-model token counter override from saved model settings.
 *
 * @module domain/component/provider/token-counter-mode
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import type { TokenizerOverride } from "@/api/model/tokenizer/tokenizer-override.js";

/** 读口只需 getTokenCounterMode 这一个能力（就地结构化窄切片，不耦合服务端口类型）。 */
type TokenCounterModeReader = {
    getTokenCounterMode(savedModelId: string): Promise<Result<TokenizerOverride, AppError>>;
};
type TokenCounterModeResult = Promise<Result<TokenizerOverride, AppError>>;

/** per-model token counter 解析集合（service-rules §5.2 自 api/service/provider/impl 迁入的纯规则）。 */
export const TokenCounterMode = {
    /**
   * Returns saved model token counter mode, or `"auto"` when model is unknown;
   * 读口失败沿 `Result.err` 透传（五期门⑦）。
   */
    async resolveForModel(providerModels: TokenCounterModeReader, savedModelId: string | null | undefined): TokenCounterModeResult {
        if (savedModelId == null || savedModelId === "") {
            return Result.ok("auto");
        }
        return providerModels.getTokenCounterMode(savedModelId);
    },
} as const;
