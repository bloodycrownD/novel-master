/**
 * 已保存的 LLM 模型。
 *
 * @module domain/model/provider/saved-model
 */

import { Random } from "@/api/common/util/random.js";
import { SavedModelDisplayName } from "./format-saved-model-display-name.js";
import type { SavedModelSettings } from "./saved-model-settings.js";

export class SavedModel {
    readonly id: string;
    readonly providerId: string;
    readonly vendorModelId: string;
    readonly modelName: string;
    readonly settings: SavedModelSettings;
    /** 启用/关闭开关（设备本地属性）：false = 从所有可选列表消失、执行路径报错，模型行保留可重开。 */
    readonly enabled: boolean;
    readonly createdAtMs: number;
    readonly updatedAtMs: number;

    /** 已有的一行：八个字段全部由调用方给。 */
    constructor(id: string, providerId: string, vendorModelId: string, modelName: string, settings: SavedModelSettings, enabled: boolean, createdAtMs: number, updatedAtMs: number);
    /** 新建的一行：编号随机生成，开关打开，创建和更新时间是同一时刻。 */
    constructor(providerId: string, vendorModelId: string, modelName: string, settings: SavedModelSettings);
    constructor(...args: [string, string, string, string, SavedModelSettings, boolean, number, number] | [string, string, string, SavedModelSettings]) {
        if (args.length === 4) {
            const now = Date.now();
            args = [Random.uuid(), args[0], args[1], args[2], args[3], true, now, now];
        }
        [this.id, this.providerId, this.vendorModelId, this.modelName, this.settings, this.enabled, this.createdAtMs, this.updatedAtMs] = args;
    }

    /** 在这一行的基础上改几列，得到新的实体；没给的字段沿用本行的值。 */
    withChanges(changes: { modelName?: string; settings?: SavedModelSettings; enabled?: boolean; updatedAtMs?: number }): SavedModel {
        return new SavedModel(this.id, this.providerId, this.vendorModelId, changes.modelName ?? this.modelName, changes.settings ?? this.settings, changes.enabled ?? this.enabled, this.createdAtMs, changes.updatedAtMs ?? this.updatedAtMs);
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
