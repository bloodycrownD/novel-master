// 归属例外（check-public-ownership）：depth / compaction-conditions 是
// compaction 的实现细节，对外语义统一是 compaction。
export { DepthSlice } from "../domain/component/depth/depth-slice.js";
export { HideMessageRange } from "../domain/manager/depth/resolve-hide-message-range.manager.js";
export type { CompactionConditions } from "../domain/model/compaction-conditions/compaction-conditions.js";
export { DEFAULT_HIDE_START_DEPTH } from "../domain/model/compaction-conditions/compaction-conditions.js";
export { compactionConditionsSchema } from "../domain/model/compaction-conditions/compaction-conditions.schema.js";
export type { CompactionConditionsStore } from "../domain/repo/compaction-conditions/port/compaction-conditions-store.port.js";
export { CompactionFactory, type CompactionConditionEvaluator } from "../bootstrap/compaction-conditions/compaction-factory.js";
export {
    Compaction,
    type RunCompactionDeps,
} from "../service/compaction-conditions/impl/run-compaction.service.js";
