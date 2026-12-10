/**
 * 压缩条件域服务出口（`@novel-master/core/service/compaction-conditions`）：
 * 条件服务与压缩执行服务（layer-exports-plan §3.2 compaction 行 svc + H1 §4-40）。
 * `Compaction` namespace 与换名字面量随 §5.1 改类退役；`CompactionConditionsStore`
 * 类型不再出厂（G-E：存储类型收回核心内部，应用经服务成员读写）；evaluator
 * 不再经工厂公开（裁决 F，评估组合装配收进 CompactionConditionsService 类内），
 * 其类型仅随 agent-turn 端口面保留。手动压缩编排（R21）经
 * DefaultCompactionRunService.runManualCompaction / cancelManualCompaction，
 * 带依赖实例由 CompactionFactory.createRunService 按 conn 组装交付。
 *
 * @module api/service/compaction-conditions
 */

export type { CompactionConditionEvaluator } from "@/internal/domain/manager/compaction-conditions/compaction-condition-evaluator.manager.js";
export type {
    CompactionConditionsService,
} from "./port/conditions.service.port.js";
export type {
    CompactionRunService,
    RunCompactionMessages,
    RunCompactionDeps,
    CompactionTrigger,
    RunCompactionParams,
    RunCompactionResult,
    ManualCompactionCancelParams,
    ManualCompactionParams,
} from "./port/compaction-run.port.js";
export { DefaultCompactionRunService } from "./impl/run-compaction.service.js";
