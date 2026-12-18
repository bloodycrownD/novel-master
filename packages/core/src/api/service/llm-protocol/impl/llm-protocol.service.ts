// 来源：internal/domain/repository/llm/registry.ts 的 getProtocolAdapter 分派半边逐字迁移；Registry 的懒装配、configureLlmFetch、clearProtocolAdapters 不要——三家实现登记成行表内部行，取件走 CoreContainer（driver-system 整改）。
/**
 * 大模型协议服务分派口：按协议种类返回行表里对应协议实现行。
 * 断言文案照原 Registry.getProtocolAdapter。
 *
 * @module api/service/llm-protocol/impl/llm-protocol.service
 */

import { assert } from "@/api/common/util/assert.js";
import type { LlmProtocolKind } from "@/api/model/llm/index.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import type { LlmProtocolService } from "../port/llm-protocol.port.js";

/** 大模型协议服务（登记行 llmProtocolService）：构造不收参数，唯一公开成员 forKind。 */
export class DefaultLlmProtocolService {
    /** Returns the protocol service row for a protocol kind. */
    forKind(kind: LlmProtocolKind): LlmProtocolService {
        switch (kind) {
            case "openai": return CoreContainer.get("openAiProtocolService");
            case "anthropic": return CoreContainer.get("anthropicProtocolService");
            case "gemini": return CoreContainer.get("geminiProtocolService");
        }
        assert(false, `No LLM protocol adapter for: ${kind}`);
    }
}
