/**
 * maintenance 域出口：调度器再导出。
 *
 * 消费方（写入原语 / 锚点删除链 / bootstrap / db-maintenance）一律经本桶
 * import {@link Maintenance}。内置任务清单的组装（含 version-cleanup 的
 * 保留上限读取口注入）在 `service/maintenance`（变更点 3：装配点在 service）——
 * 引本桶不会注册任务。
 *
 * @module domain/manager/maintenance
 */

export { Maintenance } from "../../../infra/task-scheduler/maintenance-registry.js";
export type { MaintenanceProgress, MaintenanceRunContext, MaintenanceTask, MaintenanceTaskId } from "../../../infra/task-scheduler/maintenance-registry.js";
