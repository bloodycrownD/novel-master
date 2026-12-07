/**
 * 智能排序规则域服务：core 的 SmartSortRuleService 以手机端窄句柄露出（成员名
 * 原样保留，`rule` 只是两个智能排序屏实际调用过的八个小方法，不再是 core 服务
 * 对象），YAML 导入导出（系统文档选择器）是手机侧编排，收成闭包。
 */
import {Errors} from '@novel-master/core/common';
import {type AppError, Result} from '@novel-master/core/errors';
import {SerializationParseText, SerializationStringifyText} from '@novel-master/core';
import type {CreateSmartSortRuleInput, SmartSortRule, SmartSortRuleMoveTarget, SmartSortRuleService, UpdateSmartSortRuleInput} from '@novel-master/core/smart-sort-rule';
import {YamlDocumentManager} from '@/lib/manager/yaml-document.manager';

export type SmartSortRuleDomainService = ReturnType<typeof createSmartSortRuleService>;

export interface SmartSortRuleServiceDeps {
    readonly rule: SmartSortRuleService;
}

/**
 * 规则服务的手机端窄句柄：SmartSortRulesScreen / SmartSortRuleEditorScreen 实际
 * 调用过的八个小方法（列表/建改删/启停/批量启停/调序/恢复默认），逐调用点镜像
 * core SmartSortRuleService（core 完整服务值结构上可赋给本接口）。
 */
export interface SmartSortRuleHandle {
    listRules(): Promise<SmartSortRule[]>;
    createRule(input: CreateSmartSortRuleInput): Promise<Result<SmartSortRule, AppError>>;
    updateRule(ruleId: string, patch: UpdateSmartSortRuleInput): Promise<Result<SmartSortRule, AppError>>;
    /** 删除用户规则；`builtin-` 前缀一律拒绝（仅可禁用，spec D3）。 */
    deleteRule(ruleId: string): Promise<Result<void, AppError>>;
    setEnabled(ruleId: string, enabled: boolean): Promise<Result<SmartSortRule, AppError>>;
    setEnabledBatch(ruleIds: readonly string[], enabled: boolean): Promise<void>;
    /** 调序（整表重编号，D2）；返回重排后的全量列表。 */
    moveRule(ruleId: string, to: SmartSortRuleMoveTarget): Promise<Result<SmartSortRule[], AppError>>;
    /** 删除 `builtin-%` 后重灌内置规则，用户规则不动。 */
    resetDefaults(): Promise<void>;
}

const EXPORT_FILE_NAME = 'smart-sort-rules.yaml';

// nm-style: keep-public — 域服务是页面的唯一出口，ServiceFactory 是唯一调用方，内联会把域装配搬进工厂
// nm-style: keep-bare: 工厂
export function createSmartSortRuleService(deps: SmartSortRuleServiceDeps) {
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
