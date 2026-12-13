/**
 * 来源：自 internal/infra/llm-protocol/logic/anthropic-tool-names.ts 逐字搬入（driver-system spec A.3，w1-transport）。
 * Tool name wire encoding for Anthropic-compatible gateways.
 *
 * DeepSeek and some proxies reject tool names outside `^[a-zA-Z0-9_-]+$`
 * while custom tools may still use dotted names.
 *
 * @module api/service/llm-protocol/impl/anthropic/anthropic-tool-names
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
        if (ANTHROPIC_WIRE_TOOL_NAME_PATTERN.test(canonical)) {
            return canonical;
        }
        return canonical.replace(/\./g, "_");
    },

    /** True when any tool name would be rejected by strict wire validators. */
    // nm-style: keep-public — 封装模块私有不变量 ANTHROPIC_WIRE_TOOL_NAME_PATTERN（严格网关接受的 wire 名字形状）；唯一消费方是 adapter 的择路判定，内联它得把 pattern 导出给消费方、泄漏规则实现细节。
    toolsNeedWireEncoding(canonicalNames: readonly string[]): boolean {
        return canonicalNames.some((name) => !ANTHROPIC_WIRE_TOOL_NAME_PATTERN.test(name));
    },
} as const;
