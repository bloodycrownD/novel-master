/**
 * workplace 规则操作服务实现（layer-exports-plan §4-100 H1 + §二 R4）：既有七成员
 * 为 WorkplaceEval / WorkplaceLabels / WorkplaceDisplayAssembler / RuleSnapshot
 * 四零件本体成员的逐字转调（参数原样、返回原对象、排序 / 填充 / 规则评估口径
 * 不变）；R4 六成员逐方法转调 WorkplaceRuleOps 管理器（编排住管理器）。
 *
 * 无状态服务：导出单例名 `WorkplaceOpsService`（双端消费面零改动）。
 *
 * @module api/service/workplace/impl/workplace-ops
 */

import { WorkplaceEval } from "@/internal/domain/component/workplace/workplace-eval.js";
import type { SortDirPathsOptions, SortFilesForDirOptions, WorkplaceFileSortMeta } from "@/internal/domain/component/workplace/workplace-eval.js";
import { WorkplaceLabels } from "@/internal/domain/component/workplace/workplace-labels.js";
import type { CoreMessageDescriptor } from "@/api/common/i18n/keys.js";
import type { DisplayState, InclusionMode, RuleState, SetDirRuleInput, WorkplaceDirRule } from "@/api/model/workplace/workplace-types.js";
import { WorkplaceDisplayAssembler } from "@/internal/domain/manager/workplace/assemble-workplace-display.manager.js";
import type { AssembleWorkplaceDisplayDeps, AssembleWorkplaceDisplayOptions, AssembleWorkplaceDisplayResult } from "@/internal/domain/manager/workplace/assemble-workplace-display.manager.js";
import { RuleSnapshot } from "@/internal/domain/manager/workplace/refresh-rule-snapshot.manager.js";
import type { RefreshRuleSnapshotDeps } from "@/internal/domain/manager/workplace/refresh-rule-snapshot.manager.js";
import { WorkplaceRuleOps } from "@/internal/domain/manager/workplace/workplace-rule-ops.manager.js";
import type { MigrateRulesForRenameParams, MoveEntriesBatchParams, MoveEntriesBatchReport, WorkplaceRuleOpsSlice } from "@/internal/domain/manager/workplace/workplace-rule-ops.manager.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { Outcome } from "@/api/common/errors/outcome.js";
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

    assembleDisplay(sessionId: string, deps: AssembleWorkplaceDisplayDeps, options?: AssembleWorkplaceDisplayOptions): Promise<Outcome<AssembleWorkplaceDisplayResult>> {
        return WorkplaceDisplayAssembler.assemble(sessionId, deps, options);
    }

    refreshRuleSnapshot(sessionId: string, deps: RefreshRuleSnapshotDeps): Promise<Result<void, AppError>> {
        return RuleSnapshot.refresh(sessionId, deps);
    }

    nextInclusionMode(current: InclusionMode): InclusionMode {
        return WorkplaceRuleOps.nextInclusionMode(current);
    }

    cycleFileInclusion(p: { readonly workplace: WorkplaceRuleOpsSlice; readonly path: string; readonly currentMode: InclusionMode }): Promise<Result<InclusionMode, AppError>> {
        return WorkplaceRuleOps.cycleFileInclusion(p);
    }

    toggleDirRuleEnabled(p: { readonly workplace: WorkplaceRuleOpsSlice; readonly dirPath: string; readonly currentlyEnabled: boolean }): Promise<Result<boolean, AppError>> {
        return WorkplaceRuleOps.toggleDirRuleEnabled(p);
    }

    migrateRulesForRename(p: MigrateRulesForRenameParams): Promise<Result<void, AppError>> {
        return WorkplaceRuleOps.migrateRulesForRename(p);
    }

    setDefaultDirRule(p: { readonly workplace: WorkplaceRuleOpsSlice; readonly dirRule: SetDirRuleInput }): Promise<Result<void, AppError>> {
        return WorkplaceRuleOps.setDefaultDirRule(p);
    }

    moveEntriesBatch(p: MoveEntriesBatchParams): Promise<MoveEntriesBatchReport> {
        return WorkplaceRuleOps.moveEntriesBatch(p);
    }
}

/** 无状态单例（双端 handler / renderer / 仓储共用同一实例），单例名零改动。 */
export const WorkplaceOpsService: WorkplaceOpsServicePort = new DefaultWorkplaceOpsService();
