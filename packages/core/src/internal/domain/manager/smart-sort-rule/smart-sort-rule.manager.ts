/**
 * Smart sort rule manager（业务编排住管理器，service-rules ①/§二 R5）：规则表
 * CRUD / 调序 / 内置重灌 / 预编译与 YAML 导入导出、匹配测试预览全部住本类，
 * 服务逐方法转调；组合仓储干活，可调零件（compiler / matcher）。
 *
 * @module domain/manager/smart-sort-rule/smart-sort-rule.manager
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Errors } from "@/api/common/errors.js";
import { Result } from "@/api/common/errors/either.js";
import { SerializationParseText } from "@/api/common/serialization/parse-text.js";
import { SerializationStringifyText } from "@/api/common/serialization/stringify-text.js";
import { BUILTIN_SMART_SORT_RULE_ROWS } from "@/internal/domain/model/smart-sort-rule/builtin-smart-sort-rules.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import { SqliteSmartSortRuleRepository } from "@/internal/domain/repository/smart-sort-rule/impl/sqlite-smart-sort-rule.repository.js";
import { SmartSortRuleCompiler } from "@/internal/domain/component/smart-sort-rule/compile-smart-sort-rule.js";
import { SmartSortPattern, type MatchSmartSortPatternResult, type SmartSortPatternMatchParams } from "@/internal/domain/component/smart-sort-rule/match-smart-sort-pattern.js";
import { SmartSortRuleIo, type SmartSortRuleBundleDocument } from "@/internal/domain/model/smart-sort-rule/smart-sort-rule-io.js";
import { SmartSortRule } from "@/api/model/smart-sort-rule/smart-sort-rule.js";
import { SmartSortRuleSchema } from "@/internal/domain/model/smart-sort-rule/smart-sort-rule.schema.js";

import { type CreateSmartSortRuleInput, type UpdateSmartSortRuleInput } from "@/api/model/smart-sort-rule/smart-sort-rule.schema.js";
import type { SmartSortRulePort } from "@/internal/domain/repository/smart-sort-rule/port/smart-sort-rule.port.js";
import type { CompiledSmartSortRule } from "@/internal/domain/component/workplace/smart-sort.js";
import type { SmartSortRuleMoveTarget } from "@/internal/domain/model/smart-sort-rule/smart-sort-rule-service-types.js";

/** {@link SmartSortRuleManager.importYaml} 的成功载荷：本次替换式导入的规则条数。 */
export interface SmartSortImportOutcome {
    readonly count: number;
}

/** Smart sort rule manager backed by the smart_sort_rule table. */
export class SmartSortRuleManager extends BaseManager {
    protected readonly row = "smartSortRuleManager";

    /**
   * 取「当前连接上的」仓储。**全类唯一的仓储取得口**。
   *
     * 记忆化由 `RepositoryManager` 的事务外取件口按连接承担（记下造那套取件口用的
     * 模板，get 发现连接换了整批重造）：模板里的 SQL 解析结果缓存是**实例级**的，
     * 不记忆化的话 `this.rules()` 每次都 new 会把既有缓存抵消掉。
     *
   * 跨 ≥2 次 repo 写调用的逻辑动作包一条 `this.transactional`，事务回调内一律经
   * `self.container.get("repositoryManager")` 取事务连接的仓储；单语句入口不开事务。
   */
    private rules(): SmartSortRulePort {
        return this.container.get("repositoryManager").get(SqliteSmartSortRuleRepository);
    }

    async listRules(): Promise<Result<SmartSortRule[], AppError>> {
        return this.rules().listOrdered();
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
        // 用户规则 id 生成（时间戳 + 随机，避免与现存撞号）。
        let ruleId: string | null = null;
        for (let attempt = 0; attempt < 5; attempt++) {
            const candidate = `rule-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
            const found = await this.rules().find(candidate);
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
        const nextOrder = await this.rules().nextSortOrder();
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
        const inserted = await this.rules().insert(rule);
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
        const merged = {
            name: parsed.name ?? existing.name,
            pattern: parsed.pattern ?? existing.pattern,
            flags: parsed.flags ?? existing.flags,
            captureKind: parsed.captureKind ?? existing.captureKind,
        };
        const draft = SmartSortRuleCompiler.validateDraft(merged, { ruleId });
        if (!draft.ok) {
            return Result.err(draft.error);
        }
        const updated: SmartSortRule = {
            ...existing,
            name: merged.name,
            pattern: merged.pattern,
            flags: merged.flags,
            captureKind: merged.captureKind,
            description: parsed.description !== undefined ? parsed.description : existing.description,
            enabled: parsed.enabled ?? existing.enabled,
            updatedAtMs: Date.now(),
        };
        const updatedResult = await this.rules().update(updated);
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
        if (SmartSortRule.isBuiltinId(found.value.ruleId)) {
            return Result.err(new AppError("SMART_SORT_RULE_BUILTIN_PROTECTED", { detail: `Built-in rule cannot be deleted (disable it instead): ${ruleId}`, ruleId }));
        }
        const deleted = await this.rules().delete(found.value.ruleId);
        if (!deleted.ok) {
            return Result.err(deleted.error);
        }
        return Result.ok(undefined);
    }

    /** nm-style: keep-public — SmartSortRuleService 端口方法；desktop IPC 批量删除单点消费。 */
    async deleteBatch(ruleIds: readonly string[]): Promise<Result<void, AppError>> {
        // 全量校验（存在 + 非 builtin）**留在事务外**：读多写零，进事务只是多持锁。
        for (const ruleId of ruleIds) {
            const found = await this.getRule(ruleId);
            if (!found.ok) {
                return Result.err(found.error);
            }
            if (SmartSortRule.isBuiltinId(found.value.ruleId)) {
                return Result.err(new AppError("SMART_SORT_RULE_BUILTIN_PROTECTED", { detail: `Built-in rule cannot be deleted (disable it instead): ${ruleId}`, ruleId }));
            }
        }
        // 逐条 delete 包一条事务：中途失败不留半删状态。
        // ⚠️ 事务内一律经回调的 `self.container.get("repositoryManager")` 取仓储（事务内实例绑定事务连接）。
        if (ruleIds.length === 0) {
            return Result.ok(undefined);
        }
        return this.transactional(async (self) => {
            const rules = self.container.get("repositoryManager").get(SqliteSmartSortRuleRepository);
            for (const ruleId of ruleIds) {
                const deleted = await rules.delete(ruleId);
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
        const updated: SmartSortRule = {
            ...existing,
            enabled,
            updatedAtMs: Date.now(),
        };
        const updatedResult = await this.rules().update(updated);
        if (!updatedResult.ok) {
            return Result.err(updatedResult.error);
        }
        return Result.ok(updated);
    }

    async setEnabledBatch(ruleIds: readonly string[], enabled: boolean): Promise<Result<void, AppError>> {
        if (ruleIds.length === 0) {
            return Result.ok(undefined);
        }
        // 整体包一条事务：中途失败不留「前几条已改、后几条没改」的半状态。
        //
        // ⚠️ 这里**内联** find+update 而不调 `this.setEnabled`：后者内部走
        // `this.rules()` 拿的是**根连接**，在事务回调里经根连接写会撞 AsyncMutex
        // 不可重入 ⇒ 永久挂起（死锁），不是「事务外写、等于没包」。
        return this.transactional(async (self) => {
            const rules = self.container.get("repositoryManager").get(SqliteSmartSortRuleRepository);
            for (const ruleId of ruleIds) {
                const found = await rules.find(ruleId);
                if (!found.ok) {
                    return Result.err(found.error);
                }
                const existing = found.value;
                if (existing == null) {
                    return Result.err(new AppError("SMART_SORT_RULE_NOT_FOUND", { detail: `Rule not found: ${ruleId}`, ruleId }));
                }
                if (existing.enabled === enabled) {
                    continue;
                }
                const updated = await rules.update({
                    ...existing,
                    enabled,
                    updatedAtMs: Date.now(),
                });
                if (!updated.ok) {
                    return Result.err(updated.error);
                }
            }
            return Result.ok(undefined);
        });
    }

    async moveRule(ruleId: string, to: SmartSortRuleMoveTarget): Promise<Result<SmartSortRule[], AppError>> {
        // 快照在**事务外**读：它同时是 id 序的来源与 renumber 的第②参数
        // （renumber 内部不再 listOrdered，否则事务内会多一次读）。
        const snapshotResult = await this.rules().listOrdered();
        if (!snapshotResult.ok) {
            return Result.err(snapshotResult.error);
        }
        const snapshot = snapshotResult.value;
        const ids = snapshot.map((r) => r.ruleId);
        const from = ids.indexOf(ruleId);
        if (from < 0) {
            return Result.err(new AppError("SMART_SORT_RULE_NOT_FOUND", { detail: `Rule not found: ${ruleId}`, ruleId }));
        }
        let target: number;
        if (to === "top") {
            target = 0;
        } else if (to === "bottom") {
            target = ids.length - 1;
        } else if (to === "up") {
            target = Math.max(0, from - 1);
        } else if (to === "down") {
            target = Math.min(ids.length - 1, from + 1);
        } else {
            target = Math.min(Math.max(0, to.index), ids.length - 1);
        }
        if (target !== from) {
            ids.splice(from, 1);
            ids.splice(target, 0, ruleId);
            // 幂等 move 的守卫（target === from 时不发任何写）不变；事务内只做 renumber
            // + 返回值所需的 listOrdered（返回「调完 renumber 后的有序列表」语义不变式）。
            return this.transactional(async (self) => {
                const rules = self.container.get("repositoryManager").get(SqliteSmartSortRuleRepository);
                const renumbered = await self.renumber(snapshot, ids);
                if (!renumbered.ok) {
                    return Result.err(renumbered.error);
                }
                return rules.listOrdered();
            });
        }
        const listed = await this.rules().listOrdered();
        if (!listed.ok) {
            return Result.err(listed.error);
        }
        return Result.ok(listed.value);
    }

    /** nm-style: keep-public — SmartSortRuleService 端口方法；desktop IPC 整表重排单点消费。 */
    async reorderRules(orderedIds: readonly string[]): Promise<Result<SmartSortRule[], AppError>> {
        // 全部校验留在事务外（重复/全覆盖检查是纯读），顺带取 renumber 的快照。
        const snapshotResult = await this.rules().listOrdered();
        if (!snapshotResult.ok) {
            return Result.err(snapshotResult.error);
        }
        const snapshot = snapshotResult.value;
        const existingIds = new Set(snapshot.map((r) => r.ruleId));
        const orderedSet = new Set(orderedIds);
        if (orderedSet.size !== orderedIds.length) {
            return Result.err(new AppError("SMART_SORT_RULE_INVALID_ARGUMENT", { detail: "orderedIds contains duplicates" }));
        }
        if (orderedIds.length !== existingIds.size || [...orderedIds].some((id) => !existingIds.has(id))) {
            return Result.err(new AppError("SMART_SORT_RULE_INVALID_ARGUMENT", { detail: "orderedIds must cover exactly the full rule set" }));
        }
        return this.transactional(async (self) => {
            const rules = self.container.get("repositoryManager").get(SqliteSmartSortRuleRepository);
            const renumbered = await self.renumber(snapshot, orderedIds);
            if (!renumbered.ok) {
                return Result.err(renumbered.error);
            }
            return rules.listOrdered();
        });
    }

    async exportRules(): Promise<Result<SmartSortRuleBundleDocument, AppError>> {
        const listed = await this.rules().listOrdered();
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
        // 校验段**保持在事务外**（读多写零；放进事务只会多持锁，且撞号防御的位置不变）。
        // ⚠️ 替换式语义要求原子：deleteAll + N 条 insert 必须同生共死——
        // 旧形态中途失败 ⇒ 用户**全部**规则已被抹掉且不回滚，排序静默退化为自然序。
        return this.transactional(async (self) => {
            const rules = self.container.get("repositoryManager").get(SqliteSmartSortRuleRepository);
            const deletedAll = await rules.deleteAll();
            if (!deletedAll.ok) {
                return Result.err(deletedAll.error);
            }
            for (const entity of entities) {
                const inserted = await rules.insert(entity);
                if (!inserted.ok) {
                    return Result.err(inserted.error);
                }
            }
            return rules.listOrdered();
        });
    }

    async resetDefaults(): Promise<Result<void, AppError>> {
        // 快照读**留在事务外**：它同时提供 builtin 删除名单、用户规则相对序，
        // 以及 renumber 的第②参数。放进事务只会让长事务多持一段纯读。
        const snapshotResult = await this.rules().listOrdered();
        if (!snapshotResult.ok) {
            return Result.err(snapshotResult.error);
        }
        const snapshot = snapshotResult.value;
        // 删除 builtin 前先按当前列表序快照用户规则的相对顺序（B-2）：重灌的种子
        // sortOrder 1..4 会与用户规则的存量 sort_order 撞号，若事后用 listOrdered()
        // 兜底重排，撞号会按 rule_id 隐式决胜，把用户规则交错到 builtin 中间。
        const userIds = snapshot.filter((rule) => !SmartSortRule.isBuiltinId(rule.ruleId)).map((rule) => rule.ruleId);
        // 三段（删 builtin → 重灌 seed → renumber）整体包一条事务：中途失败不留
        // 「builtin 已删但没重灌」的残局。
        // 注：service 层用的是**普通 INSERT**（不是 bootstrap 的 INSERT OR IGNORE），
        // 所以失败即回滚后不会出现「内置规则永久缺失」。
        return this.transactional(async (self) => {
            const rules = self.container.get("repositoryManager").get(SqliteSmartSortRuleRepository);
            for (const rule of snapshot) {
                if (SmartSortRule.isBuiltinId(rule.ruleId)) {
                    const deleted = await rules.delete(rule.ruleId);
                    if (!deleted.ok) {
                        return Result.err(deleted.error);
                    }
                }
            }
            const now = Date.now();
            for (const row of BUILTIN_SMART_SORT_RULE_ROWS) {
                const inserted = await rules.insert({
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
                });
                if (!inserted.ok) {
                    return Result.err(inserted.error);
                }
            }
            // 显式重编号（D2）：builtin 按种子序恒在前、用户规则按删除前相对序紧随
            // 其后，恢复 sort_order 连续 1..N；不走 listOrdered() 兜底（见上方撞号说明）。
            const finalOrder = [...BUILTIN_SMART_SORT_RULE_ROWS.map((row) => row.ruleId), ...userIds];
            const renumbered = await self.renumber(snapshot, finalOrder);
            if (!renumbered.ok) {
                return Result.err(renumbered.error);
            }
            return Result.ok(undefined);
        });
    }

    /** nm-style: keep-public — SmartSortRuleService 端口方法；WorkplaceServiceFactory 懒加载 smart 规则的单点消费。 */
    /** 启用规则逐条预编译；任一编译失败（存量数据违约）经 `Result.err` 原样接力。 */
    async listCompiledRules(): Promise<Result<CompiledSmartSortRule[], AppError>> {
        const listed = await this.rules().listOrdered();
        if (!listed.ok) {
            return Result.err(listed.error);
        }
        const out: CompiledSmartSortRule[] = [];
        for (const rule of listed.value) {
            if (!rule.enabled) {
                continue;
            }
            const compiled = SmartSortRuleCompiler.compile(rule);
            if (!compiled.ok) {
                return Result.err(compiled.error);
            }
            out.push(compiled.value);
        }
        return Result.ok(out);
    }

    /**
     * 全量导出为 YAML 字符串（bundle → yaml；对话框与文件名是两端平台壳，R5）。
     */
    async exportYaml(): Promise<Result<string, AppError>> {
        const exported = await this.exportRules();
        if (!exported.ok) {
            return Result.err(exported.error);
        }
        return Result.ok(SerializationStringifyText.stringify(exported.value, "yaml"));
    }

    /**
     * 解析 YAML 文本并替换式导入（parse→importRules→错误归一串进核心，R5）。
     * parse 先判型解包再喂 importRules（`AgentYamlCodec.decode` 同款管线）：
     * 两端原编排把 parse 的 `Result` 包装直喂 importRules，decodeBundle 对包装
     * 必失败（mobile 恒报「YAML 无效」、desktop 因返回值未检查而假成功），下沉
     * 按核心单源口径统一——parse 失败直接归一；importRules 的已知失败与未知
     * 异常同样归一，存储/事务类故障（`TdbcError` 派生）原样透传、其余套「YAML
     * 无效」前缀，判据与前缀都在 `Errors.normalizeSmartSortImport`（红线 R8
     * 文案不变）。
     */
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

    /** 正则匹配测试预览（编辑器；非法正则是合法测试结局，内联 ok:false，签名以零件成员为准）。 */
    matchPattern(params: SmartSortPatternMatchParams): MatchSmartSortPatternResult {
        return SmartSortPattern.match(params.pattern, params.flags, params.text, params.captureKind);
    }

    private async getRule(ruleId: string): Promise<Result<SmartSortRule, AppError>> {
        const found = await this.rules().find(ruleId);
        if (!found.ok) {
            return Result.err(found.error);
        }
        if (found.value == null) {
            return Result.err(new AppError("SMART_SORT_RULE_NOT_FOUND", { detail: `Rule not found: ${ruleId}`, ruleId }));
        }
        return Result.ok(found.value);
    }

    /**
   * 整表重编号（D2）：把 `orderedIds` 映射成 sortOrder 1..N，**一次批量 UPDATE** 落库
   * （时间戳不刷，沿用既有语义）。只在事务里被调用（三个调用点全在 `this.transactional`
   * 回调内，经回调给的 self 调用）；仓储经当前实例容器的取件口取，事务内实例拿到的是
   * 绑事务连接的取件口。
   *
   * 两个参数缺一不可：
   * ① `current` —— 调用方在**事务外**读好的列表快照，本方法内部不再 `listOrdered()`
   *    （否则事务内会多一次读）；
   * ② `orderedIds` —— 目标 id 序。
   *
   * 只把「顺序确实会变」的行放进 pairs（未变动的行不进），由仓储按 200 对分片。
   */
    private async renumber(current: readonly SmartSortRule[], orderedIds: readonly string[]): Promise<Result<void, AppError>> {
        const byId = new Map(current.map((r) => [r.ruleId, r]));
        const pairs = orderedIds
            .map((id, i) => {
                const rule = byId.get(id);
                return rule == null ? null : { ruleId: rule.ruleId, sortOrder: i + 1, previous: rule.sortOrder };
            })
            .filter((p): p is { ruleId: string; sortOrder: number; previous: number } => p != null && p.previous !== p.sortOrder)
            .map((p) => ({ ruleId: p.ruleId, sortOrder: p.sortOrder }));
        if (pairs.length > 0) {
            const updated = await this.container.get("repositoryManager").get(SqliteSmartSortRuleRepository).updateSortOrders(pairs);
            if (!updated.ok) {
                return Result.err(updated.error);
            }
        }
        return Result.ok(undefined);
    }
}
