/**
 * 从已保存模型推断 LLM 协议。
 *
 * @module domain/manager/provider/infer-llm-protocol-from-model-id
 */

import type { LlmProtocolKind } from "@/api/model/llm/index.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import { ProviderProtocolResolver } from "@/internal/domain/component/provider/provider-protocol.resolver.js";

export class LlmProtocol {
    private get providerRepository() { return CoreContainer.get("providerRepository"); }
    private get savedModelRepository() { return CoreContainer.get("savedModelRepository"); }

    /** 查 saved model → provider 推断协议；查询失败或查不到回落 anthropic。 */
    async fromSavedModelId(savedModelId: string): Promise<LlmProtocolKind> {
        try {
            const saved = await this.savedModelRepository.queryById(savedModelId.trim());
            if (!saved.ok || saved.value == null) {
                return ProviderProtocolResolver.resolve(null, null);
            }
            const builtin = ProviderProtocolResolver.builtinOf(saved.value.providerId);
            if (builtin == null) {
                const provider = await this.providerRepository.queryById(saved.value.providerId);
                if (!provider.ok || provider.value == null) {
                    return ProviderProtocolResolver.resolve(saved.value.providerId, null);
                }
                return ProviderProtocolResolver.resolve(saved.value.providerId, provider.value);
            }
            return builtin;
        } catch {
            return ProviderProtocolResolver.resolve(null, null);
        }
    }
}
