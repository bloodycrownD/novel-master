/**
 * 压缩执行器 api 门面（`@novel-master/core/service/compaction-conditions` 出口）。
 *
 * 本体（hide-message + token cache 失效 + manual 清域的行为口径）住 manager 层
 * `domain/manager/compaction-conditions/run-compaction.manager`，deps 类型真源
 * 同迁（§8.2 B1-2 ①）；手动压缩编排（R21）住
 * `domain/manager/compaction-conditions/manual-compaction.manager`。本文件交付
 * {@link DefaultCompactionRunService} 服务单例（§5.1 改类：`Compaction`
 * namespace + 换名字面量退役）——`runCompaction` 两参形态不变（desktop 与测试
 * 直调零改动）；`runManualCompaction` / `cancelManualCompaction` 逐方法转调
 * manual manager，带依赖的实例由 `CompactionFactory.createRunService` 按 conn
 * 组装交付（模块级单例只承载两参 `runCompaction` 兼容面）。
 *
 * @module api/service/compaction-conditions/impl/run-compaction.service
 */

import { assert } from "@/api/common/assert.js";
import type { Outcome } from "@/api/common/errors/outcome.js";
import { createCompactionOps } from "@/internal/domain/manager/compaction-conditions/run-compaction.manager.js";
import type { CompactionTrigger, RunCompactionMessages, RunCompactionDeps, RunCompactionParams, RunCompactionResult } from "@/internal/domain/manager/compaction-conditions/run-compaction.manager.js";
import { ManualCompactionManager } from "@/internal/domain/manager/compaction-conditions/manual-compaction.manager.js";
import type { ManualCompactionCancelParams, ManualCompactionParams } from "@/internal/domain/manager/compaction-conditions/manual-compaction.manager.js";
import type { CompactionRunService } from "../port/compaction-run.port.js";

export type { CompactionTrigger, RunCompactionMessages, RunCompactionDeps, RunCompactionParams, RunCompactionResult, ManualCompactionCancelParams, ManualCompactionParams };

/** 压缩执行服务实现（§5.1 改类）：两参 runCompaction 直调本体，手动压缩转调 manual manager。 */
export class DefaultCompactionRunServiceImpl implements CompactionRunService {
    // nm-style: keep-local — manual 是带 conn 级依赖的编排件（工厂按 conn 组装注入）；模块级单例不持有，未装配实例只承载两参 runCompaction 兼容面。
    private readonly manual: ManualCompactionManager | null;

    constructor(manual?: ManualCompactionManager) {
        this.manual = manual ?? null;
    }

    /** 执行一次压缩：hide-message → 失效 prompt token cache →（仅 manual）清两域；语义与原 Compaction.run 同。 */
    // nm-style: keep-public — 端口成员经出口单例 DefaultCompactionRunService 消费（core 测试 run-compaction.test 6 处直调、desktop 两参兼容面），按名计数看不到经单例的成员调用，非死码。
    async runCompaction(deps: RunCompactionDeps, options: RunCompactionParams): Promise<RunCompactionResult> {
        return createCompactionOps(deps).run(options);
    }

    /** 手动压缩编排（R21 签名定死）：转调 manual manager。 */
    runManualCompaction(params: ManualCompactionParams): Promise<Outcome<{ok: boolean}>> {
        assert(this.manual != null, "手动压缩编排未经 CompactionFactory.createRunService 装配（模块级单例只承载 runCompaction 兼容面）");
        return this.manual.runManualCompaction(params);
    }

    /** 取消在途手动压缩（§二取消定案 kind `compaction`）。 */
    cancelManualCompaction(sessionId: string): void {
        assert(this.manual != null, "手动压缩编排未经 CompactionFactory.createRunService 装配（模块级单例只承载 runCompaction 兼容面）");
        this.manual.cancelManualCompaction(sessionId);
    }
}

/** 压缩执行服务（`@novel-master/core/service/compaction-conditions` 出口）：两参 runCompaction 的模块级兼容单例。 */
export const DefaultCompactionRunService: CompactionRunService = new DefaultCompactionRunServiceImpl();
