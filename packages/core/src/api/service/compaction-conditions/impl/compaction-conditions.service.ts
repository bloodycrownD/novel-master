/**
 * 压缩条件服务实现：条件读写逐字转调内部行 compactionConditionsStore，供应用层设置页用。
 * 运行期的条件评估不住这里——住管理器 CompactionConditionEvaluator（登记表 compactionConditionEvaluator 行）。
 *
 * @module api/service/compaction-conditions/impl/compaction-conditions.service
 */

import type { CompactionConditions } from "@/api/model/compaction-conditions/compaction-conditions.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import type { CompactionConditionsService } from "../port/conditions.service.port.js";

export class DefaultCompactionConditionsService implements CompactionConditionsService {
    /** 条件存储收进内部行 `compactionConditionsStore`（服务层不碰存储）。 */
    private get store() { return CoreContainer.get("compactionConditionsStore"); }

    /** 读失败与存量数据 schema 违约均走 `Result.err(AppError)`（`KKV_NOT_FOUND` 归一为 `null`）。 */
    getConditions(): Promise<Result<CompactionConditions | null, AppError>> {
        return this.store.getConditions();
    }

    setConditions(conditions: CompactionConditions): Promise<Result<void, AppError>> {
        return this.store.setConditions(conditions);
    }
}
