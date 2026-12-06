/**
 * Unified prompt token count — delegates to NMTP driver registry.
 *
 * @module domain/manager/tokenizer/count-prompt-llm-input
 */

import type { SavedModelRepository } from "@/domain/repo/provider/saved-model.port.js";
import type { AgentPromptLayout } from "@/domain/model/prompt/agent-prompt-layout.js";
import type { PromptRenderContext } from "@/domain/model/prompt/prompt-render-context.js";
import type { AppError } from "@/errors/app-error.js";
import { Result } from "@/errors/either.js";
import type { LlmToolDefinition } from "@/domain/model/llm/adapter.port.js";
import { TokenizerRegistry } from "./registry.js";
import type { TokenCounterKind, TokenizerFamily } from "@/domain/model/tokenizer/token-counter.port.js";
import type { TokenCounterRegistry } from "@/domain/model/tokenizer/token-counter-registry.port.js";
import type { TokenizerOverride } from "@/domain/model/tokenizer/tokenizer-override.js";
import { TokenizerFamilyResolver } from "@/domain/component/tokenizer/resolve-tokenizer-family.js";
import { serializePromptLlmInput } from "../../../public/tokenizer-serializer.js";
import { TokenCountTools } from "@/domain/component/tokenizer/serialize-tools-for-token-count.js";

export interface CountPromptLlmInputParams {
    readonly layout: AgentPromptLayout;
    readonly ctx: PromptRenderContext;
    readonly savedModelId: string;
    readonly registry: TokenCounterRegistry;
    readonly tokenizerOverride?: TokenizerOverride;
    /** When set, resolves vendor model id via {@link findById}. */
    readonly savedModels?: Pick<SavedModelRepository, "findById">;
    /**
   * 本次请求随提示词一起发出的 tools 定义（可选）。
   *
   * 本地计数把它折算进序列化串（{@link TokenCountTools.serialize}），与 API
   * 的 `promptTokens`（含 tools）口径可比。**压缩评估路径必须传**
   * （agent-runner 有现成 tools）；UI 读口路径拿不到 tools，缺省即不数。
   */
    readonly tools?: readonly LlmToolDefinition[];
    /**
   * 会话标识（可选，仅驱动取消链路消费）。
   *
   * 读口 `CurrentPromptTokens.resolve` 从自己的 `sessionId` 实参透传进来；
   * RN 驱动据此生成 `${sessionId}:${seq}` 形式的 requestId 并登记 in-flight，
   * 用户侧滑切走会话时才能精确取消在途的原生整串计数。
   *
   * **不进缓存语义**：L1/L2 的会话语义由读口层单独处理（驱动内部查缓存一律
   * 传空 sessionId），本字段只为取消归属存在。缺省即「不可取消轮」——
   * node 驱动忽略它，其余读口不传时行为与既有逐字节一致。
   */
    readonly sessionId?: string;
}

export interface PromptTokenCountResult {
    readonly tokenCount: number;
    readonly counterKind: TokenCounterKind;
    readonly estimated: boolean;
    readonly savedModelId: string;
    readonly vendorModelId: string;
    readonly tokenizerFamily: TokenizerFamily;
}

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
