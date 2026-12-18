/**
 * @module test/smart-sort-rule-service
 *
 * 智能排序规则域服务：YAML 导入导出编排（文档选择器 mock）。断言取消 / 成功 / 已知失败三态的返回形状。
 */
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import {Result} from '@novel-master/core/common';

const mockImportWithDialog = jest.fn<(consume: (yaml: string) => Promise<unknown>) => Promise<unknown>>();
const mockExportWithDialog = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockRuleImportYaml = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockRuleExportYaml = jest.fn<(...args: unknown[]) => Promise<unknown>>();

// YAML 解析/拼装已串进核心（R5）：core 桩只露 importYaml / exportYaml 两个序列化成员
// 与 rule 句柄用到的 listRules。
const mockRule = {importYaml: mockRuleImportYaml, exportYaml: mockRuleExportYaml, listRules: jest.fn()};
const mockParts = {validateDraft: jest.fn()};

// YAML 编排的假依赖按字面量传进工厂（spec §10.2），成员写成调用时再转手的箭头。
const fakeYamlDocumentManager = {
    importWithDialog: (consume: (yaml: string) => Promise<unknown>) => mockImportWithDialog(consume),
    exportWithDialog: (...args: unknown[]) => mockExportWithDialog(...args),
};

import {SmartSortRuleService} from '@/lib/service/smart-sort-rule/impl/smart-sort-rule.service';
import {CoreServices} from '@novel-master/core/registry';

// 树内实现已切登记表取件：Container.get 接 fake-services 槽；coreSmartSortParts 经核心行
// （CoreServices.get('smartSortPartsService')），mock 断言面经核心条目 install 保住（条目先于行缓存）。
jest.mock('@/lib/container', () => ({
    Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));
import {fakeServices} from '../test-utils/fake-services';

const makeService = () => {
    fakeServices('coreSmartSortRule', mockRule as never);
    fakeServices('yamlDocumentManager', fakeYamlDocumentManager as never);
    CoreServices.install({smartSortPartsService: mockParts as never});
    return new SmartSortRuleService();
};

describe('smart-sort-rule service', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('rule 成员委托传入的 core 规则服务（手机端窄句柄）', async () => {
        await makeService().rule.listRules();
        expect(mockRule.listRules).toHaveBeenCalledTimes(1);
    });

    it('导入：文档选择器取消返回 ok(null)，不落库', async () => {
        mockImportWithDialog.mockResolvedValue(Result.ok(undefined));
        expect(await makeService().importRules()).toEqual(Result.ok(null));
        expect(mockRuleImportYaml).not.toHaveBeenCalled();
    });

    it('导入：成功返回导入条数，落库拿到的是 YAML 原文（解析已串进核心）', async () => {
        mockRuleImportYaml.mockResolvedValue(Result.ok({count: 2}));
        mockImportWithDialog.mockImplementation(async (consume: (yaml: string) => Promise<unknown>) => consume('yaml text'));
        expect(await makeService().importRules()).toEqual(Result.ok(2));
        expect(mockRuleImportYaml).toHaveBeenCalledWith('yaml text');
    });

    it('导入：core 拒绝沿失败位接力', async () => {
        mockRuleImportYaml.mockResolvedValue(Result.err(new Error('bad')));
        mockImportWithDialog.mockImplementation(async (consume: (yaml: string) => Promise<unknown>) => consume('x'));
        const imported = await makeService().importRules();
        expect(imported.ok).toBe(false);
    });

    it('导入：选择器自身的失败原样接力', async () => {
        mockImportWithDialog.mockResolvedValue(Result.err(new Error('pick failed')));
        const imported = await makeService().importRules();
        expect(imported).toEqual(Result.err(new Error('pick failed')));
    });

    it('导出：core 序列化好的 YAML 交给文档选择器，文件名固定', async () => {
        mockRuleExportYaml.mockResolvedValue(Result.ok('{}'));
        mockExportWithDialog.mockResolvedValue('saved');
        expect(await makeService().exportRules()).toBe('saved');
        expect(mockExportWithDialog).toHaveBeenCalledWith('{}', 'smart-sort-rules.yaml');
    });
});
