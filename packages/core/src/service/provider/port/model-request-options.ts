/**
 * ModelRequestService 请求选项（含 AbortScope 这类 component 类型，落 service port
 * 侧而非 model——拆进 model 会造 model → component 向上违规）。
 *
 * @module service/provider/port/model-request-options
 */

import type { ModelSamplingParams } from "@/domain/model/provider/model-sampling-params.js";
import type { ModelThinkingParams } from "@/domain/model/provider/model-thinking-params.js";
import type { AbortScope } from "@/domain/component/abort/abort-scope.js";
import type { ChatMessageData } from "@/domain/model/chat/message.js";
import type { LlmStreamEvent, LlmToolDefinition } from "@/domain/model/llm/llm-protocol-types.js";

export interface ModelRequestOptions {
    readonly history?: readonly ChatMessageData[];
    /** Full session messages (including hidden) for Gemini tool_use id → name resolution. */
    readonly toolUseLookupMessages?: readonly ChatMessageData[];
    readonly system?: string;
    readonly tools?: readonly LlmToolDefinition[];
    readonly stream?: boolean;
    readonly onStream?: (event: LlmStreamEvent) => void;
    readonly sampling?: ModelSamplingParams;
    /** 覆盖已保存模型的思考参数。 */
    readonly thinking?: ModelThinkingParams;
    /** 取消作用域（必填）：传输层断流与重试退避都由它驱动。 */
    readonly scope: AbortScope;
}
