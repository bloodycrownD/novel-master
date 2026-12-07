/**
 * 计数契约类型（参数/结果，manager 编排消费；契约成员实引 model 类型与 repo 层端口
 * Pick，契约随接口走才不造向上引用）。
 *
 * @module domain/repo/tokenizer/port/count-prompt-llm-input.port
 */

import type { AgentPromptLayout } from "@/internal/domain/model/prompt/agent-prompt-layout.js";
import type { PromptRenderContext } from "@/internal/domain/model/prompt/prompt-render-context.js";
import type { TokenizerOverride } from "@/internal/domain/model/tokenizer/tokenizer-override.js";
import type { TokenCounterKind, TokenizerFamily } from "@/internal/domain/model/tokenizer/tokenizer-family.js";
import type { LlmToolDefinition } from "@/internal/domain/model/llm/llm-protocol-types.js";
import type { TokenizerFamilyRegistry } from "./tokenizer-family-registry.port.js";
import type { SavedModelRepository } from "../../provider/port/saved-model.port.js";

export interface CountPromptLlmInputParams {
    readonly layout: AgentPromptLayout;
    readonly ctx: PromptRenderContext;
    readonly savedModelId: string;
    readonly registry: TokenizerFamilyRegistry;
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
