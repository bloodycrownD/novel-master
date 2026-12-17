/**
 * Default smart sort rule service（service-rules ①/§二 R5）：业务编排住
 * `SmartSortRuleManager`，本类逐方法转调——方法名与签名与端口逐字一致，
 * 已知失败沿 `Result.err` 原样接力，未知异常仍走 throw。
 *
 * 对象装配（拍板②③）：登记表 smartSortRule 行体 `() => new DefaultSmartSortRuleService()`；
 * 管理器住内部行 smartSortRuleManager（行非常驻、每代一份）——rootRules 的仓储记忆化
 * （SQL 模板 parser astCache 实例级）依赖「service 生命周期内同一管理器」，
 * 行缓存与原行体的每代装配一致。
 *
 * @module api/service/smart-sort-rule/impl/smart-sort-rule.service
 */

import { CoreContainer } from "@/api/registry/core-container.js";
import type { SmartSortRule } from "@/api/model/smart-sort-rule/smart-sort-rule.js";
import type { CompiledSmartSortRule } from "@/internal/domain/component/workplace/smart-sort.js";
import type { SmartSortRuleBundleDocument } from "@/internal/domain/model/smart-sort-rule/smart-sort-rule-io.js";
import type { CreateSmartSortRuleInput, UpdateSmartSortRuleInput } from "@/api/model/smart-sort-rule/smart-sort-rule.schema.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { SmartSortImportOutcome, SmartSortRuleMoveTarget, SmartSortRuleService } from "../port/smart-sort-rule.port.js";
import type { MatchSmartSortPatternResult, SmartSortPatternMatchParams } from "@/internal/domain/component/smart-sort-rule/match-smart-sort-pattern.js";

/** Smart sort rule service：编排全部在管理器，本类是逐方法转调面。 */
export class DefaultSmartSortRuleService implements SmartSortRuleService {
    /** 智能排序规则管理器（内部行 smartSortRuleManager）：conn / 内置种子 / 按连接造仓储已在管理器类内取值属性自取；行缓存保证 service 生命周期内同一管理器（rootRules 记忆化依赖），与原行体的每代装配一致。 */
    private get manager() { return CoreContainer.get("smartSortRuleManager"); }

    async listRules(): Promise<Result<SmartSortRule[], AppError>> {
        return this.manager.listRules();
    }

    async createRule(input: CreateSmartSortRuleInput) {
        return this.manager.createRule(input);
    }

    async updateRule(ruleId: string, patch: UpdateSmartSortRuleInput) {
        return this.manager.updateRule(ruleId, patch);
    }

    async deleteRule(ruleId: string) {
        return this.manager.deleteRule(ruleId);
    }

    async deleteBatch(ruleIds: readonly string[]) {
        return this.manager.deleteBatch(ruleIds);
    }

    async setEnabled(ruleId: string, enabled: boolean) {
        return this.manager.setEnabled(ruleId, enabled);
    }

    async setEnabledBatch(ruleIds: readonly string[], enabled: boolean): Promise<Result<void, AppError>> {
        return this.manager.setEnabledBatch(ruleIds, enabled);
    }

    async moveRule(ruleId: string, to: SmartSortRuleMoveTarget) {
        return this.manager.moveRule(ruleId, to);
    }

    async reorderRules(orderedIds: readonly string[]) {
        return this.manager.reorderRules(orderedIds);
    }

    async exportRules(): Promise<Result<SmartSortRuleBundleDocument, AppError>> {
        return this.manager.exportRules();
    }

    async importRules(raw: unknown) {
        return this.manager.importRules(raw);
    }

    async resetDefaults(): Promise<Result<void, AppError>> {
        return this.manager.resetDefaults();
    }

    async listCompiledRules(): Promise<Result<CompiledSmartSortRule[], AppError>> {
        return this.manager.listCompiledRules();
    }

    async exportYaml(): Promise<Result<string, AppError>> {
        return this.manager.exportYaml();
    }

    async importYaml(text: string): Promise<Result<SmartSortImportOutcome, Error>> {
        return this.manager.importYaml(text);
    }

    matchPattern(params: SmartSortPatternMatchParams): MatchSmartSortPatternResult {
        return this.manager.matchPattern(params);
    }
}
