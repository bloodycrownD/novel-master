export type { CompactionConditions } from "../internal/domain/model/compaction-conditions/compaction-conditions.js";
export { DEFAULT_HIDE_START_DEPTH } from "../internal/domain/model/compaction-conditions/compaction-conditions.js";
export type { CompactionConditionsStore } from "../internal/domain/repo/compaction-conditions/port/compaction-conditions-store.port.js";
export { CompactionFactory, type CompactionConditionEvaluator } from "../internal/bootstrap/compaction-conditions/compaction-factory.js";
export {
    Compaction,
    type RunCompactionDeps,
} from "./service/compaction-conditions/impl/run-compaction.service.js";
