/**
 * 会话 agent 元信息解析（不碰存储）：项目解析链 → 会话配置模型兜底 →
 * 模型标签三态 → `modelSource` 优先级链。
 *
 * @module domain/manager/agent/session-agent-meta-resolver.manager
 */

import { AppError, AppErrorOps } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { createTranslator, type MessageLike } from "@/api/common/i18n/index.js";
import { CORE_CATALOGS } from "@/api/common/i18n/generated-catalog.js";
import { ModelDisplayName } from "@/api/model/provider/format-model-display-name.js";
import type { SessionAgentMeta } from "@/api/model/agent/session-agent-meta.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import { AGENT_RUN_RESOLVE_KEYS } from "@/internal/domain/manager/agent/agent-run-shared.manager.js";
import { SqliteModelRepository } from "@/internal/domain/repository/model/impl/sqlite-model.repository.js";
import { SqliteProviderRepository } from "@/internal/domain/repository/provider/impl/sqlite-provider.repository.js";

/** core 文案 translator：与两端 coreT 同参（CORE_CATALOGS + 固定 zh-CN）。 */
const coreT = createTranslator(CORE_CATALOGS, "zh-CN") as (message: MessageLike) => string;

export class SessionAgentMetaResolver {
    private get repos() { return CoreContainer.get("repositoryManager"); }
    private get agentProjectResolver() { return CoreContainer.get("agentProjectResolver"); }
    private get sessionManager() { return CoreContainer.get("sessionManager"); }

    /** 解析会话 agent 元信息；已知 resolve 失败归一为 `source: "none"` 待重选态。 */
    async resolve(params: { projectId: string; sessionId: string }): Promise<Result<SessionAgentMeta, AppError>> {
        const resolved = await this.agentProjectResolver.resolve(params.projectId, params.sessionId);
        if (!resolved.ok) {
            if (AppErrorOps.is(resolved.error) && AGENT_RUN_RESOLVE_KEYS.has(resolved.error.key)) {
                return Result.ok({
                    source: "none",
                    agentId: undefined,
                    agentName: coreT({ key: "ui.session.agent_unconfigured" }),
                    modelLabel: "—",
                    hasDedicatedModel: false,
                    modelSource: "session",
                });
            }
            return Result.err(resolved.error);
        }
        const { definition, agentId } = resolved.value;
        const sessionConfig = await this.sessionManager.getSessionAgentConfig(params.sessionId);
        if (!sessionConfig.ok) return Result.err(sessionConfig.error);
        const savedModelId = definition.model ?? sessionConfig.value.modelId;
        let modelLabel = coreT({ key: "ui.chat.no_model_selected" });
        let modelDisabled: boolean | undefined;
        if (savedModelId) {
            const saved = await this.repos.get(SqliteModelRepository).queryById({ id: savedModelId });
            if (!saved.ok) return Result.err(saved.error);
            if (saved.value == null) {
                modelLabel = coreT({ key: "ui.provider.model_missing" });
                modelDisabled = true;
            } else {
                const provider = await this.repos.get(SqliteProviderRepository).queryById(saved.value.providerId);
                if (!provider.ok) return Result.err(provider.error);
                if (provider.value == null) {
                    return Result.err(new AppError("PROVIDER_NOT_FOUND", { detail: `Provider not found: ${saved.value.providerId}`, providerId: saved.value.providerId }));
                }
                modelLabel = ModelDisplayName.format(provider.value.displayName, saved.value.modelName);
                modelDisabled = !saved.value.enabled;
            }
        }
        const hasDedicatedModel = definition.model != null && definition.model !== "";
        const modelSource: "agent-pin" | "session" = hasDedicatedModel ? "agent-pin" : "session";
        return Result.ok({
            source: "session",
            agentId,
            agentName: definition.name,
            modelLabel,
            hasDedicatedModel,
            modelSource,
            ...(modelDisabled !== undefined ? { modelDisabled } : {}),
        });
    }
}
