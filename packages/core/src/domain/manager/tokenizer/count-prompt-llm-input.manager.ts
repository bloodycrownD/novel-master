/**
 * Unified prompt token count — delegates to NMTP driver registry.
 *
 * @module domain/manager/tokenizer/count-prompt-llm-input
 */

import type { AppError } from "@/errors/app-error.js";
import { Result } from "@/errors/either.js";
import { TokenizerRegistry } from "./registry.manager.js";
import { TokenizerFamilyResolver } from "@/domain/component/tokenizer/resolve-tokenizer-family.js";
import { serializePromptLlmInput } from "../prompt/serialize-prompt-llm-input.manager.js";
import { TokenCountTools } from "@/domain/component/tokenizer/serialize-tools-for-token-count.js";
import type { SavedModelRepository } from "@/domain/repo/provider/port/saved-model.port.js";
import type { CountPromptLlmInputParams, PromptTokenCountResult } from "@/domain/repo/tokenizer/port/count-prompt-llm-input.port.js";

/** 计数契约类型本体在 repo/tokenizer/port/count-prompt-llm-input.port（随驱动接口同居）；此处 re-export 保持既有导入路径。 */
export type { CountPromptLlmInputParams, PromptTokenCountResult };

export const PromptLlmInputCount = {
    /**
   * Counts tokens for a full prompt via registered NMTP driver (assembly serialize).
   */
    // nm-style: keep-local — 单行转手但负责解析驱动注册表单例（隔离不稳定依赖），调用点不应各自查 registry。
    async count(params: CountPromptLlmInputParams): Promise<Result<PromptTokenCountResult, AppError>> {
        return TokenizerRegistry.resolve().countPromptLlmInput(params);
    },

    async resolveVendorModelIdFromSaved(savedModelId: string, savedModels?: Pick<SavedModelRepository, "findById">): Promise<string> {
        if (savedModels == null) {
            return savedModelId;
        }
        const saved = await savedModels.findById(savedModelId.trim());
        if (!saved.ok || saved.value == null) {
            return savedModelId;
        }
        return saved.value.vendorModelId;
    },

    /**
   * Minimal fallback without a registered driver (tests / documentation).
   *
   * nm-style: keep-public — desktop 跨包消费，依赖 core 序列化 + 家族解析 + registry
   */
    async countHeuristicOnly(params: CountPromptLlmInputParams): Promise<Result<PromptTokenCountResult, AppError>> {
        const { savedModelId, registry, layout, ctx } = params;
        const vendorModelId = await PromptLlmInputCount.resolveVendorModelIdFromSaved(savedModelId, params.savedModels);
        const family = TokenizerFamilyResolver.resolve(vendorModelId, "auto");
        // tools 段与提示词同串计数（空 tools 时拼接为恒等；口径见 helper 头注释）。
        const serialized = await serializePromptLlmInput(layout, ctx);
        if (!serialized.ok) return Result.err(serialized.error);
        const tokenCount = registry.heuristic.countText(serialized.value + TokenCountTools.serialize(params.tools));
        return Result.ok({
            tokenCount,
            counterKind: "heuristic",
            estimated: true,
            savedModelId,
            vendorModelId,
            tokenizerFamily: family,
        });
    },
} as const;

// usage label 拼装已随 token-source-label 收敛进 common/token-format.ts
// （TokenFormat.contextUsageLabel，badge 单源）；本文件此前的第二份
// formatPromptTokenUsageLabel/formatCompact 系零生产调用方的重复实现，已删除。
