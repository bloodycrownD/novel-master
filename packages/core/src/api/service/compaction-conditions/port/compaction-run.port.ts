/**
 * 压缩执行端口（`@novel-master/core/service/compaction-conditions`）：手动 /
 * 自动压缩执行的应用消费面（layer-exports-plan §4-40）。实现即
 * `impl/run-compaction.service.ts` 的 DefaultCompactionRunService——hide → 缓存
 * 失效 → 清域顺序与「自动不清两域」不变量不动；`runManualCompaction` /
 * `cancelManualCompaction` 为 R21 手动压缩编排成员（签名定死，裁决 G）。
 *
 * @module service/compaction-conditions/port/compaction-run
 */

import type { Outcome } from "@/api/common/errors/outcome.js";
import type { ManualCompactionCancelParams, ManualCompactionParams } from "@/internal/domain/manager/compaction-conditions/manual-compaction.manager.js";
import type { RunCompactionMessages, RunCompactionDeps, CompactionTrigger, RunCompactionParams, RunCompactionResult } from "../impl/run-compaction.service.js";

export type { RunCompactionMessages, RunCompactionDeps, CompactionTrigger, RunCompactionParams, RunCompactionResult, ManualCompactionCancelParams, ManualCompactionParams };

/** 压缩执行服务（runCompaction 与 Compaction.run 同签名；手动压缩编排签名定死裁决 G）。 */
export type CompactionRunService = {
    runCompaction(deps: RunCompactionDeps, options: RunCompactionParams): Promise<RunCompactionResult>;
    /** 手动压缩编排（R21）：内部完成 ABORT_KEY.compaction 登记、两道检查点、读深度、`trigger:'manual'`，Outcome 四态收口。 */
    runManualCompaction(params: ManualCompactionParams): Promise<Outcome<{ok: boolean}>>;
    /** 取消在途手动压缩（§二取消定案 kind `compaction`）：对未登记 sessionId 静默 no-op。 */
    cancelManualCompaction(sessionId: string): void;
};
