/**
 * 压缩执行器 api 门面（`@novel-master/core/service/compaction-conditions` 出口）。
 *
 * 本体（hide-message + token cache 失效 + manual 清域的行为口径）住 manager 层
 * `domain/manager/compaction-conditions/run-compaction.manager`（类 CompactionOps）；
 * 手动压缩编排（R21）住
 * `domain/manager/compaction-conditions/manual-compaction.manager`。本文件交付
 * 两个登记表行体（对象装配改造：原模块级单例 DefaultCompactionRunService 退役）——
 * {@link DefaultCompactionRunServiceImpl} 即内部行 `compactionRunDefault`（无
 * manual 装配，`runCompaction` 单参 options，原 deps 形参按对象装配拍板②改成
 * CompactionOps 类内取值属性经行间取）；`runManualCompaction` /
 * `cancelManualCompaction` 逐方法转调 manual manager，装配随
 * {@link ManualCompactionRunServiceImpl} 类内取值属性（公开行 `compactionRun`）。
 *
 * @module api/service/compaction-conditions/impl/run-compaction.service
 */

import { assert } from "@/api/common/assert.js";
import type { Outcome } from "@/api/common/errors/outcome.js";
import { CompactionOps } from "@/internal/domain/manager/compaction-conditions/run-compaction.manager.js";
import type { CompactionTrigger, RunCompactionParams, RunCompactionResult } from "@/internal/domain/manager/compaction-conditions/run-compaction.manager.js";
import { CoreInternal } from "@/api/registry/core-internal.js";
import type { ManualCompactionCancelParams, ManualCompactionManager, ManualCompactionParams } from "@/internal/domain/manager/compaction-conditions/manual-compaction.manager.js";
import type { CompactionRunService } from "../port/compaction-run.port.js";

export type { CompactionTrigger, RunCompactionParams, RunCompactionResult, ManualCompactionCancelParams, ManualCompactionParams };

/** 压缩执行服务实现（§5.1 改类）：两参 runCompaction 直调本体，手动压缩转调 manual manager。 */
export class DefaultCompactionRunServiceImpl implements CompactionRunService {
    // nm-style: keep-local — manual 由子类 ManualCompactionRunServiceImpl 装配（compactionRun 行）；本类即内部行 compactionRunDefault（原模块级单例 DefaultCompactionRunService 的「无 manual 版」），manual 恒 null，手动压缩成员经 assert 拦截误用——行为与原单例一致。取值属性只许取件守卫：本钩子非取件形态，收成受保护方法（模板方法模式不受守卫约束）。
    protected manualManager(): ManualCompactionManager | null { return null; }

    /** 执行一次压缩：hide-message → 失效 prompt token cache →（仅 manual）清两域；语义与原 Compaction.run 同（deps 经 CompactionOps 类内取值属性行间取）。 */
    // nm-style: keep-public — 端口成员经 compactionRunDefault 行消费（core 测试 run-compaction.test 直调改道本行），按名计数看不到经行的成员调用，非死码。
    async runCompaction(options: RunCompactionParams): Promise<RunCompactionResult> {
        return new CompactionOps().run(options);
    }

    /** 手动压缩编排（R21 签名定死）：转调 manual manager。 */
    runManualCompaction(params: ManualCompactionParams): Promise<Outcome<{ok: boolean}>> {
        const manual = this.manualManager();
        assert(manual != null, "手动压缩编排未经 CompactionFactory.createRunService 装配（模块级单例只承载 runCompaction 兼容面）");
        return manual.runManualCompaction(params);
    }

    /** 取消在途手动压缩（§二取消定案 kind `compaction`）。 */
    cancelManualCompaction(sessionId: string): void {
        const manual = this.manualManager();
        assert(manual != null, "手动压缩编排未经 CompactionFactory.createRunService 装配（模块级单例只承载 runCompaction 兼容面）");
        manual.cancelManualCompaction(sessionId);
    }
}

/** 带手动压缩编排的压缩执行服务（登记表 `compactionRun` 行体；manual 住内部行 manualCompactionManager——依赖在类内经取值属性行间取，对象装配拍板②）。 */
export class ManualCompactionRunServiceImpl extends DefaultCompactionRunServiceImpl {
    // nm-style: keep-local — registry 是编排与取消成员共享的登记表（cancelManualCompaction 中断的必须是 runManualCompaction 登记的那一份），manual 必须保持同一实例；内部行 manualCompactionManager 非常驻，install 换代重建时整套重排，与原字段直造一致。
    protected override manualManager(): ManualCompactionManager { return CoreInternal.get("manualCompactionManager"); }
}
