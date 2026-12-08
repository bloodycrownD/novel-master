/**
 * 智能排序规则域服务出口（`@novel-master/core/service/smart-sort-rule`）：
 * 规则服务端口与编辑器零件服务（layer-exports-plan §3.2 smart-sort-rule 行
 * svc + H1 §4-85 归位后）。四零件（编译 / 匹配 / 高亮 / 解析）经
 * SmartSortParts 单例逐字转调，本体不再从出口转出。数据契约走
 * `@novel-master/core/model/smart-sort-rule`。
 *
 * @module api/service/smart-sort-rule
 */

export type {
    SmartSortRuleService,
    SmartSortRuleMoveTarget,
} from "./port/smart-sort-rule.port.js";
export type {
    SmartSortPartsService,
    MatchSmartSortPatternResult,
    SmartSortPatternMatch,
    ParsedPatternInput,
} from "./port/smart-sort-parts.port.js";
export { SmartSortParts } from "./impl/smart-sort-parts.service.js";
