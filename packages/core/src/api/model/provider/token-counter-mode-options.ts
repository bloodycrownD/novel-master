/**
 * User-selectable token counter modes (Mobile model settings + CLI flags).
 *
 * @module domain/model/provider/token-counter-mode-options
 */

import type { CoreMessageDescriptor } from "@/api/common/i18n/keys.js";
import type { TokenizerOverride } from "@/api/model/tokenizer/tokenizer-override.js";

/** Modes shown in model settings UI and CLI `--tokenCounterMode`. */
export const TOKEN_COUNTER_MODE_OPTIONS = ["auto", "tiktoken", "claude", "gemma"] as const satisfies readonly TokenizerOverride[];

/** Value + label descriptor for model settings select (value persisted to DB; host translator renders). */
export const TOKEN_COUNTER_MODE_SELECT_OPTIONS: ReadonlyArray<{
    readonly value: TokenizerOverride;
    readonly label: CoreMessageDescriptor;
}> = [
    { value: "auto", label: { key: "label.provider.token_counter.auto" } },
    { value: "tiktoken", label: { key: "label.provider.token_counter.tiktoken" } },
    { value: "claude", label: { key: "label.provider.token_counter.claude" } },
    { value: "gemma", label: { key: "label.provider.token_counter.gemma" } },
];
