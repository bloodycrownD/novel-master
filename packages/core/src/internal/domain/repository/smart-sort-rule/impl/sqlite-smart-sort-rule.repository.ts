/**
 * SQLite `smart_sort_rule` repository.
 *
 * @module domain/repo/smart-sort-rule/sqlite-smart-sort-rule.repository
 */

import type { Row } from "@/api/driver/tdbc.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import type { SmartSortCaptureKind, SmartSortRule } from "@/api/model/smart-sort-rule/smart-sort-rule.js";
import { BaseRepository } from "../../common/base.repository.js";
import type { SmartSortRulePort } from "../port/smart-sort-rule.port.js";
import { SmartSortRuleSql } from "@/internal/generated/sql/smart-sort-rule/smart_sort_rule.mapper.generated.js";

function rowToRule(row: Row): SmartSortRule {
    const captureKind = String(row.capture_kind ?? "smart");
    return {
        ruleId: String(row.rule_id),
        name: String(row.name),
        pattern: String(row.pattern),
        flags: String(row.flags ?? ""),
        captureKind: (["smart", "fixed_min", "fixed_max"] as const).includes(captureKind as "smart" | "fixed_min" | "fixed_max") ? (captureKind as SmartSortCaptureKind) : "smart",
        description: row.description != null ? String(row.description) : null,
        enabled: Number(row.enabled) !== 0,
        sortOrder: Number(row.sort_order),
        createdAtMs: Number(row.created_at_ms),
        updatedAtMs: Number(row.updated_at_ms),
    };
}

/** TDBC-backed smart sort rule repository. */
export class SqliteSmartSortRuleRepository extends BaseRepository implements SmartSortRulePort {
    // nm-style: keep-public — SmartSortRulePort 端口方法（smart-sort-rule.port 声明）：SmartSortRuleService 经 rules() 端口读口多处调用（11 处），workplace 工厂 smartRuleRows 亦经端口消费。
    async listOrdered(): Promise<Result<SmartSortRule[], AppError>> {
        const rows = await this.tdbcTemplate.query(SmartSortRuleSql.listOrdered, {});
        return Result.ok(rows.map(rowToRule));
    }

    async find(ruleId: string): Promise<Result<SmartSortRule | null, AppError>> {
        const rows = await this.tdbcTemplate.query(SmartSortRuleSql.find, { ruleId });
        if (rows.length === 0) {
            return Result.ok(null);
        }
        return Result.ok(rowToRule(rows[0]!));
    }

    async insert(rule: SmartSortRule): Promise<Result<void, AppError>> {
        await this.tdbcTemplate.execute(SmartSortRuleSql.insert, {
            ruleId: rule.ruleId,
            name: rule.name,
            pattern: rule.pattern,
            flags: rule.flags,
            captureKind: rule.captureKind,
            description: rule.description,
            enabled: rule.enabled ? 1 : 0,
            sortOrder: rule.sortOrder,
            createdAtMs: rule.createdAtMs,
            updatedAtMs: rule.updatedAtMs,
        });
        return Result.ok(undefined);
    }

    async update(rule: SmartSortRule): Promise<Result<void, AppError>> {
        await this.tdbcTemplate.execute(SmartSortRuleSql.update, {
            ruleId: rule.ruleId,
            name: rule.name,
            pattern: rule.pattern,
            flags: rule.flags,
            captureKind: rule.captureKind,
            description: rule.description,
            enabled: rule.enabled ? 1 : 0,
            sortOrder: rule.sortOrder,
            updatedAtMs: rule.updatedAtMs,
        });
        return Result.ok(undefined);
    }

    /**
   * 每片至多 200 对（对齐 `SqliteMessageRepository.BATCH_PARAM_BUILD_CHUNK`）：
   * 老版本 SQLite 有 999 变量上限，一对占 2 个变量 ⇒ 单片 200 对 = 400 变量，
   * 留足余量。600 对的 reorder 会分 3 片下发。
   */
    private static readonly SORT_ORDER_CHUNK = 200;

    /** nm-style: keep-public — 实现 SmartSortRulePort.updateSortOrders 端口方法；内联会把分块 CASE/IN 批量更新 SQL 搬进调用层。 */
    async updateSortOrders(pairs: readonly { readonly ruleId: string; readonly sortOrder: number }[]): Promise<Result<void, AppError>> {
        // 空数组直接返回，不发 SQL（照 batchInsert 的空数组约定）。
        if (pairs.length !== 0) {
            const chunkSize = SqliteSmartSortRuleRepository.SORT_ORDER_CHUNK;
            for (let start = 0; start < pairs.length; start += chunkSize) {
                // mapper 的 <foreach> 按占位符**出现顺序**逐个绑定：CASE 里先绑每对的
                // ruleId/sortOrder，WHERE 的 IN 再绑一遍 ruleId。
                await this.tdbcTemplate.execute(SmartSortRuleSql.updateSortOrders, { pairs: pairs.slice(start, start + chunkSize) });
            }
        }
        return Result.ok(undefined);
    }

    async delete(ruleId: string): Promise<Result<void, AppError>> {
        await this.tdbcTemplate.execute(SmartSortRuleSql.delete, { ruleId });
        return Result.ok(undefined);
    }

    /** nm-style: keep-public — 实现 SmartSortRulePort.deleteAll 端口方法；内联会把删除 SQL 搬进调用层。 */
    async deleteAll(): Promise<Result<void, AppError>> {
        await this.tdbcTemplate.execute(SmartSortRuleSql.deleteAll, {});
        return Result.ok(undefined);
    }

    /** nm-style: keep-public — 实现 SmartSortRulePort.nextSortOrder 端口方法；内联会把 MAX 查询 SQL 搬进调用层。 */
    async nextSortOrder(): Promise<Result<number, AppError>> {
        const rows = await this.tdbcTemplate.query(SmartSortRuleSql.nextSortOrder, {});
        const max = Number(rows[0]?.max_sort ?? 0);
        return Result.ok(max + 1);
    }
}
