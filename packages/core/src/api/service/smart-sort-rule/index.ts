/**
 * 智能排序规则域服务出口（`@novel-master/core/service/smart-sort-rule`）：
 * 规则服务端口与编辑器零件服务（layer-exports-plan §3.2 smart-sort-rule 行
 * svc + H1 §4-85 归位后）。编译零件经 DefaultSmartSortPartsService 逐字转调；R5 编排
 * 成员（exportYaml / importYaml / matchPattern）在 SmartSortRuleService 端口，
 * 编排住 `domain/manager/smart-sort-rule` 管理器。匹配零件本体收回 internal
 * （service-rules §一表 23），`/pattern/flags` 解析与高亮切分两展示件撤出核心
 * 包（§一表 24/25，两端各持本地拷贝）。数据契约走
 * `@novel-master/core/model/smart-sort-rule`。
 *
 * @module api/service/smart-sort-rule
 */

export type {
    SmartSortRuleService,
    SmartSortRuleMoveTarget,
    SmartSortImportOutcome,
} from "./port/smart-sort-rule.port.js";
export type {
    SmartSortPartsService,
    MatchSmartSortPatternResult,
    SmartSortPatternMatch,
} from "./port/smart-sort-parts.port.js";
export { DefaultSmartSortPartsService } from "./impl/smart-sort-parts.service.js";
