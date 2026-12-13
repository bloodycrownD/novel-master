/**
 * 来源：自 internal/infra/llm-protocol/logic/tool-arguments-parse.ts 逐字搬入（driver-system spec A.3，w1-transport）。
 * tool call 参数字符串的 JSON 解析（finish 路径严格校验）。
 *
 * @module api/common/net/tool-arguments-parse
 */

type TryParseToolArgumentsResult = { readonly ok: true; readonly value: Record<string, unknown> } | { readonly ok: false; readonly raw: string };

export const ToolArguments = {
    /** finish 路径：非法 JSON 返回 `{ ok: false, raw }`，不抛错。 */
    tryParseJson(raw: string): TryParseToolArgumentsResult {
        if (raw === "") {
            return { ok: true, value: {} };
        }
        try {
            return { ok: true, value: JSON.parse(raw) as Record<string, unknown> };
        } catch {
            return { ok: false, raw };
        }
    },
} as const;
