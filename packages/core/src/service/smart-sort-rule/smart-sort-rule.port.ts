/**
 * Smart sort rule service 端口：契约本体在 `domain/manager/smart-sort-rule/smart-sort-rule.port`，
 * 本文件只保留 service 侧既有导入路径（public barrel 与消费方不变）。
 *
 * @module service/smart-sort-rule/smart-sort-rule.port
 */

export type { SmartSortRuleMoveTarget, SmartSortRulePreviewDraft, SmartSortRulePreviewLine, SmartSortRulePreviewResult, SmartSortRuleService } from "@/domain/manager/smart-sort-rule/smart-sort-rule.port.js";
