/**
 * LLM 协议推断：内置服务商按固定 UUID、builtin_key 或行上的 protocol 解析，缺省 anthropic。
 *
 * @module domain/component/provider/provider-protocol.resolver
 */

import type { LlmProtocolKind } from "@/api/model/llm/index.js";
import type { LlmProvider } from "@/api/model/provider/provider.js";
import { BUILTIN_PROVIDER_PROTOCOLS, BUILTIN_PROVIDER_UUID_PROTOCOLS } from "@/internal/domain/model/provider/builtin-providers.js";

export const ProviderProtocolResolver = {
    /** 内置服务商固定 UUID 对应的协议；非内置 UUID 返回 undefined。 */
    builtinOf(providerId: string): LlmProtocolKind | undefined {
        return BUILTIN_PROVIDER_UUID_PROTOCOLS[providerId];
    },

    /** 按已保存模型所属服务商推断协议；服务商不存在时回落 anthropic。 */
    resolve(providerId: string | null, provider: Pick<LlmProvider, "builtinKey" | "protocol"> | null): LlmProtocolKind {
        if (providerId != null) {
            const byUuid = BUILTIN_PROVIDER_UUID_PROTOCOLS[providerId];
            if (byUuid != null) {
                return byUuid;
            }
            if (provider != null) {
                return provider.builtinKey != null ? BUILTIN_PROVIDER_PROTOCOLS[provider.builtinKey] ?? provider.protocol : provider.protocol;
            }
        }
        return "anthropic";
    },
} as const;
