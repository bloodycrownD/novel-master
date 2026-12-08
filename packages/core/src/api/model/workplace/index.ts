/**
 * workplace 域数据契约出口（`@novel-master/core/model/workplace`）：工作区
 * 规则类型、列表行形态与默认目录规则（layer-exports-plan §3.2 workplace 行
 * mdl 段）。规则评估与展示装配零件走 `@novel-master/core/service/workplace`。
 *
 * @module api/model/workplace
 */

export type { InclusionMode, SortField, SortOrder, FillPolicy, WorkplaceListRow, WorkplaceDirEntry, WorkplaceDirRule, SetDirRuleInput, SetFileRuleInput } from "@/internal/domain/model/workplace/workplace-types.js";
export type { WorkplaceRuleView } from "@/internal/domain/model/workplace/workplace-rule-view.js";
export { DEFAULT_WORKPLACE_DIR_RULE } from "@/internal/domain/model/workplace/default-dir-rule.js";
