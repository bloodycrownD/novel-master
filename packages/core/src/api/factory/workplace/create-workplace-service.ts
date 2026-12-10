/**
 * Workplace service factory（§5.4 拆两路）。
 *
 * **应用侧**：{@link WorkplaceServiceFactory.create} 交付 `DefaultWorkplaceService`
 * 门面（IPC handler / mobile runtime 用，方法面 = `WorkplaceService` 端口不变）。
 * **核心内部链**：{@link WorkplaceServiceFactory.createManager} 交付管理器实例
 * （turn 工厂自建 workplace 管理器的内部入口——门面没有 `listDirRules` /
 * `renderFileTree`，而 BuiltinToolContext / overflow-sink / agent-runner 的核心
 * 内部链正依赖它们；core 内部持管理器合法，apps 不经此成员）。
 *
 * @module api/factory/workplace/create-workplace-service
 */

import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import { SqliteVfsEntryRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import { SqliteSmartSortRuleRepository } from "@/internal/domain/repo/smart-sort-rule/impl/sqlite-smart-sort-rule.repository.js";
import { SmartSortRuleServiceFactory } from "@/api/factory/smart-sort-rule/create-smart-sort-rule.service.js";
import { SqliteWorkplaceRepository } from "@/internal/domain/repo/workplace/impl/sqlite-workplace.repository.js";
import { WorkplaceManager } from "@/internal/domain/manager/workplace/workplace.manager.js";
import { DefaultWorkplaceService } from "@/api/service/workplace/impl/workplace.service.js";

/** Workplace service 工厂集合。 */
export const WorkplaceServiceFactory = {
    /**
   * Creates a {@link DefaultWorkplaceService} bound to one workplace subtree root
   * （应用侧门面；实现宿主见 {@link WorkplaceServiceFactory.createManager}）。
   *
   * @param deps.conn - Open connection after {@link NovelMasterBootstrap.init}
   * @param deps.rootPath - 工作区根绝对路径（如 `/workplace`、`/projects/{pid}/workplace`、
   *   `/projects/{pid}/sessions/{sid}/workplace`）
   */
    create({ conn, rootPath }: { readonly conn: TdbcConnection; readonly rootPath: string }): DefaultWorkplaceService {
        return new DefaultWorkplaceService(WorkplaceServiceFactory.createManager({conn, rootPath}));
    },

    /**
   * 核心内部链入口：交付 {@link WorkplaceManager} 实例（turn 工厂自建，§5.4
   * workplace 行）。装配链与 smart 规则 provider 收在本方法内；apps 装配一律走
   * {@link WorkplaceServiceFactory.create} 门面。
   */
    createManager({ conn, rootPath }: { readonly conn: TdbcConnection; readonly rootPath: string }): WorkplaceManager {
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
