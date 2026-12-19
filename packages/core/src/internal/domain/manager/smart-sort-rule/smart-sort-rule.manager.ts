/**
 * 智能排序规则管理器：规则表的增删改查、启停、调序与整表重排、恢复默认，
 * 以及整表规则的 YAML 导出导入、启用规则预编译与编辑器匹配测试预览。
 * 多语句写入各包一条事务：校验和快照先读好留在事务外，事务里经回调给的实例
 * 取绑定事务连接的仓储。
 *
 * @module domain/manager/smart-sort-rule/smart-sort-rule.manager
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Errors } from "@/api/common/errors/index.js";
import { Result } from "@/api/common/errors/result.js";
import { SerializationParseText } from "@/api/common/serialization/serialization-parse-text.js";
import { SerializationStringifyText } from "@/api/common/serialization/serialization-stringify-text.js";
import { WorkplaceEval } from "@/api/common/workplace/workplace-eval.js";
import { SmartSortRule } from "@/api/model/smart-sort-rule/smart-sort-rule.js";
import type { CreateSmartSortRuleInput, UpdateSmartSortRuleInput } from "@/api/model/smart-sort-rule/smart-sort-rule.schema.js";
import type { CompiledSmartSortRule } from "@/api/model/workplace/workplace.js";
import { SmartSortRuleCompiler } from "@/internal/domain/component/smart-sort-rule/smart-sort-rule-compiler.js";
import { SmartSortPatternScanner, type MatchSmartSortPatternResult, type SmartSortPatternMatchParams } from "@/internal/domain/component/smart-sort-rule/smart-sort-pattern.scanner.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import { BUILTIN_SMART_SORT_RULE_ROWS } from "@/internal/domain/model/smart-sort-rule/builtin-smart-sort-rules.js";
import { SmartSortRuleIo, type SmartSortRuleBundleDocument } from "@/internal/domain/model/smart-sort-rule/smart-sort-rule-io.js";
import { SmartSortRuleSchema } from "@/internal/domain/model/smart-sort-rule/smart-sort-rule.schema.js";
import type { SmartSortRuleMoveTarget } from "@/internal/domain/model/smart-sort-rule/smart-sort-rule-service-types.js";
import { SqliteSmartSortRuleRepository } from "@/internal/domain/repository/smart-sort-rule/impl/sqlite-smart-sort-rule.repository.js";

/** {@link SmartSortRuleManager.importYaml} 的成功载荷：本次替换式导入的规则条数。 */
export interface SmartSortImportOutcome {
    readonly count: number;
}

export class SmartSortRuleManager extends BaseManager {
    protected readonly row = "smartSortRuleManager";

    /**
     * 规则表仓储。经 `repositoryManager` 按类取：事务外拿到的是绑当代连接的仓储，
     * 事务内经回调给的 `self` 取到的是绑事务连接的仓储。
     */
    private get smartSortRuleRepository() {
        return this.container.get("repositoryManager").get(SqliteSmartSortRuleRepository);
    }

    async listRules(): Promise<Result<SmartSortRule[], AppError>> {
        return this.smartSortRuleRepository.listOrdered();
    }

    async createRule(input: CreateSmartSortRuleInput): Promise<Result<SmartSortRule, AppError>> {
        const parsedInput = SmartSortRuleSchema.parseCreateInput(input);
        if (!parsedInput.ok) {
            return Result.err(parsedInput.error);
        }
        const fields = parsedInput.value;
        const draft = SmartSortRuleCompiler.validateDraft(fields);
        if (!draft.ok) {
            return Result.err(draft.error);
        }
        // 规则 id 由时间戳和随机串拼出；撞到已有 id 就换一个，最多试五次。
        let ruleId: string | null = null;
        for (let attempt = 0; attempt < 5; attempt++) {
            const candidate = `rule-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
            const found = await this.smartSortRuleRepository.find(candidate);
            if (!found.ok) {
                return Result.err(found.error);
            }
            if (found.value == null) {
                ruleId = candidate;
                break;
            }
        }
        if (ruleId == null) {
            return Result.err(new AppError("SMART_SORT_RULE_CONFLICT", { detail: "Failed to generate a unique rule id" }));
        }
        const now = Date.now();
        const nextOrder = await this.smartSortRuleRepository.nextSortOrder();
        if (!nextOrder.ok) {
            return Result.err(nextOrder.error);
        }
        const rule: SmartSortRule = {
            ruleId,
            name: fields.name,
            pattern: fields.pattern,
            flags: fields.flags,
            captureKind: fields.captureKind,
            description: fields.description,
            enabled: fields.enabled,
            sortOrder: nextOrder.value,
            createdAtMs: now,
            updatedAtMs: now,
        };
        const inserted = await this.smartSortRuleRepository.insert(rule);
        if (!inserted.ok) {
            return Result.err(inserted.error);
        }
        return Result.ok(rule);
    }

    async updateRule(ruleId: string, patch: UpdateSmartSortRuleInput): Promise<Result<SmartSortRule, AppError>> {
        const parsedInput = SmartSortRuleSchema.parseUpdateInput(patch);
        if (!parsedInput.ok) {
            return Result.err(parsedInput.error);
        }
        const parsed = parsedInput.value;
        const found = await this.getRule(ruleId);
        if (!found.ok) {
            return Result.err(found.error);
        }
        const existing = found.value;
        const updated: SmartSortRule = {
            ...existing,
            name: parsed.name ?? existing.name,
            pattern: parsed.pattern ?? existing.pattern,
            flags: parsed.flags ?? existing.flags,
            captureKind: parsed.captureKind ?? existing.captureKind,
            description: parsed.description !== undefined ? parsed.description : existing.description,
            enabled: parsed.enabled ?? existing.enabled,
            updatedAtMs: Date.now(),
        };
        const draft = SmartSortRuleCompiler.validateDraft(updated, { ruleId });
        if (!draft.ok) {
            return Result.err(draft.error);
        }
        const updatedResult = await this.smartSortRuleRepository.update(updated);
        if (!updatedResult.ok) {
            return Result.err(updatedResult.error);
        }
        return Result.ok(updated);
    }

    async deleteRule(ruleId: string): Promise<Result<void, AppError>> {
        const found = await this.getRule(ruleId);
        if (!found.ok) {
            return Result.err(found.error);
        }
        const existing = found.value;
        if (SmartSortRule.isBuiltinId(existing.ruleId)) {
            return Result.err(new AppError("SMART_SORT_RULE_BUILTIN_PROTECTED", { detail: `Built-in rule cannot be deleted (disable it instead): ${ruleId}`, ruleId }));
        }
        return this.smartSortRuleRepository.delete(existing.ruleId);
    }

    async deleteBatch(ruleIds: readonly string[]): Promise<Result<void, AppError>> {
        // 存在性与内置保护全部先校验完，失败时一条也不删；通过后再进事务批量删。
        for (const ruleId of ruleIds) {
            const found = await this.getRule(ruleId);
            if (!found.ok) {
                return Result.err(found.error);
            }
            const existing = found.value;
            if (SmartSortRule.isBuiltinId(existing.ruleId)) {
                return Result.err(new AppError("SMART_SORT_RULE_BUILTIN_PROTECTED", { detail: `Built-in rule cannot be deleted (disable it instead): ${ruleId}`, ruleId }));
            }
        }
        if (ruleIds.length === 0) {
            return Result.ok(undefined);
        }
        return this.transactional(async (self) => {
            for (const ruleId of ruleIds) {
                const deleted = await self.smartSortRuleRepository.delete(ruleId);
                if (!deleted.ok) {
                    return Result.err(deleted.error);
                }
            }
            return Result.ok(undefined);
        });
    }

    async setEnabled(ruleId: string, enabled: boolean): Promise<Result<SmartSortRule, AppError>> {
        const found = await this.getRule(ruleId);
        if (!found.ok) {
            return Result.err(found.error);
        }
        const existing = found.value;
        if (existing.enabled === enabled) {
            return Result.ok(existing);
        }
        const updated: SmartSortRule = { ...existing, enabled, updatedAtMs: Date.now() };
        const updatedResult = await this.smartSortRuleRepository.update(updated);
        if (!updatedResult.ok) {
            return Result.err(updatedResult.error);
        }
        return Result.ok(updated);
    }

    async setEnabledBatch(ruleIds: readonly string[], enabled: boolean): Promise<Result<void, AppError>> {
        if (ruleIds.length === 0) {
            return Result.ok(undefined);
        }
        return this.transactional(async (self) => {
            for (const ruleId of ruleIds) {
                const found = await self.getRule(ruleId);
                if (!found.ok) {
                    return Result.err(found.error);
                }
                if (found.value.enabled === enabled) {
                    continue;
                }
                const updatedResult = await self.smartSortRuleRepository.update({ ...found.value, enabled, updatedAtMs: Date.now() });
                if (!updatedResult.ok) {
                    return Result.err(updatedResult.error);
                }
            }
            return Result.ok(undefined);
        });
    }

    async moveRule(ruleId: string, to: SmartSortRuleMoveTarget): Promise<Result<SmartSortRule[], AppError>> {
        // 先读整表快照：它既决定目标位置，也是重编号时判断原序号不变的依据。
        const snapshotResult = await this.smartSortRuleRepository.listOrdered();
        if (!snapshotResult.ok) {
            return Result.err(snapshotResult.error);
        }
        const snapshot = snapshotResult.value;
        const ids = snapshot.map((rule) => rule.ruleId);
        const from = ids.indexOf(ruleId);
        if (from < 0) {
            return Result.err(new AppError("SMART_SORT_RULE_NOT_FOUND", { detail: `Rule not found: ${ruleId}`, ruleId }));
        }
        let target: number;
        switch (to) {
            case "top":
                target = 0;
                break;
            case "bottom":
                target = ids.length - 1;
                break;
            case "up":
                target = Math.max(0, from - 1);
                break;
            case "down":
                target = Math.min(ids.length - 1, from + 1);
                break;
            default:
                target = Math.min(Math.max(0, to.index), ids.length - 1);
        }
        if (target !== from) {
            ids.splice(from, 1);
            ids.splice(target, 0, ruleId);
            return this.transactional(async (self) => {
                const renumbered = await self.renumber(snapshot, ids);
                if (!renumbered.ok) {
                    return Result.err(renumbered.error);
                }
                return self.smartSortRuleRepository.listOrdered();
            });
        }
        return Result.ok(snapshot);
    }

    /** nm-style: keep-public — SmartSortRuleService 端口方法：跨层唯一入口，调用方经服务转调。 */
    async reorderRules(orderedIds: readonly string[]): Promise<Result<SmartSortRule[], AppError>> {
        const snapshotResult = await this.smartSortRuleRepository.listOrdered();
        if (!snapshotResult.ok) {
            return Result.err(snapshotResult.error);
        }
        const snapshot = snapshotResult.value;
        const existingIds = new Set(snapshot.map((rule) => rule.ruleId));
        if (new Set(orderedIds).size !== orderedIds.length) {
            return Result.err(new AppError("SMART_SORT_RULE_INVALID_ARGUMENT", { detail: "orderedIds contains duplicates" }));
        }
        if (orderedIds.length !== existingIds.size || orderedIds.some((id) => !existingIds.has(id))) {
            return Result.err(new AppError("SMART_SORT_RULE_INVALID_ARGUMENT", { detail: "orderedIds must cover exactly the full rule set" }));
        }
        return this.transactional(async (self) => {
            const renumbered = await self.renumber(snapshot, orderedIds);
            if (!renumbered.ok) {
                return Result.err(renumbered.error);
            }
            return self.smartSortRuleRepository.listOrdered();
        });
    }

    async exportRules(): Promise<Result<SmartSortRuleBundleDocument, AppError>> {
        const listed = await this.smartSortRuleRepository.listOrdered();
        if (!listed.ok) {
            return Result.err(listed.error);
        }
        return Result.ok(SmartSortRuleIo.encodeBundle(listed.value));
    }

    async importRules(raw: unknown): Promise<Result<SmartSortRule[], AppError>> {
        const doc = SmartSortRuleIo.decodeBundle(raw);
        if (!doc.ok) {
            return Result.err(doc.error);
        }
        const entities = SmartSortRuleIo.bundleRulesToEntities(doc.value, Date.now());
        const seen = new Set<string>();
        for (const entity of entities) {
            if (seen.has(entity.ruleId)) {
                return Result.err(new AppError("SMART_SORT_RULE_CONFLICT", { detail: `Duplicate ruleId in bundle: ${entity.ruleId}`, ruleId: entity.ruleId }));
            }
            seen.add(entity.ruleId);
            const draft = SmartSortRuleCompiler.validateDraft(entity, { ruleId: entity.ruleId });
            if (!draft.ok) {
                return Result.err(draft.error);
            }
        }
        // 校验全在事务外：失败时存量规则不被清空；通过后整表替换同生共死。
        return this.transactional(async (self) => {
            const deletedAll = await self.smartSortRuleRepository.deleteAll();
            if (!deletedAll.ok) {
                return Result.err(deletedAll.error);
            }
            for (const entity of entities) {
                const inserted = await self.smartSortRuleRepository.insert(entity);
                if (!inserted.ok) {
                    return Result.err(inserted.error);
                }
            }
            return self.smartSortRuleRepository.listOrdered();
        });
    }

    async resetDefaults(): Promise<Result<void, AppError>> {
        // 删除前先记下用户规则的相对顺序；重灌内置后按「内置在前、用户原序在后」重编号。
        const snapshotResult = await this.smartSortRuleRepository.listOrdered();
        if (!snapshotResult.ok) {
            return Result.err(snapshotResult.error);
        }
        const snapshot = snapshotResult.value;
        const userIds = snapshot.filter((rule) => !SmartSortRule.isBuiltinId(rule.ruleId)).map((rule) => rule.ruleId);
        return this.transactional(async (self) => {
            for (const rule of snapshot) {
                if (SmartSortRule.isBuiltinId(rule.ruleId)) {
                    const deleted = await self.smartSortRuleRepository.delete(rule.ruleId);
                    if (!deleted.ok) {
                        return Result.err(deleted.error);
                    }
                }
            }
            const now = Date.now();
            for (const row of BUILTIN_SMART_SORT_RULE_ROWS) {
                const seeded: SmartSortRule = {
                    ruleId: row.ruleId,
                    name: row.name,
                    pattern: row.pattern,
                    flags: row.flags,
                    captureKind: row.captureKind,
                    description: row.description,
                    enabled: true,
                    sortOrder: row.sortOrder,
                    createdAtMs: now,
                    updatedAtMs: now,
                };
                const inserted = await self.smartSortRuleRepository.insert(seeded);
                if (!inserted.ok) {
                    return Result.err(inserted.error);
                }
            }
            const finalOrder = [...BUILTIN_SMART_SORT_RULE_ROWS.map((row) => row.ruleId), ...userIds];
            const renumbered = await self.renumber(snapshot, finalOrder);
            if (!renumbered.ok) {
                return Result.err(renumbered.error);
            }
            return Result.ok(undefined);
        });
    }

    /** nm-style: keep-public — 跨层唯一入口：WorkplaceManager 计算视图时按需调用。 */
    async listCompiledRules(): Promise<Result<CompiledSmartSortRule[], AppError>> {
        const listed = await this.smartSortRuleRepository.listOrdered();
        if (!listed.ok) {
            return Result.err(listed.error);
        }
        return WorkplaceEval.compileSmartSortRules(listed.value);
    }

    async exportYaml(): Promise<Result<string, AppError>> {
        const exported = await this.exportRules();
        if (!exported.ok) {
            return Result.err(exported.error);
        }
        return Result.ok(SerializationStringifyText.stringify(exported.value, "yaml"));
    }

    async importYaml(text: string): Promise<Result<SmartSortImportOutcome, Error>> {
        const parsed = SerializationParseText.parse(text, "yaml");
        if (!parsed.ok) {
            return Result.err(Errors.normalizeSmartSortImport(parsed.error));
        }
        try {
            const imported = await this.importRules(parsed.value);
            if (!imported.ok) {
                return Result.err(Errors.normalizeSmartSortImport(imported.error));
            }
            return Result.ok({ count: imported.value.length });
        } catch (error) {
            return Result.err(Errors.normalizeSmartSortImport(error));
        }
    }

    matchPattern(params: SmartSortPatternMatchParams): MatchSmartSortPatternResult {
        return SmartSortPatternScanner.match(params.pattern, params.flags, params.text, params.captureKind);
    }

    private async getRule(ruleId: string): Promise<Result<SmartSortRule, AppError>> {
        const found = await this.smartSortRuleRepository.find(ruleId);
        if (!found.ok) {
            return Result.err(found.error);
        }
        if (found.value == null) {
            return Result.err(new AppError("SMART_SORT_RULE_NOT_FOUND", { detail: `Rule not found: ${ruleId}`, ruleId }));
        }
        return Result.ok(found.value);
    }

    /**
     * 把 orderedIds 映射成 sortOrder 1..N，只更新序号确实变了的行（一次批量 UPDATE，
     * 不刷时间戳）。current 是事务外读好的旧列表，用来判断每行原序号。
     */
    private async renumber(current: readonly SmartSortRule[], orderedIds: readonly string[]): Promise<Result<void, AppError>> {
        const byId = new Map(current.map((rule) => [rule.ruleId, rule]));
        const pairs: { ruleId: string; sortOrder: number }[] = [];
        for (const [index, ruleId] of orderedIds.entries()) {
            const rule = byId.get(ruleId);
            if (rule != null && rule.sortOrder !== index + 1) {
                pairs.push({ ruleId, sortOrder: index + 1 });
            }
        }
        if (pairs.length !== 0) {
            const updated = await this.smartSortRuleRepository.updateSortOrders(pairs);
            if (!updated.ok) {
                return Result.err(updated.error);
            }
        }
        return Result.ok(undefined);
    }
}
