/**
 * 压缩执行端口（`@novel-master/core/service/compaction-conditions`）：手动 /
 * 自动压缩执行的应用消费面（layer-exports-plan §4-40）。实现即
 * `impl/run-compaction.service.ts` 的 Compaction 本体——hide → 缓存失效 →
 * 清域顺序与「自动不清两域」不变量不动。
 *
 * @module service/compaction-conditions/port/compaction-run
 */

import type { RunCompactionMessages, RunCompactionDeps, CompactionTrigger, RunCompactionParams, RunCompactionResult } from "../impl/run-compaction.service.js";

export type { RunCompactionMessages, RunCompactionDeps, CompactionTrigger, RunCompactionParams, RunCompactionResult };

/** 压缩执行服务（与 Compaction.run 同签名）。 */
export type CompactionRunService = {
    runCompaction(deps: RunCompactionDeps, options: RunCompactionParams): Promise<RunCompactionResult>;
};
