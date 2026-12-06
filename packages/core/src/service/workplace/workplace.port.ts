/**
 * Workplace service 端口：契约本体在 `domain/model/workplace/workplace.port`，
 * 本文件只保留 service 侧既有导入路径（public barrel 与消费方不变）。
 *
 * @module service/workplace/workplace.port
 */

export type { SmartRulesProvider, SmartRuleRowsProvider, WorkplaceLiveView, WorkplacePersistBlock, WorkplaceMaterialized, WorkplaceService } from "@/domain/model/workplace/workplace.port.js";
