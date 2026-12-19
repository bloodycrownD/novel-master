/**
 * 模型管理的数据类型：新增、修改、按条件查询时要给的。
 *
 * @module domain/model/model/model-service-types
 */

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

/** 查询条件：字段都可省略，传了才作为 WHERE 条件。 */
export interface ModelQueryParams {
    readonly id?: string;
    readonly ids?: readonly string[];
    readonly providerId?: string;
    readonly providerIds?: readonly string[];
    readonly enabled?: boolean;
    readonly modelName?: string;
}
