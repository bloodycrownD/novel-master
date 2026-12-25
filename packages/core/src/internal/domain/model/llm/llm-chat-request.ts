/**
 * 大模型协议层的单次对话请求。
 *
 * @module domain/model/llm/llm-chat-request
 */

import type { ModelSamplingParams } from "@/api/model/provider/model-sampling-params.js";
import type { NovelMasterChatMessage } from "@/api/model/message/message.js";
import type { LlmStreamEvent, LlmToolDefinition } from "@/api/model/llm/index.js";
import type { ModelThinkingParams } from "@/internal/domain/model/provider/model-thinking-params.js";

/** 构造一次对话请求要给的全部内容。 */
export interface LlmChatRequestInit {
    readonly baseUrl: string;
    readonly apiKey: string;
    readonly vendorModelId: string;
    /** 本次要发出去的全部消息（当前这轮的用户输入是其中最后一条）。 */
    readonly history: readonly NovelMasterChatMessage[];
    readonly system?: string;
    readonly tools?: readonly LlmToolDefinition[];
    readonly stream?: boolean;
    readonly onStream?: (event: LlmStreamEvent) => void;
    readonly sampling?: ModelSamplingParams;
    /** 协议级思考参数；关闭或未传时实现不写 wire 字段。 */
    readonly thinking?: ModelThinkingParams;
    /** 自定义参数：请求体组装最后一步原样合并进顶层，覆盖同名字段（含标准字段）。 */
    readonly extraBody?: Readonly<Record<string, unknown>>;
    readonly extraHeaders?: Readonly<Record<string, string>>;
}

export class LlmChatRequest {
    readonly baseUrl: string;
    readonly apiKey: string;
    readonly vendorModelId: string;
    readonly history: readonly NovelMasterChatMessage[];
    readonly system?: string;
    readonly tools?: readonly LlmToolDefinition[];
    readonly stream?: boolean;
    readonly onStream?: (event: LlmStreamEvent) => void;
    readonly sampling?: ModelSamplingParams;
    readonly thinking?: ModelThinkingParams;
    readonly extraBody?: Readonly<Record<string, unknown>>;
    readonly extraHeaders?: Readonly<Record<string, string>>;

    constructor(init: LlmChatRequestInit) {
        this.baseUrl = init.baseUrl;
        this.apiKey = init.apiKey;
        this.vendorModelId = init.vendorModelId;
        this.history = init.history;
        this.system = init.system;
        this.tools = init.tools;
        this.stream = init.stream;
        this.onStream = init.onStream;
        this.sampling = init.sampling;
        this.thinking = init.thinking;
        this.extraBody = init.extraBody;
        this.extraHeaders = init.extraHeaders;
    }
}
