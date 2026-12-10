/**
 * workplace 规则操作服务端口（layer-exports-plan §4-100 H1 + §二 R4）：
 * 既有七成员是 `WorkplaceEval` / `WorkplaceLabels` / `WorkplaceDisplayAssembler` /
 * `RuleSnapshot` 四零件消费成员的逐字转调协议（排序 / 填充 / 规则评估口径不动）；
 * R4 六成员（规则族五成员 + 下一态查询）的编排住
 * `internal/domain/manager/workplace/workplace-rule-ops.manager.ts`，服务逐方法
 * 转调。数据契约走 `@novel-master/core/model/workplace`。
 *
 * @module api/service/workplace/port/workplace-ops
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { Outcome } from "@/api/common/errors/outcome.js";
import type { CoreMessageDescriptor } from "@/api/common/i18n/keys.js";
import type { DisplayState, InclusionMode, RuleState, SetDirRuleInput, WorkplaceDirRule } from "@/api/model/workplace/workplace-types.js";
import type { SortDirPathsOptions, SortFilesForDirOptions, WorkplaceFileSortMeta } from "@/internal/domain/component/workplace/workplace-eval.js";
import type { AssembleWorkplaceDisplayDeps, AssembleWorkplaceDisplayOptions, AssembleWorkplaceDisplayResult } from "@/internal/domain/manager/workplace/assemble-workplace-display.manager.js";
import type { RefreshRuleSnapshotDeps } from "@/internal/domain/manager/workplace/refresh-rule-snapshot.manager.js";
import type { MigrateRulesForRenameParams, MoveEntriesBatchParams, MoveEntriesBatchReport, WorkplaceRuleOpsSlice } from "@/internal/domain/manager/workplace/workplace-rule-ops.manager.js";

/** workplace 规则操作服务（排序评估 / 展示标签 / 常驻前缀组装 / 规则快照刷新 / R4 规则族编排）。 */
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

    /** 下一纳入态（auto→show→hide 循环；菜单「下一步」文案与写规则同一来源）。 */
    nextInclusionMode(current: InclusionMode): InclusionMode;
    /** 循环文件纳入态并写规则（R4；编排住 WorkplaceRuleOps）。 */
    cycleFileInclusion(p: { readonly workplace: WorkplaceRuleOpsSlice; readonly path: string; readonly currentMode: InclusionMode }): Promise<Result<InclusionMode, AppError>>;
    /** 切换目录规则启用，根目录规则不可关闭（R4；根锁 `WORKPLACE_ROOT_RULE_LOCKED` descriptor）。 */
    toggleDirRuleEnabled(p: { readonly workplace: WorkplaceRuleOpsSlice; readonly dirPath: string; readonly currentlyEnabled: boolean }): Promise<Result<boolean, AppError>>;
    /** 改名编排：kind 判定 → 通道分派移动 → 目录迁移规则（R4；迁移失败不推翻改名，沿 err 回传）。 */
    migrateRulesForRename(p: MigrateRulesForRenameParams): Promise<Result<void, AppError>>;
    /** 新建目录随建默认规则（R4；Core merge 语义，表单由端上映射）。 */
    setDefaultDirRule(p: { readonly workplace: WorkplaceRuleOpsSlice; readonly dirRule: SetDirRuleInput }): Promise<Result<void, AppError>>;
    /** 批量移动：自交/祖先拦截、保护路径校验、单项失败计 skipped，结构化 failures 文案映射留端上（R4）。 */
    moveEntriesBatch(p: MoveEntriesBatchParams): Promise<MoveEntriesBatchReport>;
}
