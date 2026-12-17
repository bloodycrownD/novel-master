/**
 * workplace 域服务出口（`@novel-master/core/service/workplace`）：工作区服务端口
 * WorkplaceService（基于条目规则的计算；规则读写走 `@novel-master/core/service/vfs`）。
 * 数据契约走 `@novel-master/core/model/workplace`。
 *
 * @module api/service/workplace
 */

export type { WorkplaceService } from "./port/workplace.port.js";
