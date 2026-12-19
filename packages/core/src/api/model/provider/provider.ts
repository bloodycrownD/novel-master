/**
 * LLM provider 实体。
 *
 * @module domain/model/provider/provider
 */

import type { LlmProtocolKind } from "@/api/model/llm/index.js";

export class LlmProvider {
    readonly id: string;
    /** 仅内置行非空：openai / anthropic / …；自定义为 null。 */
    readonly builtinKey: string | null;
    readonly protocol: LlmProtocolKind;
    readonly baseUrl: string;
    /** 对人展示名称；必填非空。 */
    readonly displayName: string;
    readonly headers: Readonly<Record<string, string>>;
    /** 自定义参数：原样合并进请求体顶层（值任意 JSON，不限字符串）。 */
    readonly bodyParams: Readonly<Record<string, unknown>>;
    readonly isBuiltin: boolean;
    readonly createdAtMs: number;
    readonly updatedAtMs: number;

    constructor(id: string, builtinKey: string | null, protocol: LlmProtocolKind, baseUrl: string, displayName: string, headers: Readonly<Record<string, string>>, bodyParams: Readonly<Record<string, unknown>>, isBuiltin: boolean, createdAtMs: number, updatedAtMs: number) {
        this.id = id;
        this.builtinKey = builtinKey;
        this.protocol = protocol;
        this.baseUrl = baseUrl;
        this.displayName = displayName;
        this.headers = headers;
        this.bodyParams = bodyParams;
        this.isBuiltin = isBuiltin;
        this.createdAtMs = createdAtMs;
        this.updatedAtMs = updatedAtMs;
    }
}

export const ProviderModel = {
    /** 标准 provider API Key 的 secret 表里的名字。 */
    apiKeyRef(providerId: string): string {
        return `provider/${providerId}/apiKey`;
    },

} as const;
