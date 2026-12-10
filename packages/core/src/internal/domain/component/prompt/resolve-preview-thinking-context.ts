/**
 * 思考上下文预过滤口径：双端 prompt-preview 共用的单一实现。
 *
 * 与 wire 侧同源（边界判定在 apply-thinking-context-for-llm 纯函数，
 * 本函数只负责喂给它之前的「偏好 + 档位 + 协议」快照）：
 *
 * - savedModelId 解析优先级与 wire 侧一致：
 *   agent pin 模型 → 会话 modelId 覆盖，再 savedModels.findById 读档位
 *   （`thinkingLevel !== "off"`）；取不到模型时按 true 兜底（档位按开态参与判定）。
 * - 协议经 LlmProtocol.fromSavedModelId 推断；savedModelId 缺失时兜底 anthropic。
 * - 预览不展示协议最低保留（`retainProtocolMinimum` 由调用方置 false，不向用户暴露）。
 *
 * 入参为偏好端口与 repo 端口 Pick 窄切片，不依赖双端 runtime 类型。
 *
 * @module domain/component/prompt/resolve-preview-thinking-context
 */

import { LlmProtocol } from "@/internal/domain/manager/provider/infer-llm-protocol-from-model-id.manager.js";
import type { SavedModelRepository } from "@/internal/domain/repo/provider/port/saved-model.port.js";
import type { ProviderRepository } from "@/internal/domain/repo/provider/port/provider.port.js";
import type { LlmProtocolKind } from "@/internal/domain/model/llm/llm-protocol-types.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";

/**
 * 偏好端口窄切片（签名照抄 persistent-preferences 域 PersistentPreferences.getThinkingContextEnabled，
 * 只收本编排用的一成员）：为的是不跨域直引别域 port（架构守卫规则①），同
 * agent-turn.port.ts 的 AgentTurnPreferences 先例。
 */
type PreviewThinkingPreferences = {
    getThinkingContextEnabled(): Promise<Result<boolean, AppError>>;
};

/** 预览思考上下文解析入参（端口窄切片 + 已解析的模型 id）。 */
export interface ResolvePreviewThinkingContextInput {
    /** 偏好端口：读「思考内容进入上下文」开关。 */
    readonly preferences: PreviewThinkingPreferences;
    /** 已保存模型仓库窄切片：读思考档位、参与协议推断。 */
    readonly savedModels: Pick<SavedModelRepository, "findById">;
    /** 服务商仓库窄切片：参与协议推断。 */
    readonly providers: Pick<ProviderRepository, "findById">;
    /** agent pin 模型（优先于会话覆盖）。 */
    readonly agentModelId?: string;
    /** 会话级模型覆盖（`SessionAgentConfig` 的 `modelId`）。 */
    readonly sessionModelId?: string;
}

/** 预览思考上下文解析结果。 */
export interface ResolvedPreviewThinkingContext {
    readonly enabled: boolean;
    readonly requestThinkingEnabled: boolean;
    readonly protocol: LlmProtocolKind;
}

/** 预览思考上下文解析集合（双端 prompt-preview 共用）。 */
export const PreviewThinkingContext = {
    /** 解析预览用的思考上下文快照（双端 prompt-preview 各调一次）；偏好/读档失败沿 `Result.err` 回传。 */
    async resolve(input: ResolvePreviewThinkingContextInput): Promise<Result<ResolvedPreviewThinkingContext, AppError>> {
        const { preferences, savedModels, providers, agentModelId, sessionModelId } = input;
        const enabledPref = await preferences.getThinkingContextEnabled();
        if (!enabledPref.ok) return Result.err(enabledPref.error);
        const enabled = enabledPref.value;
        const savedModelId = agentModelId ?? sessionModelId;
        let requestThinkingEnabled = true;
        if (savedModelId != null && savedModelId !== "") {
            const saved = await savedModels.findById(savedModelId);
            if (!saved.ok) return Result.err(saved.error);
            if (saved.value != null) {
                requestThinkingEnabled = saved.value.settings.generation.thinkingLevel !== "off";
            }
        }
        const protocol = savedModelId != null && savedModelId !== "" ? await LlmProtocol.fromSavedModelId(savedModelId, savedModels, providers) : "anthropic";
        return Result.ok({ enabled, requestThinkingEnabled, protocol });
    },
} as const;
