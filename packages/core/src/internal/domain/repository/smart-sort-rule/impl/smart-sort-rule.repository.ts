/**
 * SQLite 实现的 {@link SmartSortRulePort}。
 *
 * @module domain/repository/smart-sort-rule/impl/smart-sort-rule.repository
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { SmartSortRule, type SmartSortCaptureKind, type SmartSortRuleDeleteParams, type SmartSortRuleQueryParams, type SmartSortRuleUpdateParams } from "@/api/model/smart-sort-rule/smart-sort-rule.js";
import { BaseRepository } from "../../common/base.repository.js";
import type { SmartSortRulePort } from "../port/smart-sort-rule.port.js";
import { SmartSortRuleSql } from "@/internal/generated/sql/smart-sort-rule/smart_sort_rule.mapper.generated.js";

const SORT_ORDER_CHUNK = 200;

/** TDBC-backed smart_sort_rule repository。 */
export class SmartSortRuleRepository extends BaseRepository implements SmartSortRulePort {
    async queryByParams(params: SmartSortRuleQueryParams): Promise<Result<SmartSortRule[], AppError>> {
        if (params.ids?.length !== 0) {
            const rows = await this.tdbcTemplate.query(SmartSortRuleSql.queryByParams, {
                id: params.id,
                ids: params.ids,
                enabled: params.enabled === undefined ? undefined : Number(params.enabled),
                builtin: params.builtin === undefined ? undefined : Number(params.builtin),
            });
            return Result.ok(rows.map((row): SmartSortRule => {
                const captureKind = String(row.capture_kind ?? "smart");
                const known = (["smart", "fixed_min", "fixed_max"] as const).includes(captureKind as SmartSortCaptureKind);
                return new SmartSortRule(Number(row.id), String(row.name), String(row.pattern), String(row.flags ?? ""), known ? (captureKind as SmartSortCaptureKind) : "smart", row.description != null ? String(row.description) : null, Number(row.enabled) !== 0, Number(row.sort_order), Number(row.builtin) !== 0, Number(row.created_at_ms), Number(row.updated_at_ms));
            }));
        }
        return Result.ok([]);
    }

    async insert(rule: SmartSortRule): Promise<Result<number, AppError>> {
        try {
            const result = await this.tdbcTemplate.execute(SmartSortRuleSql.insert, {
                id: rule.id === 0 ? null : rule.id,
                name: rule.name,
                pattern: rule.pattern,
                flags: rule.flags,
                captureKind: rule.captureKind,
                description: rule.description,
                enabled: rule.enabled ? 1 : 0,
                builtin: rule.builtin ? 1 : 0,
                createdAtMs: rule.createdAtMs,
                updatedAtMs: rule.updatedAtMs,
            });
            return Result.ok(Number(result.lastInsertRowid));
        } catch (error) {
            if (error instanceof Error && /UNIQUE constraint failed/i.test(error.message)) {
                return Result.err(new AppError("SMART_SORT_RULE_CONFLICT", { detail: `规则编号已存在：${rule.id}`, ruleId: rule.id }));
            }
            return Result.err(new AppError("INFRA_UNEXPECTED_ERROR", { detail: error instanceof Error ? error.message : String(error) }, { cause: error }));
        }
    }

    async insertBatch(rules: readonly SmartSortRule[]): Promise<Result<void, AppError>> {
        if (rules.length !== 0) {
            const rows = rules.map((rule) => [rule.id === 0 ? null : rule.id, rule.name, rule.pattern, rule.flags, rule.captureKind, rule.description, rule.enabled ? 1 : 0, rule.sortOrder, rule.builtin ? 1 : 0, rule.createdAtMs, rule.updatedAtMs]);
            try {
                await this.tdbcTemplate.insertMultiValues(SmartSortRuleSql.insertBatch, rows);
            } catch (error) {
                if (error instanceof Error && /UNIQUE constraint failed/i.test(error.message)) {
                    return Result.err(new AppError("SMART_SORT_RULE_CONFLICT", { detail: "规则编号冲突" }));
                }
                return Result.err(new AppError("INFRA_UNEXPECTED_ERROR", { detail: error instanceof Error ? error.message : String(error) }, { cause: error }));
            }
        }
        return Result.ok(undefined);
    }

    async updateByParams(params: SmartSortRuleUpdateParams): Promise<Result<number, AppError>> {
        const hasChanges = params.name !== undefined || params.pattern !== undefined || params.flags !== undefined || params.captureKind !== undefined || params.description !== undefined || params.enabled !== undefined || params.updatedAtMs !== undefined;
        if (params.ids.length !== 0 && hasChanges) {
            const result = await this.tdbcTemplate.execute(SmartSortRuleSql.updateByParams, {
                ids: params.ids,
                name: params.name,
                pattern: params.pattern,
                flags: params.flags,
                captureKind: params.captureKind,
                description: params.description,
                enabled: params.enabled === undefined ? undefined : Number(params.enabled),
                updatedAtMs: params.updatedAtMs,
            });
            return Result.ok(result.changes);
        }
        return Result.ok(0);
    }

    async updateSortOrders(pairs: readonly { readonly id: number; readonly sortOrder: number }[]): Promise<Result<void, AppError>> {
        try {
            for (let start = 0; start < pairs.length; start += SORT_ORDER_CHUNK) {
                await this.tdbcTemplate.execute(SmartSortRuleSql.updateSortOrders, { pairs: pairs.slice(start, start + SORT_ORDER_CHUNK) });
            }
            return Result.ok(undefined);
        } catch (error) {
            if (error instanceof Error && /UNIQUE constraint failed/i.test(error.message)) {
                return Result.err(new AppError("SMART_SORT_RULE_CONFLICT", { detail: "规则编号冲突" }));
            }
            return Result.err(new AppError("INFRA_UNEXPECTED_ERROR", { detail: error instanceof Error ? error.message : String(error) }, { cause: error }));
        }
    }

    async deleteByParams(params: SmartSortRuleDeleteParams): Promise<Result<number, AppError>> {
        if (params.ids.length !== 0) {
            const result = await this.tdbcTemplate.execute(SmartSortRuleSql.deleteByParams, { ids: params.ids });
            return Result.ok(result.changes);
        }
        return Result.ok(0);
    }

    async deleteAll(): Promise<Result<number, AppError>> {
        try {
            const result = await this.tdbcTemplate.execute(SmartSortRuleSql.deleteAll, {});
            return Result.ok(result.changes);
        } catch (error) {
            return Result.err(new AppError("INFRA_UNEXPECTED_ERROR", { detail: error instanceof Error ? error.message : String(error) }, { cause: error }));
        }
    }

}
