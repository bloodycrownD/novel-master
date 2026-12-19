/**
 * 已保存的 LLM 模型。
 *
 * @module domain/model/provider/saved-model
 */

import { Random } from "@/api/common/util/random.js";
import { SavedModelDisplayName } from "./format-saved-model-display-name.js";
import type { SavedModelSettings } from "./saved-model-settings.js";

/** 新建一行时调用方要给的；编号、开关、两个时间由构造函数补。 */
export interface NewSavedModelFields {
    readonly providerId: string;
    readonly vendorModelId: string;
    readonly modelName: string;
    readonly settings: SavedModelSettings;
}

/** 一行的全部字段：从库里读出来、或在已有行上改出来的。 */
export interface SavedModelFields extends NewSavedModelFields {
    readonly id: string;
    /** 启用/关闭开关（设备本地属性）：false = 从所有可选列表消失、执行路径报错，模型行保留可重开。 */
    readonly enabled: boolean;
    readonly createdAtMs: number;
    readonly updatedAtMs: number;
}

export class SavedModel {
    declare readonly id: string;
    declare readonly providerId: string;
    declare readonly vendorModelId: string;
    declare readonly modelName: string;
    declare readonly settings: SavedModelSettings;
    declare readonly enabled: boolean;
    declare readonly createdAtMs: number;
    declare readonly updatedAtMs: number;

    /** 已有的一行：字段全部由调用方给。 */
    constructor(fields: SavedModelFields);
    /** 新建的一行：编号随机生成，开关打开，创建和更新时间是同一时刻。 */
    constructor(fields: NewSavedModelFields);
    constructor(fields: NewSavedModelFields & Partial<SavedModelFields>) {
        const now = Date.now();
        Object.assign(this, { id: Random.uuid(), enabled: true, createdAtMs: now, updatedAtMs: now }, fields);
    }

    // nm-style: keep-public — public snapshot allowlist 冻结面成员（api 导出集合不可动）：displayName 是 SavedModel 主文案的语义入口（语义收敛到 SavedModelDisplayName.format，生产已直用后者），provider 测试经它断言文案拼接契约。
    /**
     * 派生已保存模型主文案。
     * @param providerDisplayName 必填：调用方须先 resolve 服务商 displayName 再传入；
     *   禁止省略；禁止把 provider UUID / 旧 slug 当作第二参来源糊弄过去。
     */
    static displayName(model: SavedModel, providerDisplayName: string): string {
        return SavedModelDisplayName.format(providerDisplayName, model.modelName);
    }
}
