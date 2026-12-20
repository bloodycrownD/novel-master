/**
 * 智能排序规则域服务实现：规则 CRUD 八件经 core 窄句柄 `rule` 逐字转调；
 * 编辑器草稿校验与匹配测试经核心零件一行转调（§3.3 界面直引改道、§一表 23）。
 * 方法面与随迁类型见 `../port/smart-sort-rule.port.ts`。
 */
import {CoreServices} from '@novel-master/core/registry';
import {Result} from '@novel-master/core/common';
import type {AppError} from '@novel-master/core/common';
import {Container} from '@/lib/container';
import type {MatchSmartSortPatternResult, SmartSortDraftFields, SmartSortPatternMatchParams, SmartSortRuleDomainService as SmartSortRulePort, SmartSortRuleHandle} from '../port/smart-sort-rule.port';

// nm-style: keep-public — 域服务是页面的唯一出口，registry 行是唯一调用方，内联会把域装配搬进行体
export class SmartSortRuleService implements SmartSortRulePort {
    private get coreSmartSortRule() { return Container.get('coreSmartSortRule'); }
    private get smartSortPartsCoreService() { return CoreServices.get('smartSortPartsService'); }

    /** 窄句柄闭包只捕获本类取值属性，core 实例调用时现取，不绑定某一代。 */
    readonly rule: SmartSortRuleHandle = {
        queryByParams: params => this.coreSmartSortRule.queryByParams(params),
        insert: input => this.coreSmartSortRule.insert(input),
        updateByParams: params => this.coreSmartSortRule.updateByParams(params),
        deleteByParams: params => this.coreSmartSortRule.deleteByParams(params),
        setEnabledByParams: params => this.coreSmartSortRule.setEnabledByParams(params),
        reorderByIds: orderedIds => this.coreSmartSortRule.reorderByIds(orderedIds),
        resetDefaults: () => this.coreSmartSortRule.resetDefaults(),
    };

    /** 草稿校验（成员名逐字保留，§3.3）：核心零件行现取转调，错误码与文案不变。 */
    validateDraft(fields: SmartSortDraftFields, options?: {id?: number}): Result<void, AppError> {
        return this.smartSortPartsCoreService.validateDraft(fields, options);
    }

    /** 测试预览匹配（§一表 23：零件收核心后经本行转调）。 */
    matchPattern(params: SmartSortPatternMatchParams): MatchSmartSortPatternResult {
        return this.coreSmartSortRule.matchPattern(params);
    }
}
