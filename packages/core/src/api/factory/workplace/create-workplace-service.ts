/**
 * Workplace service factory.
 *
 * @module service/workplace/create-workplace-service
 */

import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import { SqliteVfsEntryRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import { SqliteSmartSortRuleRepository } from "@/internal/domain/repo/smart-sort-rule/impl/sqlite-smart-sort-rule.repository.js";
import { SmartSortRuleServiceFactory } from "@/api/factory/smart-sort-rule/create-smart-sort-rule.service.js";
import { SqliteWorkplaceRepository } from "@/internal/domain/repo/workplace/impl/sqlite-workplace.repository.js";
import { WorkplaceManager } from "@/internal/domain/manager/workplace/workplace.manager.js";

/** Workplace service 工厂集合。 */
export const WorkplaceServiceFactory = {
    /**
   * Creates a {@link WorkplaceService} bound to one workplace subtree root.
   *
   * 产出管理器实例（实现宿主）：workplace 的消费面（apps runtime、toolCtx 的
   * `Pick<WorkplaceService, "setDirRule" | "getDirRule" | "listDirRules">`、
   * agent-runner 的展示组装）都声明在 model 层全量接口上，`listDirRules` /
   * `renderFileTree` 仅内部消费、不进门面，故按消费侧直接注入管理器（见
   * workplace.service.ts 门面头注释）；`WorkplaceManager` 可结构化赋给
   * `WorkplaceService`，三端 runtime 零改动。
   *
   * @param deps.conn - Open connection after {@link NovelMasterBootstrap.init}
   * @param deps.rootPath - 工作区根绝对路径（如 `/workplace`、`/projects/{pid}/workplace`、
   *   `/projects/{pid}/sessions/{sid}/workplace`）
   */
    create({ conn, rootPath }: { readonly conn: TdbcConnection; readonly rootPath: string }): WorkplaceManager {
        // smart 规则装配统一走 SmartSortRuleService.listCompiledRules（core/C-2），
        // 与管理页/CLI 同源，消除工厂内联「listOrdered→filter→compile」平行实现。
        const smartSortRuleService = SmartSortRuleServiceFactory.create({ conn });
        return new WorkplaceManager({
            conn,
            rootPath,
            vfs: new SqliteVfsEntryRepository(conn),
            workplace: new SqliteWorkplaceRepository(conn),
            // 懒加载 smart 规则 provider：仅当存在 sortField='smart' 的
            // 目录规则时才被调用（查表 + 编译，启用过滤由 service 承担）；三端
            // runtime 均经本工厂构造，零逐端接线。
            smartRules: () => smartSortRuleService.listCompiledRules(),
            // 原始行 provider（L1 签名采样，core/B-3）：仅查表不编译，同一 repo 类
            // （每次新建实例、共享同一 conn）。
            smartRuleRows: () => new SqliteSmartSortRuleRepository(conn).listOrdered(),
        });
    },
} as const;
