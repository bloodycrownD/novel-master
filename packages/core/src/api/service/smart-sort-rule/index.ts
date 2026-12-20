/**
 * 智能排序规则域服务出口（`@novel-master/core/service/smart-sort-rule`）：
 * 规则服务端口。规则写口转调管理器，草稿校验与匹配测试在本服务层编排。数据契约走
 * `@novel-master/core/model/smart-sort-rule`。
 *
 * @module api/service/smart-sort-rule
 */

export type {
    SmartSortRuleService,
    SmartSortRuleQueryParams,
    SmartSortRuleUpdateParams,
    SmartSortRuleDeleteParams,
    SmartSortDraftFields,
    MatchSmartSortPatternResult,
    SmartSortPatternMatch,
} from "./port/smart-sort-rule.port.js";
export type { SmartSortPatternMatchParams } from "@/internal/domain/component/smart-sort-rule/smart-sort-pattern.scanner.js";
