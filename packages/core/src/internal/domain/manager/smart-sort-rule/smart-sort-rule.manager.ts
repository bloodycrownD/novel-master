/**
 * 智能排序规则管理器：规则表的校验、增删改、启停、调序与恢复默认。
 * 多语句写入包事务（恢复默认）；单语句写口直接让仓储返回 Result。
 *
 * @module domain/manager/smart-sort-rule/smart-sort-rule.manager
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { SmartSortRule } from "@/api/model/smart-sort-rule/smart-sort-rule.js";
import type { CreateSmartSortRuleInput, SmartSortRuleDeleteParams, SmartSortRuleQueryParams, SmartSortRuleUpdateParams } from "@/api/model/smart-sort-rule/smart-sort-rule.js";
import { SmartSortRuleCompiler } from "@/internal/domain/component/smart-sort-rule/smart-sort-rule-compiler.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import { BUILTIN_SMART_SORT_RULE_ROWS } from "@/internal/domain/model/smart-sort-rule/builtin-smart-sort-rules.js";

export class SmartSortRuleManager extends BaseManager {
    protected readonly row = "smartSortRuleManager";

    private get smartSortRuleRepository() { return this.container.get("smartSortRuleRepository"); }

    queryByParams(params: SmartSortRuleQueryParams): Promise<Result<SmartSortRule[], AppError>> {
        return this.smartSortRuleRepository.queryByParams(params);
    }

    /** 构造实例 → 草稿校验 → 落库（编号与末尾排序号都由数据库发）。 */
    async insert(input: CreateSmartSortRuleInput): Promise<Result<SmartSortRule, AppError>> {
        const rule = new SmartSortRule(input.name, input.pattern, input.flags, input.captureKind, input.description, input.enabled);
        const draft = SmartSortRuleCompiler.validateDraft(rule);
        if (!draft.ok) {
            return Result.err(draft.error);
        }
        const inserted = await this.smartSortRuleRepository.insert(rule);
        if (!inserted.ok) {
            return Result.err(inserted.error);
        }
        const stored = await this.smartSortRuleRepository.queryByParams({ id: inserted.value });
        return stored.ok ? Result.ok(stored.value[0]) : Result.err(stored.error);
    }

    /** 内容修改（pattern / flags / captureKind 任一）必须给全 name / pattern / flags / captureKind 并整体校验；其余只改传了的列，按改动行数判不存在。 */
    async updateByParams(params: SmartSortRuleUpdateParams): Promise<Result<void, AppError>> {
        const touchesRegex = params.pattern !== undefined || params.flags !== undefined || params.captureKind !== undefined;
        if (touchesRegex) {
            if (params.name === undefined || params.pattern === undefined || params.flags === undefined || params.captureKind === undefined) {
                return Result.err(new AppError("SMART_SORT_RULE_INVALID_ARGUMENT", { detail: "修改规则内容必须给完整的名字、正则、flags、捕获方式" }));
            }
            const draft = SmartSortRuleCompiler.validateDraft({ name: params.name, pattern: params.pattern, flags: params.flags, captureKind: params.captureKind });
            if (!draft.ok) {
                return Result.err(draft.error);
            }
        }
        const hasField = params.name !== undefined || params.pattern !== undefined || params.flags !== undefined || params.captureKind !== undefined || params.description !== undefined || params.enabled !== undefined;
        const updated = await this.smartSortRuleRepository.updateByParams({ ids: params.ids, name: params.name, pattern: params.pattern, flags: params.flags, captureKind: params.captureKind, description: params.description, enabled: params.enabled, updatedAtMs: params.updatedAtMs ?? (hasField ? Date.now() : undefined) });
        if (!updated.ok) {
            return Result.err(updated.error);
        }
        if (updated.value === params.ids.length) {
            return Result.ok(undefined);
        }
        return Result.err(new AppError("SMART_SORT_RULE_NOT_FOUND", { detail: `规则不存在：${params.ids.join(", ")}`, ruleId: params.ids.length === 1 ? params.ids[0] : undefined }));
    }

    /** ids 里有内置规则就拒绝（SMART_SORT_RULE_BUILTIN_PROTECTED）；删除行数对不上就报 SMART_SORT_RULE_NOT_FOUND。 */
    async deleteByParams(params: SmartSortRuleDeleteParams): Promise<Result<void, AppError>> {
        const found = params.ids.length === 0 ? Result.ok<SmartSortRule[]>([]) : await this.smartSortRuleRepository.queryByParams({ ids: params.ids });
        if (!found.ok) {
            return Result.err(found.error);
        }
        const protectedRule = found.value.find((rule) => rule.builtin);
        if (protectedRule !== undefined) {
            const failure = new AppError("SMART_SORT_RULE_BUILTIN_PROTECTED", { detail: `内置规则不可删除（请改为禁用）：${protectedRule.id}`, ruleId: protectedRule.id });
            return Result.err(failure);
        }
        const deleted = await this.smartSortRuleRepository.deleteByParams({ ids: params.ids });
        if (!deleted.ok) {
            return Result.err(deleted.error);
        }
        if (deleted.value === params.ids.length) {
            return Result.ok(undefined);
        }
        return Result.err(new AppError("SMART_SORT_RULE_NOT_FOUND", { detail: `规则不存在：${params.ids.join(", ")}`, ruleId: params.ids.length === 1 ? params.ids[0] : undefined }));
    }

    /** 一条 UPDATE，不先读；按改动行数判不存在。 */
    async setEnabledByParams(params: { readonly ids: readonly number[]; readonly enabled: boolean }): Promise<Result<void, AppError>> {
        const updated = await this.smartSortRuleRepository.updateByParams({ ids: params.ids, enabled: params.enabled, updatedAtMs: Date.now() });
        if (!updated.ok) {
            return Result.err(updated.error);
        }
        if (updated.value === params.ids.length) {
            return Result.ok(undefined);
        }
        return Result.err(new AppError("SMART_SORT_RULE_NOT_FOUND", { detail: `规则不存在：${params.ids.join(", ")}`, ruleId: params.ids.length === 1 ? params.ids[0] : undefined }));
    }

    /** 按给定顺序重写这些规则的排序号（一条语句，不先读）。 */
    async reorderByIds(orderedIds: readonly number[]): Promise<Result<void, AppError>> {
        if (orderedIds.length !== 0) {
            return this.smartSortRuleRepository.updateSortOrders(orderedIds.map((id, index) => ({ id, sortOrder: index + 1 })));
        }
        return Result.ok(undefined);
    }

    /** 事务里清空整表（deleteAll）→ 整批插入出厂内置规则（固定整数编号、builtin = 1、启用、出厂排序号、时间戳取当前）。 */
    async resetDefaults(): Promise<Result<void, AppError>> {
        return this.transactional(async (self) => {
            const deleted = await self.smartSortRuleRepository.deleteAll();
            if (!deleted.ok) {
                return Result.err(deleted.error);
            }
            const now = Date.now();
            const seeded = BUILTIN_SMART_SORT_RULE_ROWS.map((row) => new SmartSortRule(row.id, row.name, row.pattern, row.flags, row.captureKind, row.description, true, row.sortOrder, true, now, now));
            const inserted = await self.smartSortRuleRepository.insertBatch(seeded);
            if (!inserted.ok) {
                return Result.err(inserted.error);
            }
            return Result.ok(undefined);
        });
    }
}
