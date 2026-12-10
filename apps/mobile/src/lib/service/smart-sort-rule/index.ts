/**
 * 智能排序规则域出口（spec service-composition §2.1）：只 re-export 域端口类型，
 * 不转出任何实现值（裁决 7）。界面 / hooks 引域内类型从这里取；服务实例
 * 一律经登记表取用：`Services.get('smartSortRule')`（@/lib/service/registry）。
 */
export type {SmartSortRuleHandle, SmartSortRuleDomainService, SmartSortPatternMatchParams, MatchSmartSortPatternResult} from './port/smart-sort-rule.port';
