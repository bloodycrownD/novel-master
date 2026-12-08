/**
 * workplace 规则操作服务实现（layer-exports-plan §4-100 H1）：方法体为
 * WorkplaceEval / WorkplaceLabels / WorkplaceDisplayAssembler / RuleSnapshot
 * 四零件本体成员的逐字转调（参数原样、返回原对象、排序 / 填充 / 规则评估
 * 口径不变）——端口协议边界，不是单行转手 wrapper。
 *
 * @module api/service/workplace/impl/workplace-ops
 */

import { WorkplaceEval } from "@/internal/domain/component/workplace/workplace-eval.js";
import type { SortDirPathsOptions, SortFilesForDirOptions, WorkplaceFileSortMeta } from "@/internal/domain/component/workplace/workplace-eval.js";
import { WorkplaceLabels } from "@/internal/domain/component/workplace/workplace-labels.js";
import type { CoreMessageDescriptor } from "@/api/common/i18n/keys.js";
import type { DisplayState, InclusionMode, RuleState, WorkplaceDirRule } from "@/api/model/workplace/workplace-types.js";
import { WorkplaceDisplayAssembler } from "@/internal/domain/manager/workplace/assemble-workplace-display.manager.js";
import type { AssembleWorkplaceDisplayDeps, AssembleWorkplaceDisplayOptions, AssembleWorkplaceDisplayResult } from "@/internal/domain/manager/workplace/assemble-workplace-display.manager.js";
import { RuleSnapshot } from "@/internal/domain/manager/workplace/refresh-rule-snapshot.manager.js";
import type { RefreshRuleSnapshotDeps } from "@/internal/domain/manager/workplace/refresh-rule-snapshot.manager.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { Outcome } from "@/api/common/errors/outcome.js";
import type { WorkplaceOpsService as WorkplaceOpsServicePort } from "../port/workplace-ops.port.js";

export const WorkplaceOpsService = {
    sortDirPaths(paths: readonly string[], parentDirRule: WorkplaceDirRule | null, opts?: SortDirPathsOptions): string[] {
        return WorkplaceEval.sortDirPaths(paths, parentDirRule, opts);
    },

    sortFilesForDir(files: readonly WorkplaceFileSortMeta[], dirRule: WorkplaceDirRule | null, opts?: SortFilesForDirOptions): WorkplaceFileSortMeta[] {
        return WorkplaceEval.sortFilesForDir(files, dirRule, opts);
    },

    ruleStateLabel(state: RuleState): CoreMessageDescriptor {
        return WorkplaceLabels.ruleStateLabel(state);
    },

    inclusionModeLabel(mode: InclusionMode): CoreMessageDescriptor {
        return WorkplaceLabels.inclusionModeLabel(mode);
    },

    displayStateLabel(state: DisplayState): CoreMessageDescriptor {
        return WorkplaceLabels.displayStateLabel(state);
    },

    assembleDisplay(sessionId: string, deps: AssembleWorkplaceDisplayDeps, options?: AssembleWorkplaceDisplayOptions): Promise<Outcome<AssembleWorkplaceDisplayResult>> {
        return WorkplaceDisplayAssembler.assemble(sessionId, deps, options);
    },

    refreshRuleSnapshot(sessionId: string, deps: RefreshRuleSnapshotDeps): Promise<Result<void, AppError>> {
        return RuleSnapshot.refresh(sessionId, deps);
    },
} as const satisfies WorkplaceOpsServicePort;
