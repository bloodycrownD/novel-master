/**
 * Resolves model context window from vendor model id substring table.
 *
 * @module domain/component/tokenizer/context-window-resolver
 */

import { CONTEXT_WINDOW_RULES } from "../../model/tokenizer/context-window-rules.js";

export const ContextWindow = {
    /**
   * Returns context window tokens for a vendor model id, or `undefined` when unknown.
   *
   * @param vendorModelId Provider model name.
   */
    resolve(vendorModelId: string): number | undefined {
        const id = vendorModelId.toLowerCase();
        for (const rule of CONTEXT_WINDOW_RULES) {
            // standalone 规则按非字母数字切段后整段比对（"o3-mini" 段含 "o3"、
            // "proto1" 不含），防短代号裸子串误伤；其余规则维持裸子串。
            if (rule.substrings.some((sub) => (rule.standalone === true ? id.split(/[^a-z0-9]+/).includes(sub) : id.includes(sub)))) {
                return rule.tokens;
            }
        }
        return undefined;
    },
} as const;
