/**
 * workplace 域服务出口（`@novel-master/core/service/workplace`）：工作区服务
 * 端口与规则操作服务（layer-exports-plan §3.2 workplace 行 svc + H1 §4-100
 * 归位产物：四零件经登记表 `workplaceOps` 行实例转调——原出口单例
 * WorkplaceOpsService 随「不许模块级导出实例」退役，消费方经
 * `@novel-master/core/registry` 取；不再从出口转出）。能力契约 WorkplacePort
 * 声明本体住管理器层（internal/domain/manager/workplace/workplace.manager.ts），
 * 本出口整面转出保持既有导入路径不变。数据契约走
 * `@novel-master/core/model/workplace`。
 *
 * @module api/service/workplace
 */

export type { WorkplacePort } from "@/internal/domain/manager/workplace/workplace.manager.js";
export type { DefaultWorkplaceService } from "./impl/workplace.service.js";
