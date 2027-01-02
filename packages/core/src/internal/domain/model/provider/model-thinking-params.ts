/**
 * 各协议模型思考（reasoning）参数，按已保存模型配置，非 Agent 级。
 *
 * @module domain/model/provider/model-thinking-params
 */

/** Anthropic Messages API：思考常开，深浅由 `output_config.effort` 控制；请求不带 thinking 字段。 */
export interface AnthropicThinkingParams {
    readonly effort: "low" | "medium" | "high";
}

/** OpenAI Chat Completions reasoning_effort。`none` 只在 GPT-6 的 sol / luna / 6.1-terra 带工具时使用（见 ThinkingLevelPresets）。 */
export interface OpenAiThinkingParams {
    readonly reasoning_effort: "none" | "low" | "medium" | "high";
}

/** Gemini generateContent thinking 配置。 */
export interface GeminiThinkingParams {
    readonly thinkingConfig: { readonly thinkingLevel: "low" | "medium" | "high" };
}

/** 按 provider protocol 区分的思考参数联合类型。 */
export type ModelThinkingParams =
    | { readonly protocol: "anthropic"; readonly anthropic: AnthropicThinkingParams }
    | { readonly protocol: "openai"; readonly openai: OpenAiThinkingParams }
    | { readonly protocol: "gemini"; readonly gemini: GeminiThinkingParams };
