/**
 * workplace 域数据契约出口（`@novel-master/core/model/workplace`）：工作区
 * 规则类型、条目行/列表行/目录项形态、评估产物与默认目录规则。
 *
 * @module api/model/workplace
 */

export type {
    CompiledSmartSortRule,
    DisplayState,
    FillPolicy,
    InclusionMode,
    RuleState,
    SortDirPathsOptions,
    SortFilesForDirOptions,
    SortField,
    SortOrder,
    WorkplaceDirEntry,
    WorkplaceDisplayStatus,
    WorkplaceFileSortMeta,
    WorkplaceListRow,
    WorkplaceRuleRow,
} from "./workplace.js";
export type { WorkplaceRuleView } from "./workplace-rule-view.js";
export type { WorkplaceLiveView, WorkplacePersistBlock } from "./workplace-views.js";
export { DEFAULT_WORKPLACE_DIR_RULE } from "./default-dir-rule.js";
