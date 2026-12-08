/**
 * LLM protocol adapter registry.
 *
 * OpenAI streaming uses Core `postSse` inside the adapter (fetch on Node/CLI,
 * XMLHttpRequest on React Native). `configureLlmFetch` only wraps non-streaming fetch.
 *
 * @module domain/repo/llm/registry
 */

import { assert } from "@/api/common/assert.js";
import type { FetchFn } from "@/internal/infra/llm-protocol/logic/http-util.js";
import type { LlmProtocolKind } from "@/internal/domain/model/llm/llm-protocol-types.js";
import type { LlmProtocolAdapter } from "./port/adapter.port.js";
import { AnthropicProtocolAdapter } from "./anthropic.adapter.js";
import { GeminiProtocolAdapter } from "./gemini.adapter.js";
import { OpenAiProtocolAdapter } from "./openai.adapter.js";

const adapters = new Map<LlmProtocolKind, LlmProtocolAdapter>();

export const Registry = {
    /**
   * Replaces protocol adapters (call once at app startup before any LLM request).
   */
    configureLlmFetch(fetchFn: FetchFn = globalThis.fetch): void {
        adapters.clear();
        const fn = fetchFn;
        adapters.set("openai", new OpenAiProtocolAdapter(fn));
        adapters.set("anthropic", new AnthropicProtocolAdapter(fn));
        adapters.set("gemini", new GeminiProtocolAdapter(fn));
    },

    /** Returns the adapter for a protocol kind. */
    getProtocolAdapter(kind: LlmProtocolKind, fetchFn?: FetchFn): LlmProtocolAdapter {
        if (adapters.size === 0) {
            const fn = fetchFn ?? globalThis.fetch;
            adapters.set("openai", new OpenAiProtocolAdapter(fn));
            adapters.set("anthropic", new AnthropicProtocolAdapter(fn));
            adapters.set("gemini", new GeminiProtocolAdapter(fn));
        }
        const adapter = adapters.get(kind);
        assert(adapter != null, `No LLM protocol adapter for: ${kind}`);
        return adapter;
    },

    /**
     * Clears registry (tests). @internal
     *
     * nm-style: keep-public — 模块级 adapters Map 单例的复位接缝：getProtocolAdapter 的懒装配与 configureLlmFetch 读写同一份共享状态，生产路径没有「清空后回到未配置态」的等价入口；多处测试用它隔离注册表状态（换 fetch 假件 / 复位懒装配）。
     */
    clearProtocolAdapters(): void {
        adapters.clear();
    },
} as const;
