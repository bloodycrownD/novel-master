/**
 * 大模型协议层的单次对话请求。
 *
 * @module domain/model/llm/llm-chat-request
 */

import type { ModelSamplingParams } from "@/api/model/provider/model-sampling-params.js";
import type { ChatMessageData } from "@/api/model/message/message.js";
import type { LlmStreamEvent, LlmToolDefinition } from "@/api/model/llm/index.js";
import type { ModelThinkingParams } from "@/internal/domain/model/provider/model-thinking-params.js";

/** 构造一次对话请求要给的全部内容。 */
export interface LlmChatRequestInit {
    readonly baseUrl: string;
    readonly apiKey: string;
    readonly vendorModelId: string;
    /** 没给 `history` 时，用它拼出单条 user 消息。 */
    readonly userContent: string;
    /** 给了就不用 `userContent`，直接把这批消息发出去。 */
    readonly history?: readonly ChatMessageData[];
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
    readonly userContent: string;
    readonly history?: readonly ChatMessageData[];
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
        this.userContent = init.userContent;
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
