/**
 * 已保存模型 settings_json 的领域类型。
 *
 * @module domain/model/provider/model-settings
 */

import type { ModelSamplingParams } from "./model-sampling-params.js";

/** 思考强度档位：关 / 低 / 中 / 高。 */
export type ThinkingLevel = "off" | "low" | "medium" | "high";

/** 采样小节：开关与采样参数。 */
export interface ModelSamplingSettings {
    readonly enabled: boolean;
    readonly params?: ModelSamplingParams;
}

/** {@link ModelSettings} 的部分更新（IPC 保持扁平字段）。 */
export interface ModelSettingsPatch {
    readonly contextWindowTokens?: number;
    readonly sampling?: ModelSamplingSettings;
    readonly thinkingLevel?: ThinkingLevel;
}

/** 单条已保存模型的完整设置。 */
export class ModelSettings {
    /** 上下文窗口 token 上限：内部预算，不直接映射 HTTP 生成 body。 */
    readonly contextWindowTokens: number;
    readonly sampling: ModelSamplingSettings;
    readonly thinkingLevel: ThinkingLevel;

    constructor(contextWindowTokens: number, sampling: ModelSamplingSettings, thinkingLevel: ThinkingLevel) {
        this.contextWindowTokens = contextWindowTokens;
        this.sampling = sampling;
        this.thinkingLevel = thinkingLevel;
    }

    /** 合并部分更新：patch 没给的字段沿用现值。 */
    with(patch: ModelSettingsPatch): ModelSettings {
        return new ModelSettings(patch.contextWindowTokens ?? this.contextWindowTokens, patch.sampling ?? this.sampling, patch.thinkingLevel ?? this.thinkingLevel);
    }
}
