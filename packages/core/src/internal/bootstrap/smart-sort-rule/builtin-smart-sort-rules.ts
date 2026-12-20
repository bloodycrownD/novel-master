/**
 * 内置智能排序规则幂等 seed。
 *
 * 出厂行常量（BUILTIN_SMART_SORT_RULE_ROWS）与行类型住
 * domain/model/smart-sort-rule/builtin-smart-sort-rules——领域常量不是种子逻辑，
 * seed 只管写入（先例：BUILTIN_PROVIDER_ROWS 住 model/provider）。
 *
 * 内置规则用固定整数编号（1..N）与 builtin = 1 标识：seed 每次启动
 * `INSERT OR IGNORE`——已存在的行（含被用户禁用/改名的内置规则）原样保留，
 * 不覆盖；因此「禁用某内置规则后重启保持禁用」。delete 对 builtin = 1 拒绝
 * （仅可禁用不可删除）；唯一删除路径是恢复默认。
 *
 * @module bootstrap/smart-sort-rule/builtin-smart-sort-rules
 */

import { TdbcTemplate } from "@/internal/infra/tdbc/logic/tdbc-template.js";
import { SmartSortRuleSql } from "@/internal/generated/sql/smart-sort-rule/smart_sort_rule.mapper.generated.js";
import type { TdbcConnection } from "@/api/driver/tdbc.js";
import { BUILTIN_SMART_SORT_RULE_ROWS } from "@/internal/domain/model/smart-sort-rule/builtin-smart-sort-rules.js";

/**
 * 内置智能排序规则 seed 操作族。
 */
export const BuiltinSmartSortRules = {
    /**
   * 幂等写入内置智能排序规则（按 id 主键 INSERT OR IGNORE，不覆盖存量行）。
   *
   * 错误通道同 `BuiltinProviders.seed`：事务内 SQL 级异常靠 throw 回滚，
   * 域内没有可判失败，故不套 `Result`。
   */
    async seed(conn: TdbcConnection): Promise<void> {
        const now = Date.now();
        for (const row of BUILTIN_SMART_SORT_RULE_ROWS) {
            await new TdbcTemplate(conn).execute(SmartSortRuleSql.insertBuiltinRule, { id: row.id, name: row.name, pattern: row.pattern, flags: row.flags, captureKind: row.captureKind, description: row.description, sortOrder: row.sortOrder, createdAtMs: now, updatedAtMs: now });
        }
    },
} as const;
