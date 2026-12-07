/**
 * Workplace service factory.
 *
 * @module service/workplace/create-workplace-service
 */

import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import { SqliteVfsEntryRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import { SqliteSmartSortRuleRepository } from "@/internal/domain/repo/smart-sort-rule/impl/sqlite-smart-sort-rule.repository.js";
import { SmartSortRuleServiceFactory } from "@/internal/bootstrap/smart-sort-rule/create-smart-sort-rule.service.js";
import { SqliteWorkplaceRepository } from "@/internal/domain/repo/workplace/impl/sqlite-workplace.repository.js";
import { DefaultWorkplaceService } from "@/api/service/workplace/impl/workplace.service.js";
import type { WorkplaceService } from "@/internal/domain/model/workplace/workplace.js";

/** Workplace service 工厂集合。 */
export const WorkplaceServiceFactory = {
    /**
   * Creates a {@link WorkplaceService} bound to one workplace subtree root.
   *
   * @param conn - Open connection after {@link NovelMasterBootstrap.bootstrap}
   * @param rootPath - 工作区根绝对路径（如 `/workplace`、`/projects/{pid}/workplace`、
   *   `/projects/{pid}/sessions/{sid}/workplace`）
   */
    create(conn: TdbcConnection, rootPath: string): WorkplaceService {
        // smart 规则装配统一走 SmartSortRuleService.listCompiledRules（core/C-2），
        // 与管理页/CLI 同源，消除工厂内联「listOrdered→filter→compile」平行实现。
        const smartSortRuleService = SmartSortRuleServiceFactory.create(conn);
        return new DefaultWorkplaceService({
            conn,
            rootPath,
            vfs: new SqliteVfsEntryRepository(conn),
            workplace: new SqliteWorkplaceRepository(conn),
            // 懒加载 smart 规则 provider（Step 6）：仅当存在 sortField='smart' 的
            // 目录规则时才被调用（查表 + 编译，启用过滤由 service 承担）；三端
            // runtime 均经本工厂构造，零逐端接线。
            smartRules: () => smartSortRuleService.listCompiledRules(),
            // 原始行 provider（L1 签名采样，core/B-3）：仅查表不编译，同一 repo 类
            // （每次新建实例、共享同一 conn）。
            smartRuleRows: () => new SqliteSmartSortRuleRepository(conn).listOrdered(),
        });
    },
} as const;
