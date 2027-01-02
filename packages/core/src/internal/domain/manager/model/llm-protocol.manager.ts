/**
 * LLM 协议管理器：按协议种类找到对应的协议仓储，并查出一个已保存模型用哪个协议。
 *
 * @module domain/manager/model/llm-protocol.manager
 */

import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import { DEFAULT_LLM_PROTOCOL, type LlmChatResult, type LlmListModelsResult, type LlmProtocolKind, type LlmStreamRequest } from "@/api/model/llm/index.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import type { LlmChatRequest } from "@/internal/domain/model/llm/llm-chat-request.js";
import type { LlmEndpoint, LlmProtocolPort } from "@/internal/domain/repository/llm-protocol/port/llm-protocol.port.js";

export class LlmProtocolManager extends BaseManager {
    protected readonly row = "llmProtocolManager";

    private get openaiProtocolRepository() { return this.container.get("openaiProtocolRepository"); }
    private get anthropicProtocolRepository() { return this.container.get("anthropicProtocolRepository"); }
    private get geminiProtocolRepository() { return this.container.get("geminiProtocolRepository"); }
    private get providerRepository() { return this.container.get("providerRepository"); }
    private get modelRepository() { return this.container.get("modelRepository"); }

    chat(kind: LlmProtocolKind, req: LlmChatRequest): InFlightRequest<LlmChatResult> {
        return this.protocolRepository(kind).chat(req);
    }

    streamChat(kind: LlmProtocolKind, req: LlmChatRequest): LlmStreamRequest {
        return this.protocolRepository(kind).streamChat(req);
    }

    listModels(kind: LlmProtocolKind, endpoint: LlmEndpoint): InFlightRequest<LlmListModelsResult> {
        return this.protocolRepository(kind).listModels(endpoint);
    }

    private protocolRepository(kind: LlmProtocolKind): LlmProtocolPort {
        switch (kind) {
            case "openai": return this.openaiProtocolRepository;
            case "anthropic": return this.anthropicProtocolRepository;
            case "gemini": return this.geminiProtocolRepository;
        }
    }

    /** 返回已保存模型所属服务商的协议；模型或服务商查不到时用默认协议。 */
    async fromModelId(savedModelId: string): Promise<LlmProtocolKind> {
        const model = await this.modelRepository.queryById({ id: savedModelId.trim() });
        if (model.ok && model.value?.providerId != null) {
            const provider = await this.providerRepository.queryById(model.value.providerId);
            if (provider.ok && provider.value != null) {
                return provider.value.protocol;
            }
        }
        return DEFAULT_LLM_PROTOCOL;
    }
}
