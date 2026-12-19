/**
 * LLM 协议管理器：按协议种类找到对应的协议仓储，并推断一个已保存模型用哪个协议。
 *
 * @module domain/manager/provider/llm-protocol.manager
 */

import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import type { LlmChatResult, LlmListModelsResult, LlmProtocolKind } from "@/api/model/llm/index.js";
import { ProviderProtocolResolver } from "@/internal/domain/component/provider/provider-protocol.resolver.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import type { LlmChatRequest, LlmEndpoint, LlmProtocolPort } from "@/internal/domain/repository/llm-protocol/port/llm-protocol.port.js";

export class LlmProtocolManager extends BaseManager {
    protected readonly row = "llmProtocolManager";

    private get openaiProtocolRepository() { return this.container.get("openaiProtocolRepository"); }
    private get anthropicProtocolRepository() { return this.container.get("anthropicProtocolRepository"); }
    private get geminiProtocolRepository() { return this.container.get("geminiProtocolRepository"); }
    private get providerRepository() { return this.container.get("providerRepository"); }
    private get savedModelRepository() { return this.container.get("savedModelRepository"); }

    chat(kind: LlmProtocolKind, req: LlmChatRequest): InFlightRequest<LlmChatResult> {
        const repository = this.protocolRepository(kind);
        return repository.chat(req);
    }

    listModels(kind: LlmProtocolKind, endpoint: LlmEndpoint): InFlightRequest<LlmListModelsResult> {
        const repository = this.protocolRepository(kind);
        return repository.listModels(endpoint);
    }

    private protocolRepository(kind: LlmProtocolKind): LlmProtocolPort {
        switch (kind) {
            case "openai": return this.openaiProtocolRepository;
            case "anthropic": return this.anthropicProtocolRepository;
            case "gemini": return this.geminiProtocolRepository;
        }
    }

    /** 查 saved model → provider 推断协议；查询失败或查不到回落 anthropic。 */
    async fromSavedModelId(savedModelId: string): Promise<LlmProtocolKind> {
        try {
            const saved = await this.savedModelRepository.queryById(savedModelId.trim());
            if (!saved.ok || saved.value == null) {
                const fallback = ProviderProtocolResolver.resolve(null, null);
                return fallback;
            }
            const savedModel = saved.value;
            const builtin = ProviderProtocolResolver.builtinOf(savedModel.providerId);
            if (builtin == null) {
                const provider = await this.providerRepository.queryById(savedModel.providerId);
                if (!provider.ok || provider.value == null) {
                    const fallback = ProviderProtocolResolver.resolve(savedModel.providerId, null);
                    return fallback;
                }
                return ProviderProtocolResolver.resolve(savedModel.providerId, provider.value);
            }
            return builtin;
        } catch {
            return ProviderProtocolResolver.resolve(null, null);
        }
    }
}
