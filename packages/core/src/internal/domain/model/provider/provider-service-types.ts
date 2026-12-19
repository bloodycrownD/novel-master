/**
 * ProviderService 数据类型（接口在 service/provider/port，数据类型归 model）。
 *
 * @module domain/model/provider/provider-service-types
 */

import { LlmProvider } from "@/api/model/provider/provider.js";
import type { LlmProtocolKind } from "@/api/model/llm/index.js";
import type { ModelSettingsPatch } from "@/api/model/provider/model-settings.js";

/** 保存一个模型时要给的。 */
export interface CreateModelInput {
    readonly providerId: string;
    readonly vendorModelId: string;
    /** 省略时用 vendorModelId 当展示名；空白报错。 */
    readonly modelName?: string;
}

/** 改一个模型：savedModelId 指明改哪一行，其余只有传了才改。 */
export interface UpdateModelInput {
    readonly savedModelId: string;
    /** 省略保持原名；空白报 PROVIDER_INVALID_MODEL_NAME。 */
    readonly modelName?: string;
    readonly enabled?: boolean;
    readonly settings?: ModelSettingsPatch;
    /** 把上下文窗口恢复成按模型名查到的默认值；和 settings 同时给时以它为准。 */
    readonly resetContextWindow?: boolean;
}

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

/** id 指明改哪一个；其余字段只有传了值才写。 */
export interface EditProviderPatch {
    readonly id: string;
    readonly protocol?: LlmProtocolKind;
    readonly baseUrl?: string;
    /** 若出现则 trim 后必须非空（禁止写回 null / 空白）。 */
    readonly displayName?: string;
    readonly headers?: Readonly<Record<string, string>>;
    /** 显式空对象 {} 可清空（不传=保留原值）。 */
    readonly bodyParams?: Readonly<Record<string, unknown>>;
    readonly apiKey?: string;
}

/** 服务商列表里的一行：服务商加上「密钥配没配好」。 */
export class ProviderListItem extends LlmProvider {
    readonly apiKeyStatus: "set" | "not set";

    constructor(provider: LlmProvider, apiKeyStatus: "set" | "not set") {
        super(provider.id, provider.builtinKey, provider.protocol, provider.baseUrl, provider.displayName, provider.headers, provider.bodyParams, provider.isBuiltin, provider.createdAtMs, provider.updatedAtMs);
        this.apiKeyStatus = apiKeyStatus;
    }
}
