/**
 * 智能排序规则域服务出口（`@novel-master/core/service/smart-sort-rule`）：
 * 规则服务端口与编辑器零件服务。编译零件经 DefaultSmartSortPartsService 逐字转调；
 * 规则写口转调管理器，匹配测试在本服务层编排。数据契约走
 * `@novel-master/core/model/smart-sort-rule`。
 *
 * @module api/service/smart-sort-rule
 */

export type {
    SmartSortRuleService,
    SmartSortRuleQueryParams,
    SmartSortRuleUpdateParams,
    SmartSortRuleDeleteParams,
} from "./port/smart-sort-rule.port.js";
export type {
    SmartSortPartsService,
    MatchSmartSortPatternResult,
    SmartSortPatternMatch,
} from "./port/smart-sort-parts.port.js";
export { DefaultSmartSortPartsService } from "./impl/smart-sort-parts.service.js";
