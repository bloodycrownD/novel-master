/**
 * 智能排序规则域服务实现：YAML 导入导出（系统文档选择器）是手机侧编排，收成闭包。
 * 方法面与随迁类型见 `../port/smart-sort-rule.port.ts`。
 */
import {Errors} from '@novel-master/core/common';
import {Result} from '@novel-master/core/common';
import {SerializationParseText, SerializationStringifyText} from '@novel-master/core/common';
import type {SmartSortRuleDomainService, SmartSortRuleHandle, SmartSortRuleServiceDeps} from '../port/smart-sort-rule.port';

const EXPORT_FILE_NAME = 'smart-sort-rules.yaml';

// nm-style: keep-public — 域服务是页面的唯一出口，ServiceFactory 是唯一调用方，内联会把域装配搬进工厂
// nm-style: keep-bare: 工厂
export function createSmartSortRuleService(deps: SmartSortRuleServiceDeps): SmartSortRuleDomainService {
    const rule: SmartSortRuleHandle = {
        listRules: () => deps.coreSmartSortRule.listRules(),
        createRule: input => deps.coreSmartSortRule.createRule(input),
        updateRule: (ruleId, patch) => deps.coreSmartSortRule.updateRule(ruleId, patch),
        deleteRule: ruleId => deps.coreSmartSortRule.deleteRule(ruleId),
        setEnabled: (ruleId, enabled) => deps.coreSmartSortRule.setEnabled(ruleId, enabled),
        setEnabledBatch: (ruleIds, enabled) => deps.coreSmartSortRule.setEnabledBatch(ruleIds, enabled),
        moveRule: (ruleId, to) => deps.coreSmartSortRule.moveRule(ruleId, to),
        resetDefaults: () => deps.coreSmartSortRule.resetDefaults(),
    };

    /** 用户在文档选择器取消时成功位的值为 null，否则是导入条数。 */
    async function importRules(): Promise<Result<number | null, Error>> {
        let importedCount: number | null = null;
        const imported = await deps.yamlDocumentManager.importWithDialog(async yaml => {
            try {
                const raw = SerializationParseText.parse(yaml, 'yaml');
                const rules = await deps.coreSmartSortRule.importRules(raw);
                if (!rules.ok) return Result.err(Errors.normalizeSmartSortImport(rules.error));
                importedCount = rules.value.length;
                return Result.ok(undefined);
            } catch (error) {
                // 存储/事务类故障原样透传、其余照旧套「YAML 无效」前缀——判据在 core；归一后沿 Result.err 接力。
                return Result.err(Errors.normalizeSmartSortImport(error));
            }
        });
        if (!imported.ok) return Result.err(imported.error);
        return Result.ok(importedCount);
    }

    function exportRules(): Promise<'saved' | 'cancelled'> {
        return deps.coreSmartSortRule.exportRules().then(doc => deps.yamlDocumentManager.exportWithDialog(SerializationStringifyText.stringify(doc, 'yaml'), EXPORT_FILE_NAME));
    }

    return {rule, importRules, exportRules};
}
