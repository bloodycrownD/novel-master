/**
 * 压缩条件域服务出口（`@novel-master/core/service/compaction-conditions`）：
 * store / 求值器端口类型与压缩执行服务（layer-exports-plan §3.2 compaction 行
 * svc + H1 §4-40）。Compaction 本体已收回核心，应用经
 * DefaultCompactionRunService.runCompaction 转调（hide → 缓存失效 → 清域顺序
 * 与「自动不清两域」不变量不动）。
 *
 * @module api/service/compaction-conditions
 */

export type { CompactionConditionsStore } from "@/internal/domain/repo/compaction-conditions/port/compaction-conditions-store.port.js";
export type { CompactionConditionEvaluator } from "@/internal/domain/manager/compaction-conditions/compaction-condition-evaluator.manager.js";
export type {
    CompactionRunService,
    RunCompactionMessages,
    RunCompactionDeps,
    CompactionTrigger,
    RunCompactionParams,
    RunCompactionResult,
} from "./port/compaction-run.port.js";
export { DefaultCompactionRunService } from "./impl/run-compaction.service.js";
