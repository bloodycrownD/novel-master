/**
 * workplace 域服务出口（`@novel-master/core/service/workplace`）：工作区服务
 * 端口与规则操作服务（layer-exports-plan §3.2 workplace 行 svc + H1 §4-100
 * 归位产物：四零件经 WorkplaceOpsService 转调，不再从出口转出）。数据契约走
 * `@novel-master/core/model/workplace`。
 *
 * @module api/service/workplace
 */

export type { WorkplaceService } from "@/internal/domain/model/workplace/workplace.js";
export type { DefaultWorkplaceService } from "./impl/workplace.service.js";
export { WorkplaceOpsService } from "./impl/workplace-ops.service.js";
