/**
 * 智能排序规则服务实现：规则写口逐方法转调管理器，匹配测试在本层编排。
 *
 * @module api/service/smart-sort-rule/impl/smart-sort-rule.service
 */

import { CoreContainer } from "@/api/registry/core-container.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { CreateSmartSortRuleInput, SmartSortRule, SmartSortRuleDeleteParams, SmartSortRuleQueryParams, SmartSortRuleUpdateParams } from "@/api/model/smart-sort-rule/smart-sort-rule.js";
import { SmartSortRuleCompiler } from "@/internal/domain/component/smart-sort-rule/smart-sort-rule-compiler.js";
import { SmartSortPatternScanner, type MatchSmartSortPatternResult, type SmartSortPatternMatchParams } from "@/internal/domain/component/smart-sort-rule/smart-sort-pattern.scanner.js";
import type { SmartSortDraftFields, SmartSortRuleService } from "../port/smart-sort-rule.port.js";

export class DefaultSmartSortRuleService implements SmartSortRuleService {
    private get smartSortRuleManager() { return CoreContainer.get("smartSortRuleManager"); }

    queryByParams(params: SmartSortRuleQueryParams): Promise<Result<SmartSortRule[], AppError>> {
        return this.smartSortRuleManager.queryByParams(params);
    }

    insert(input: CreateSmartSortRuleInput): Promise<Result<SmartSortRule, AppError>> {
        return this.smartSortRuleManager.insert(input);
    }

    updateByParams(params: SmartSortRuleUpdateParams): Promise<Result<void, AppError>> {
        return this.smartSortRuleManager.updateByParams(params);
    }

    deleteByParams(params: SmartSortRuleDeleteParams): Promise<Result<void, AppError>> {
        return this.smartSortRuleManager.deleteByParams(params);
    }

    setEnabledByParams(params: { readonly ids: readonly number[]; readonly enabled: boolean }): Promise<Result<void, AppError>> {
        return this.smartSortRuleManager.setEnabledByParams(params);
    }

    reorderByIds(orderedIds: readonly number[]): Promise<Result<void, AppError>> {
        return this.smartSortRuleManager.reorderByIds(orderedIds);
    }

    resetDefaults(): Promise<Result<void, AppError>> {
        return this.smartSortRuleManager.resetDefaults();
    }

    validateDraft(fields: SmartSortDraftFields, options?: { id?: number }): Result<void, AppError> {
        return SmartSortRuleCompiler.validateDraft(fields, options);
    }

    matchPattern(params: SmartSortPatternMatchParams): MatchSmartSortPatternResult {
        return SmartSortPatternScanner.match(params.pattern, params.flags, params.text, params.captureKind);
    }
}
