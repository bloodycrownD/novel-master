/**
 * 智能排序规则域服务实现：YAML 导入导出（系统文档选择器）是手机侧编排，收成闭包。
 * 方法面与随迁类型见 `../port/smart-sort-rule.port.ts`。
 */
import {Errors} from '@novel-master/core/common';
import {Result} from '@novel-master/core/common';
import {SerializationParseText, SerializationStringifyText} from '@novel-master/core/common';
import {YamlDocumentManager} from '@/lib/manager/yaml-document.manager';
import type {SmartSortRuleDomainService, SmartSortRuleHandle, SmartSortRuleServiceDeps} from '../port/smart-sort-rule.port';

const EXPORT_FILE_NAME = 'smart-sort-rules.yaml';

// nm-style: keep-public — 域服务是页面的唯一出口，ServiceFactory 是唯一调用方，内联会把域装配搬进工厂
// nm-style: keep-bare: 工厂
export function createSmartSortRuleService(deps: SmartSortRuleServiceDeps): SmartSortRuleDomainService {
    const rule: SmartSortRuleHandle = {
        listRules: () => deps.rule.listRules(),
        createRule: input => deps.rule.createRule(input),
        updateRule: (ruleId, patch) => deps.rule.updateRule(ruleId, patch),
        deleteRule: ruleId => deps.rule.deleteRule(ruleId),
        setEnabled: (ruleId, enabled) => deps.rule.setEnabled(ruleId, enabled),
        setEnabledBatch: (ruleIds, enabled) => deps.rule.setEnabledBatch(ruleIds, enabled),
        moveRule: (ruleId, to) => deps.rule.moveRule(ruleId, to),
        resetDefaults: () => deps.rule.resetDefaults(),
    };

    /** 用户在文档选择器取消时成功位的值为 null，否则是导入条数。 */
    async function importRules(): Promise<Result<number | null, Error>> {
        let importedCount: number | null = null;
        const imported = await YamlDocumentManager.importWithDialog(async yaml => {
            try {
                const raw = SerializationParseText.parse(yaml, 'yaml');
                const rules = await deps.rule.importRules(raw);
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
        return deps.rule.exportRules().then(doc => YamlDocumentManager.exportWithDialog(SerializationStringifyText.stringify(doc, 'yaml'), EXPORT_FILE_NAME));
    }

    return {rule, importRules, exportRules};
}
