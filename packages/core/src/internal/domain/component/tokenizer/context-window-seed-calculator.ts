/**
 * Seeds per-model context window from vendor id map (save/backfill only).
 *
 * WHY: runtime bar/compaction read persisted settings; map is not a runtime fallback.
 *
 * @module domain/component/tokenizer/context-window-seed-calculator
 */

import { DEFAULT_CONTEXT_WINDOW_TOKENS } from "../../model/tokenizer/context-window-rules.js";
import { ContextWindow } from "./context-window-resolver.js";

export const ContextWindowSeed = {
    /**
   * Context window for new/backfilled saved models when no user override exists.
   *
   * @param vendorModelId Provider model name.
   *
   * nm-style: keep-local — 新建/回填模型的上下文窗口默认值回落口径
   */
    seed(vendorModelId: string): number {
        return (
            ContextWindow.resolve(vendorModelId) ?? DEFAULT_CONTEXT_WINDOW_TOKENS
        );
    },
} as const;
