/**
 * ProviderService 数据类型（变更点 4 契约搬家：接口在 service/provider/port/provider.port，数据类型归 model）。
 *
 * @module domain/model/provider/provider-service-types
 */

import type { LlmProvider } from "@/api/model/provider/provider.js";
import type { LlmProtocolKind } from "@/internal/domain/model/llm/llm-protocol-types.js";

export interface CreateProviderInput {
    readonly protocol: LlmProtocolKind;
    readonly baseUrl: string;
    /** trim 后非空，否则 INVALID_ARGUMENT。 */
    readonly displayName: string;
    readonly headers?: Readonly<Record<string, string>>;
    /** 自定义参数：原样合并进请求体顶层；缺省 {}。 */
    readonly bodyParams?: Readonly<Record<string, unknown>>;
    readonly apiKey?: string;
}

export interface EditProviderPatch {
    readonly protocol?: LlmProtocolKind;
    readonly baseUrl?: string;
    /** 若出现则 trim 后必须非空（禁止写回 null / 空白）。 */
    readonly displayName?: string;
    readonly headers?: Readonly<Record<string, string>>;
    /** 显式空对象 {} 可清空（区别于不传=保留原值）。 */
    readonly bodyParams?: Readonly<Record<string, unknown>>;
    readonly apiKey?: string;
}

export interface ProviderListItem extends LlmProvider {
    readonly apiKeyStatus: "set" | "not set";
}
