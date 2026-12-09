/**
 * @module test/smart-sort-rule-service
 *
 * 智能排序规则域服务：YAML 导入导出编排（文档选择器 mock）。断言取消 / 成功 / 已知失败三态的返回形状。
 */
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import {Result} from '@novel-master/core/common';

const mockImportWithDialog = jest.fn();
const mockExportWithDialog = jest.fn();
const mockRuleImportRules = jest.fn();
const mockRuleExportRules = jest.fn();

const mockRule = {importRules: mockRuleImportRules, exportRules: mockRuleExportRules, listRules: jest.fn()};

// YAML 编排的假依赖按字面量传进工厂（spec §10.2），成员写成调用时再转手的箭头——
// 工厂体在 import 阶段执行，早于桩常量的初始化。
const fakeYamlDocumentManager = {
    importWithDialog: (...args: unknown[]) => mockImportWithDialog(...args),
    exportWithDialog: (...args: unknown[]) => mockExportWithDialog(...args),
};
// Result / Errors 用真模块（common 已映射到 dist 产物），只桩本套件断言依赖的两个序列化成员。
jest.mock('@novel-master/core/common', () => ({
    ...jest.requireActual('@novel-master/core/common'),
    SerializationParseText: {parse: (text: string) => ({parsed: text})},
    SerializationStringifyText: {stringify: (doc: unknown) => `${JSON.stringify(doc)}\n`},
}));

import {createSmartSortRuleService} from '@/lib/service/smart-sort-rule/impl/smart-sort-rule.service';

describe('smart-sort-rule service', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('rule 成员委托传入的 core 规则服务（手机端窄句柄）', async () => {
        await createSmartSortRuleService({coreSmartSortRule: mockRule as never, yamlDocumentManager: fakeYamlDocumentManager}).rule.listRules();
        expect(mockRule.listRules).toHaveBeenCalledTimes(1);
    });

    it('导入：文档选择器取消返回 ok(null)，不落库', async () => {
        mockImportWithDialog.mockResolvedValue(Result.ok(undefined));
        expect(await createSmartSortRuleService({coreSmartSortRule: mockRule as never, yamlDocumentManager: fakeYamlDocumentManager}).importRules()).toEqual(Result.ok(null));
        expect(mockRuleImportRules).not.toHaveBeenCalled();
    });

    it('导入：成功返回导入条数，落库拿到的是解析后的对象', async () => {
        const rules = [{ruleId: 'a'}, {ruleId: 'b'}];
        mockRuleImportRules.mockResolvedValue(Result.ok(rules));
        mockImportWithDialog.mockImplementation(async (consume: (yaml: string) => Promise<unknown>) => consume('yaml text'));
        expect(await createSmartSortRuleService({coreSmartSortRule: mockRule as never, yamlDocumentManager: fakeYamlDocumentManager}).importRules()).toEqual(Result.ok(2));
        expect(mockRuleImportRules).toHaveBeenCalledWith({parsed: 'yaml text'});
    });

    it('导入：core 拒绝沿失败位接力', async () => {
        mockRuleImportRules.mockResolvedValue(Result.err(new Error('bad')));
        mockImportWithDialog.mockImplementation(async (consume: (yaml: string) => Promise<unknown>) => consume('x'));
        const imported = await createSmartSortRuleService({coreSmartSortRule: mockRule as never, yamlDocumentManager: fakeYamlDocumentManager}).importRules();
        expect(imported.ok).toBe(false);
    });

    it('导入：选择器自身的失败原样接力', async () => {
        mockImportWithDialog.mockResolvedValue(Result.err(new Error('pick failed')));
        const imported = await createSmartSortRuleService({coreSmartSortRule: mockRule as never, yamlDocumentManager: fakeYamlDocumentManager}).importRules();
        expect(imported).toEqual(Result.err(new Error('pick failed')));
    });

    it('导出：core 文档序列化后交给文档选择器，文件名固定', async () => {
        mockRuleExportRules.mockResolvedValue({});
        mockExportWithDialog.mockResolvedValue('saved');
        expect(await createSmartSortRuleService({coreSmartSortRule: mockRule as never, yamlDocumentManager: fakeYamlDocumentManager}).exportRules()).toBe('saved');
        expect(mockExportWithDialog).toHaveBeenCalledWith('{}\n', 'smart-sort-rules.yaml');
    });
});
