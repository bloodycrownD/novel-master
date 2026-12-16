/**
 * 从已保存模型 UUID 推断 LLM 协议（导出路径等）。
 *
 * @module domain/manager/provider/infer-llm-protocol-from-model-id
 */

import type { LlmProtocolKind } from "@/api/model/llm/index.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import { BUILTIN_PROVIDER_PROTOCOLS, BUILTIN_PROVIDER_UUID_PROTOCOLS } from "../../model/provider/builtin-providers.js";
import { SqliteProviderRepository } from "../../repository/provider/impl/sqlite-provider.repository.js";
import { SqliteSavedModelRepository } from "../../repository/provider/impl/sqlite-saved-model.repository.js";

/**
 * 已保存模型 UUID → LLM 协议推断（原 LlmProtocol 对象字面量补成类，登记内部行
 * llmProtocol）：依赖构造参数改取值属性（对象装配拍板②）——saved-model /
 * provider 仓储经事务入口 repos 行取件；原两轨装配恒传
 * providerRepo，恒现造与原行为一致。无内存状态，与原单例语义一致。
 */
export class LlmProtocol {
    private get repos() { return CoreContainer.get("repositoryManager"); }

    /**
   * 查 saved model → provider：内置经固定 UUID→protocol（或 builtin_key）；
   * 自定义走行上 protocol 字段。
   */
    async fromSavedModelId(savedModelId: string): Promise<LlmProtocolKind> {
        try {
            const saved = await this.repos.get(SqliteSavedModelRepository).findById(savedModelId.trim());
            if (!saved.ok || saved.value == null) {
                return "anthropic";
            }

            const byUuid = BUILTIN_PROVIDER_UUID_PROTOCOLS[saved.value.providerId];
            if (byUuid != null) {
                return byUuid;
            }

            const provider = await this.repos.get(SqliteProviderRepository).findById(saved.value.providerId);
            if (!provider.ok || provider.value == null) {
                return "anthropic";
            }
            const row = provider.value;
            if (row.builtinKey != null) {
                return BUILTIN_PROVIDER_PROTOCOLS[row.builtinKey] ?? row.protocol;
            }
            return row.protocol;
        } catch {
            return "anthropic";
        }
    }
}
