/**
 * workplace 规则操作服务端口（layer-exports-plan §4-100 H1）：`WorkplaceEval` /
 * `WorkplaceLabels` / `WorkplaceDisplayAssembler` / `RuleSnapshot` 四零件消费
 * 成员的逐字转调协议；排序 / 填充 / 规则评估口径不动。数据契约走
 * `@novel-master/core/model/workplace`。
 *
 * @module api/service/workplace/port/workplace-ops
 */

import type { AppError } from "@/internal/errors/app-error.js";
import type { Result } from "@/internal/errors/either.js";
import type { Outcome } from "@/internal/errors/outcome.js";
import type { CoreMessageDescriptor } from "@/internal/i18n/keys.js";
import type { DisplayState, InclusionMode, RuleState, WorkplaceDirRule } from "@/internal/domain/model/workplace/workplace-types.js";
import type { SortDirPathsOptions, SortFilesForDirOptions, WorkplaceFileSortMeta } from "@/internal/domain/component/workplace/workplace-eval.js";
import type { AssembleWorkplaceDisplayDeps, AssembleWorkplaceDisplayOptions, AssembleWorkplaceDisplayResult } from "@/internal/domain/manager/workplace/assemble-workplace-display.manager.js";
import type { RefreshRuleSnapshotDeps } from "@/internal/domain/manager/workplace/refresh-rule-snapshot.manager.js";

/** workplace 规则操作服务（排序评估 / 展示标签 / 常驻前缀组装 / 规则快照刷新）。 */
export interface WorkplaceOpsService {
    /** 目录路径排序（`WorkplaceEval.sortDirPaths` 转调；smart 规则透传口径不变）。 */
    sortDirPaths(paths: readonly string[], parentDirRule: WorkplaceDirRule | null, opts?: SortDirPathsOptions): string[];
    /** 目录内文件排序（`WorkplaceEval.sortFilesForDir` 转调；排序口径不变）。 */
    sortFilesForDir(files: readonly WorkplaceFileSortMeta[], dirRule: WorkplaceDirRule | null, opts?: SortFilesForDirOptions): WorkplaceFileSortMeta[];
    /** 规则状态标签 descriptor（`WorkplaceLabels.ruleStateLabel` 转调；i18n key 不变）。 */
    ruleStateLabel(state: RuleState): CoreMessageDescriptor;
    /** 包含模式标签 descriptor（`WorkplaceLabels.inclusionModeLabel` 转调）。 */
    inclusionModeLabel(mode: InclusionMode): CoreMessageDescriptor;
    /** 展示状态标签 descriptor（`WorkplaceLabels.displayStateLabel` 转调）。 */
    displayStateLabel(state: DisplayState): CoreMessageDescriptor;
    /** 常驻工作区前缀组装（`WorkplaceDisplayAssembler.assemble` 转调；Outcome 通道与填充口径不变）。 */
    assembleDisplay(sessionId: string, deps: AssembleWorkplaceDisplayDeps, options?: AssembleWorkplaceDisplayOptions): Promise<Outcome<AssembleWorkplaceDisplayResult>>;
    /** 规则保存后刷新会话快照并清文件缓存（`RuleSnapshot.refresh` 转调；evaluate→写 canon→clear 顺序不变）。 */
    refreshRuleSnapshot(sessionId: string, deps: RefreshRuleSnapshotDeps): Promise<Result<void, AppError>>;
}
