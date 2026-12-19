/**
 * @module domain/component/provider/saved-model-default-settings.factory
 */

import { ContextWindowSeed } from "@/internal/domain/component/tokenizer/context-window-seed-calculator.js";
import type { SavedModelSettings } from "@/api/model/provider/saved-model-settings.js";

/** 新建模型、把设置恢复默认时用的默认设置；无依赖、无内存状态。 */
export const SavedModelDefaultSettingsFactory = {
    /** 按 vendor model id 生成默认设置（上下文窗口来自 seed map）；读盘缺 thinkingLevel 时仍由 schema 回填为 off。 */
    of(vendorModelId: string): SavedModelSettings {
        return {
            schemaVersion: 2,
            internal: {
                contextWindowTokens: ContextWindowSeed.seed(vendorModelId),
                tokenCounterMode: "auto",
            },
            generation: {
                sampling: { enabled: false },
                thinkingLevel: "high",
            },
        };
    },
} as const;
