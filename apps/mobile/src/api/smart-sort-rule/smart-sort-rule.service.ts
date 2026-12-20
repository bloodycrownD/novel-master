/**
 * 智能排序规则在手机端的服务：直接实现核心包的端口并逐个方法薄转发。
 *
 * @module api/smart-sort-rule/smart-sort-rule.service
 */
import {CoreServices} from '@novel-master/core/registry';
import type {AppError, Result} from '@novel-master/core/common';
import type {CreateSmartSortRuleInput, SmartSortRule, SmartSortRuleDeleteParams, SmartSortRuleQueryParams, SmartSortRuleUpdateParams} from '@novel-master/core/model/smart-sort-rule';
import type {MatchSmartSortPatternResult, SmartSortDraftFields, SmartSortPatternMatchParams} from '@novel-master/core/service/smart-sort-rule';
import type {SmartSortRuleService as CoreSmartSortRulePort} from '@novel-master/core/service/smart-sort-rule';

export class SmartSortRuleService implements CoreSmartSortRulePort {
    private get smartSortRuleCoreService(): CoreSmartSortRulePort {
        return CoreServices.get('smartSortRuleService');
    }

    queryByParams(params: SmartSortRuleQueryParams): Promise<Result<SmartSortRule[], AppError>> {
        return this.smartSortRuleCoreService.queryByParams(params);
    }

    insert(input: CreateSmartSortRuleInput): Promise<Result<SmartSortRule, AppError>> {
        return this.smartSortRuleCoreService.insert(input);
    }

    updateByParams(params: SmartSortRuleUpdateParams): Promise<Result<void, AppError>> {
        return this.smartSortRuleCoreService.updateByParams(params);
    }

    deleteByParams(params: SmartSortRuleDeleteParams): Promise<Result<void, AppError>> {
        return this.smartSortRuleCoreService.deleteByParams(params);
    }

    setEnabledByParams(params: {readonly ids: readonly number[]; readonly enabled: boolean}): Promise<Result<void, AppError>> {
        return this.smartSortRuleCoreService.setEnabledByParams(params);
    }

    reorderByIds(orderedIds: readonly number[]): Promise<Result<void, AppError>> {
        return this.smartSortRuleCoreService.reorderByIds(orderedIds);
    }

    resetDefaults(): Promise<Result<void, AppError>> {
        return this.smartSortRuleCoreService.resetDefaults();
    }

    validateDraft(fields: SmartSortDraftFields, options?: {id?: number}): Result<void, AppError> {
        return this.smartSortRuleCoreService.validateDraft(fields, options);
    }

    matchPattern(params: SmartSortPatternMatchParams): MatchSmartSortPatternResult {
        return this.smartSortRuleCoreService.matchPattern(params);
    }
}
