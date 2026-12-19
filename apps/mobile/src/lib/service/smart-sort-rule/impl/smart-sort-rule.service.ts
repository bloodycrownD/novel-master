/**
 * 智能排序规则域服务实现：规则 CRUD 八件经 core 窄句柄 `rule` 逐字转调；YAML 导入
 * 导出只剩手机侧文档选择器编排——parse→importRules→错误归一已串进核心 importYaml、
 * YAML 文本拼装已串进核心 exportYaml（R5），编辑器草稿校验与匹配测试经核心零件
 * 一行转调（§3.3 界面直引改道、§一表 23）。方法面与随迁类型见
 * `../port/smart-sort-rule.port.ts`。
 */
import {CoreServices} from '@novel-master/core/registry';
import {Result} from '@novel-master/core/common';
import type {AppError} from '@novel-master/core/common';
import {Container} from '@/lib/container';
import type {MatchSmartSortPatternResult, SmartSortDraftFields, SmartSortPatternMatchParams, SmartSortRuleDomainService as SmartSortRulePort, SmartSortRuleHandle} from '../port/smart-sort-rule.port';

const EXPORT_FILE_NAME = 'smart-sort-rules.yaml';

// nm-style: keep-public — 域服务是页面的唯一出口，registry 行是唯一调用方，内联会把域装配搬进行体
export class SmartSortRuleService implements SmartSortRulePort {
    private get coreSmartSortRule() { return Container.get('coreSmartSortRule'); }
    private get smartSortPartsCoreService() { return CoreServices.get('smartSortPartsService'); }
    private get yamlDocumentManager() { return Container.get('yamlDocumentManager'); }

    /** 窄句柄闭包只捕获本类取值属性，core 实例调用时现取，不绑定某一代。 */
    readonly rule: SmartSortRuleHandle = {
        listRules: () => this.coreSmartSortRule.listRules(),
        createRule: input => this.coreSmartSortRule.createRule(input),
        updateRule: (ruleId, patch) => this.coreSmartSortRule.updateRule(ruleId, patch),
        deleteRule: ruleId => this.coreSmartSortRule.deleteRule(ruleId),
        setEnabled: (ruleId, enabled) => this.coreSmartSortRule.setEnabled(ruleId, enabled),
        setEnabledBatch: (ruleIds, enabled) => this.coreSmartSortRule.setEnabledBatch(ruleIds, enabled),
        moveRule: (ruleId, to) => this.coreSmartSortRule.moveRule(ruleId, to),
        resetDefaults: () => this.coreSmartSortRule.resetDefaults(),
    };

    /** 草稿校验（成员名逐字保留，§3.3）：核心零件行现取转调，错误码与文案不变。 */
    validateDraft(fields: SmartSortDraftFields, options?: {ruleId?: string}): Result<void, AppError> {
        return this.smartSortPartsCoreService.validateDraft(fields, options);
    }

    /** 测试预览匹配（§一表 23：零件收核心后经本行转调）。 */
    matchPattern(params: SmartSortPatternMatchParams): MatchSmartSortPatternResult {
        return this.coreSmartSortRule.matchPattern(params);
    }

    /** 用户在文档选择器取消时成功位的值为 null，否则是导入条数。 */
    async importRules(): Promise<Result<number | null, Error>> {
        let importedCount: number | null = null;
        const imported = await this.yamlDocumentManager.importWithDialog(async yaml => {
            const parsed = await this.coreSmartSortRule.importYaml(yaml);
            if (!parsed.ok) return Result.err(parsed.error);
            importedCount = parsed.value.count;
            return Result.ok(undefined);
        });
        if (!imported.ok) return Result.err(imported.error);
        return Result.ok(importedCount);
    }

    /** YAML 文本由核心 exportYaml 串好（R5），本行只剩系统保存对话框编排；err 分支保持旧的拒绝行为。 */
    async exportRules(): Promise<'saved' | 'cancelled'> {
        const doc = await this.coreSmartSortRule.exportYaml();
        // nm-throw: keep — 旧拒绝行为逐字保留（红线 R8：错误文案两端映射不变）：err 沿异常上抛给调用屏的错误边界，由 toast 文案映射收口，改 Result 会波及界面调用面契约。
        if (!doc.ok) throw doc.error;
        return this.yamlDocumentManager.exportWithDialog(doc.value, EXPORT_FILE_NAME);
    }
}
