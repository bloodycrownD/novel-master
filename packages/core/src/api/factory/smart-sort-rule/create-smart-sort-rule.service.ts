/**
 * Factory for {@link DefaultSmartSortRuleService}（service-rules ①/§二 R5）：
 * 工厂装配管理器与逐方法转调服务，返回服务接口。
 *
 * @module service/smart-sort-rule/create-smart-sort-rule-service
 */

import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import { BUILTIN_SMART_SORT_RULE_ROWS } from "@/internal/domain/model/smart-sort-rule/builtin-smart-sort-rules.js";
import { SqliteSmartSortRuleRepository } from "@/internal/domain/repo/smart-sort-rule/impl/sqlite-smart-sort-rule.repository.js";
import { SmartSortRuleManager } from "@/internal/domain/manager/smart-sort-rule/smart-sort-rule.manager.js";
import { DefaultSmartSortRuleService } from "@/api/service/smart-sort-rule/impl/smart-sort-rule.service.js";
import type { SmartSortRuleService } from "@/api/service/smart-sort-rule/port/smart-sort-rule.port.js";

/** SmartSortRule service 工厂集合。 */
export const SmartSortRuleServiceFactory = {
    /**
   * Creates smart sort rule service.
   *
   * @param conn - Open connection after {@link NovelMasterBootstrap.init}
   */
    create({ conn }: { readonly conn: TdbcConnection }): SmartSortRuleService {
        const manager = new SmartSortRuleManager({
            conn,
            // 事务回调内会用 tx 句柄再调一次本工厂造仓储（多语句写入口包事务），
            // 所以这里传的是「按连接造仓储」的函数而不是一个已绑根连接的实例。
            createRules: (c) => new SqliteSmartSortRuleRepository(c),
            builtinSeed: BUILTIN_SMART_SORT_RULE_ROWS,
        });
        return new DefaultSmartSortRuleService(manager);
    },
} as const;
