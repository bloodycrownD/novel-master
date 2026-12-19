/**
 * Tool name wire encoding for Anthropic-compatible gateways.
 *
 * DeepSeek and some proxies reject tool names outside `^[a-zA-Z0-9_-]+$`
 * while custom tools may still use dotted names.
 *
 * @module domain/repository/llm-protocol/impl/anthropic/anthropic-tool-names
 */

/** Pattern accepted by strict Anthropic-compatible gateways. */
const ANTHROPIC_WIRE_TOOL_NAME_PATTERN = /^[a-zA-Z0-9_-]+$/;

export interface AnthropicToolNameWire {
    readonly toWire: (canonical: string) => string;
    readonly fromWire: (wire: string) => string;
}

export const AnthropicToolNames = {
    /** Maps canonical registry names to wire-safe names (`.` → `_`). */
    toWireToolName(canonical: string): string {
        return ANTHROPIC_WIRE_TOOL_NAME_PATTERN.test(canonical) ? canonical : canonical.replace(/\./g, "_");
    },

    /** True when any tool name would be rejected by strict wire validators. */
    toolsNeedWireEncoding(canonicalNames: readonly string[]): boolean {
        return canonicalNames.some((name) => !ANTHROPIC_WIRE_TOOL_NAME_PATTERN.test(name));
    },
} as const;
