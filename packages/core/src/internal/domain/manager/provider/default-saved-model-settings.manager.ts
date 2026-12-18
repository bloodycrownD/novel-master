/**
 * 新建/回填时的默认 per-model 设置。
 *
 * @module domain/manager/provider/default-saved-model-settings
 */

import { ContextWindowSeed } from "@/internal/domain/component/tokenizer/context-window-seed-calculator.js";
import type { SavedModelSettings } from "@/api/model/provider/saved-model-settings.js";

/**
 * 默认 per-model 设置（原 DefaultSavedModelSettings 对象字面量补成类，登记内部行
 * defaultSavedModelSettings）：无依赖、无内存状态，方法体逐字保留，与原单例
 * 语义一致。
 */
export class DefaultSavedModelSettings {
    /**
   * 按 vendor model id 生成默认设置（上下文窗口来自 seed map）。
   *
   * 仅用于 **首次 insert 已保存模型**；读盘缺 `thinkingLevel` 仍由 schema 回填为 `off`。
   *
   * @param vendorModelId Provider 模型名。
   */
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
    }
}
