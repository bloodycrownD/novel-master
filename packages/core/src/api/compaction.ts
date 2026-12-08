export type { CompactionConditions } from "../internal/domain/model/compaction-conditions/compaction-conditions.js";
export { DEFAULT_HIDE_START_DEPTH } from "../internal/domain/model/compaction-conditions/compaction-conditions.js";
export type { CompactionConditionsStore } from "../internal/domain/repo/compaction-conditions/port/compaction-conditions-store.port.js";
export type { CompactionConditionEvaluator } from "../internal/domain/manager/compaction-conditions/compaction-condition-evaluator.manager.js";
export {
    Compaction,
    type RunCompactionDeps,
} from "./service/compaction-conditions/impl/run-compaction.service.js";
