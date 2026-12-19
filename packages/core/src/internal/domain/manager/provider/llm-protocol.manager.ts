/**
 * LLM 协议管理器：按协议种类找到对应的协议仓储，并查出一个已保存模型用哪个协议。
 *
 * @module domain/manager/provider/llm-protocol.manager
 */

import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import { DEFAULT_LLM_PROTOCOL, type LlmChatResult, type LlmListModelsResult, type LlmProtocolKind } from "@/api/model/llm/index.js";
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

    /** 返回已保存模型所属服务商的协议；模型或服务商查不到时用默认协议。 */
    async fromSavedModelId(savedModelId: string): Promise<LlmProtocolKind> {
        const saved = await this.savedModelRepository.queryById({ id: savedModelId.trim() });
        const providerId = saved.ok ? saved.value?.providerId : undefined;
        const provider = providerId == null ? undefined : await this.providerRepository.queryById(providerId);
        return provider?.ok === true && provider.value != null ? provider.value.protocol : DEFAULT_LLM_PROTOCOL;
    }
}
