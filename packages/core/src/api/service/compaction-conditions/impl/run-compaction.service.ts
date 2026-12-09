/**
 * 压缩执行器 api 门面（`@novel-master/core/service/compaction-conditions` 出口）。
 *
 * 本体（hide-message + token cache 失效 + manual 清域的行为口径）住 manager 层
 * `domain/manager/compaction-conditions/run-compaction.manager`，deps 类型真源
 * 同迁（§8.2 B1-2 ①）；本文件保留 {@link Compaction} namespace 与
 * {@link DefaultCompactionRunService} 的对外形态——端口签名不变（②），
 * desktop handler 每次现拼调端口零改动。压缩运行时元组（sessionKkv + messages）
 * 已收成 createCompactionOps 的 deps 绑死对象，agent-runner 构造期绑定。
 *
 * @module api/service/compaction-conditions/impl/run-compaction.service
 */

import { createCompactionOps } from "@/internal/domain/manager/compaction-conditions/run-compaction.manager.js";
import type { CompactionTrigger, RunCompactionMessages, RunCompactionDeps, RunCompactionParams, RunCompactionResult } from "@/internal/domain/manager/compaction-conditions/run-compaction.manager.js";
import type { CompactionRunService } from "../port/compaction-run.port.js";

export type { CompactionTrigger, RunCompactionMessages, RunCompactionDeps, RunCompactionParams, RunCompactionResult };

/**
 * 压缩执行入口集合（hide-message → token cache 失效 → manual 清域）：两参形态
 * 保持——desktop 与测试直调零改动，单行转调 manager 本体。
 */
export const Compaction = {
    async run(deps: RunCompactionDeps, params: RunCompactionParams): Promise<RunCompactionResult> {
        return createCompactionOps(deps).run(params);
    },
} as const;

/** 压缩执行服务（`@novel-master/core/service/compaction-conditions` 出口）：逐字转调 Compaction.run 本体（layer-exports-plan §4-40）。 */
export const DefaultCompactionRunService: CompactionRunService = {
    runCompaction: Compaction.run,
};
