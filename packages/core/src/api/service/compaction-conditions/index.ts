/**
 * 压缩条件域服务出口（`@novel-master/core/service/compaction-conditions`）：
 * 条件服务与压缩执行服务（layer-exports-plan §3.2 compaction 行 svc + H1 §4-40）。
 * `Compaction` namespace 与换名字面量随 §5.1 改类退役；`CompactionConditionsStore`
 * 类型不再出厂（G-E：存储类型收回核心内部，应用经服务成员读写）；运行期的条件评估住管理器
 * CompactionConditionEvaluator（登记表 `compactionConditionEvaluator` 行），其类型仅随 agent-turn 端口面保留。手动压缩编排（R21）经登记表 `compactionRun`
 * 其类型仅随 agent-turn 端口面保留。手动压缩编排（R21）经登记表 `compactionRun`
 * 行实例的 runManualCompaction / cancelManualCompaction——原出口单例
 * DefaultCompactionRunService 随「不许模块级导出实例」退役（无 manual 版改内部行
 * `compactionRunDefault`），消费方经 `@novel-master/core/registry` 取。
 *
 * @module api/service/compaction-conditions
 */

export type { CompactionConditionEvaluator } from "@/internal/domain/manager/compaction-conditions/compaction-condition-evaluator.manager.js";
export type {
    CompactionConditionsService,
} from "./port/conditions.service.port.js";
export type {
    CompactionRunService,
    CompactionTrigger,
    RunCompactionParams,
    RunCompactionResult,
    ManualCompactionCancelParams,
    ManualCompactionParams,
} from "./port/compaction-run.port.js";
