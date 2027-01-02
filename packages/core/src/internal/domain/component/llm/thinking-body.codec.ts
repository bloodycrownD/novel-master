/**
 * 将 {@link ModelThinkingParams} 写入各协议 HTTP 请求 body。
 *
 * @module domain/component/llm/thinking-body.codec
 */

import type { ModelThinkingParams } from "@/internal/domain/model/provider/model-thinking-params.js";
import type { LlmProtocolKind } from "@/api/model/llm/index.js";

/** OpenAI 的思考参数只有一个 `reasoning_effort`，随请求体一起构造，不经这里。 */
type ThinkingProtocol = Exclude<LlmProtocolKind, "openai">;

type ThinkingOf<P extends ThinkingProtocol> = Extract<ModelThinkingParams, { protocol: P }>;

/** 各协议把本协议的思考参数写进请求体的位置。 */
const THINKING_WRITERS: { [P in ThinkingProtocol]: (body: Record<string, unknown>, thinking: ThinkingOf<P>) => void } = {
    anthropic: (body, t) => {
        // 新款 Claude 不带 thinking 字段，深浅由 output_config.effort 控制；与已有 output_config 浅合并。
        const existing = (body.output_config ?? {}) as Record<string, unknown>;
        body.output_config = { ...existing, effort: t.anthropic.effort };
    },
    gemini: (body, t) => {
        // 父字段与采样参数共用（generationConfig）：浅合并，保留已有键。
        const existing = (body.generationConfig ?? {}) as Record<string, unknown>;
        body.generationConfig = { ...existing, thinkingConfig: { ...t.gemini.thinkingConfig } };
    },
};

export const ThinkingBodyCodec = {
    /**
     * 按 adapter 期望协议写入 thinking 字段；thinking 缺失或协议不一致时不写。
     *
     * 判别用 adapter 侧协议而非 `thinking.protocol`：两者不一致时宁可不写，
     * 也不把别的协议字段塞进当前 body。
     */
    apply(protocol: ThinkingProtocol, body: Record<string, unknown>, thinking: ModelThinkingParams | undefined): void {
        if (thinking == null || thinking.protocol !== protocol) {
            return;
        }
        ThinkingBodyCodec.write(thinking.protocol, body, thinking);
    },

    /**
     * 按参数自带的协议取对应的写入函数。参数化是为了让调用方只能传「协议和参数一致」的入参；
     * 表是按协议索引的，编译器认不出索引结果与 `P` 的对应关系，所以在这一处断言。
     */
    write<P extends ThinkingProtocol>(protocol: P, body: Record<string, unknown>, thinking: ThinkingOf<P>): void {
        const writer = THINKING_WRITERS[protocol] as (body: Record<string, unknown>, thinking: ThinkingOf<P>) => void;
        writer(body, thinking);
    },
} as const;
