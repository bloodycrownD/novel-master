/**
 * workplace 规则操作服务实现（layer-exports-plan §4-100 H1 + §二 R4）：既有成员
 * 为 WorkplaceEval / WorkplaceLabels / RuleSnapshot 零件本体成员的逐字转调
 * （参数原样、返回原对象、排序 / 填充 / 规则评估口径不变）；R4 成员逐方法转调
 * WorkplaceRuleOps 管理器（编排住管理器）。展示组装（WorkplaceDisplayAssembler）
 * 由 prompt 编排链直调零件本体，不占端口成员。
 *
 * 无状态服务（登记表 `workplaceOps` 常驻行；行体 `() => new DefaultWorkplaceOpsService()`，
 * 原出口单例 `WorkplaceOpsService` 随「不许模块级导出实例」退役，消费方经 CoreServices.get("workplaceOpsService")）。
 *
 * @module api/service/workplace/impl/workplace-ops
 */

import { WorkplaceEval } from "@/internal/domain/component/workplace/workplace-eval.js";
import type { SortDirPathsOptions, SortFilesForDirOptions, WorkplaceFileSortMeta } from "@/internal/domain/component/workplace/workplace-eval.js";
import { WorkplaceLabels } from "@/internal/domain/component/workplace/workplace-labels.js";
import type { CoreMessageDescriptor } from "@/api/common/i18n/keys.js";
import type { DisplayState, InclusionMode, RuleState, SetDirRuleInput, WorkplaceDirRule } from "@/api/model/workplace/workplace-types.js";
import { RuleSnapshot } from "@/internal/domain/manager/workplace/refresh-rule-snapshot.manager.js";
import type { RefreshRuleSnapshotDeps } from "@/internal/domain/manager/workplace/refresh-rule-snapshot.manager.js";
import { WorkplaceRuleOps } from "@/internal/domain/manager/workplace/workplace-rule-ops.manager.js";
import type { MigrateRulesForRenameParams, MoveEntriesBatchParams, MoveEntriesBatchReport, WorkplaceRuleOpsSlice } from "@/internal/domain/manager/workplace/workplace-rule-ops.manager.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { WorkplaceOpsService as WorkplaceOpsServicePort } from "../port/workplace-ops.port.js";

export class DefaultWorkplaceOpsService implements WorkplaceOpsServicePort {
    sortDirPaths(paths: readonly string[], parentDirRule: WorkplaceDirRule | null, opts?: SortDirPathsOptions): string[] {
        return WorkplaceEval.sortDirPaths(paths, parentDirRule, opts);
    }

    sortFilesForDir(files: readonly WorkplaceFileSortMeta[], dirRule: WorkplaceDirRule | null, opts?: SortFilesForDirOptions): WorkplaceFileSortMeta[] {
        return WorkplaceEval.sortFilesForDir(files, dirRule, opts);
    }

    ruleStateLabel(state: RuleState): CoreMessageDescriptor {
        return WorkplaceLabels.ruleStateLabel(state);
    }

    inclusionModeLabel(mode: InclusionMode): CoreMessageDescriptor {
        return WorkplaceLabels.inclusionModeLabel(mode);
    }

    displayStateLabel(state: DisplayState): CoreMessageDescriptor {
        return WorkplaceLabels.displayStateLabel(state);
    }

    // nm-style: keep-public — R4 跨层唯一入口：RuleSnapshot 住 core internal，生产调用方在 desktop IPC 与 mobile vfs 仓储经出口单例消费，薄门面保留。
    refreshRuleSnapshot(sessionId: string, deps: RefreshRuleSnapshotDeps): Promise<Result<void, AppError>> {
        return RuleSnapshot.refresh(sessionId, deps);
    }

    nextInclusionMode(current: InclusionMode): InclusionMode {
        return WorkplaceRuleOps.nextInclusionMode(current);
    }

    cycleFileInclusion(p: { readonly workplace: WorkplaceRuleOpsSlice; readonly path: string; readonly currentMode: InclusionMode }): Promise<Result<InclusionMode, AppError>> {
        return WorkplaceRuleOps.cycleFileInclusion(p);
    }

    toggleDirRuleEnabled(p: { readonly workplace: WorkplaceRuleOpsSlice; readonly rootPath: string; readonly dirPath: string; readonly currentlyEnabled: boolean }): Promise<Result<boolean, AppError>> {
        return WorkplaceRuleOps.toggleDirRuleEnabled(p);
    }

    migrateRulesForRename(p: MigrateRulesForRenameParams): Promise<Result<void, AppError>> {
        return WorkplaceRuleOps.migrateRulesForRename(p);
    }

    setDefaultDirRule(p: { readonly workplace: WorkplaceRuleOpsSlice; readonly rootPath: string; readonly dirRule: SetDirRuleInput }): Promise<Result<void, AppError>> {
        return WorkplaceRuleOps.setDefaultDirRule(p);
    }

    moveEntriesBatch(p: MoveEntriesBatchParams): Promise<MoveEntriesBatchReport> {
        return WorkplaceRuleOps.moveEntriesBatch(p);
    }
}
