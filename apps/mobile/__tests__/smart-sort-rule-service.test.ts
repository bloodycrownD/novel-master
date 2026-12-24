/**
 * @module test/smart-sort-rule-service
 *
 * 智能排序规则域服务（api/smart-sort-rule/smart-sort-rule.service）：核心包
 * SmartSortRuleService 端口的手机端实现，九个方法逐个把参数原样交给核心包
 * smartSortRuleService 行，返回值原样上行。YAML 导入导出编排已随「智能排序改
 * 自增主键」整改移除（提交 7bcf7c3b4），不在服务内。
 */
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import {Result} from '@novel-master/core/common';

jest.mock('@novel-master/core/registry', () => ({CoreServices: {get: jest.fn()}}));

import {CoreServices} from '@novel-master/core/registry';
import {SmartSortRuleService} from '@/api/smart-sort-rule/smart-sort-rule.service';

const mockCoreGet = CoreServices.get as unknown as jest.Mock<(name: string) => unknown>;

describe('SmartSortRuleService（手机端端口转发）', () => {
    let core: Record<string, jest.Mock>;
    let service: SmartSortRuleService;

    beforeEach(() => {
        core = {
            queryByParams: jest.fn(),
            insert: jest.fn(),
            updateByParams: jest.fn(),
            deleteByParams: jest.fn(),
            setEnabledByParams: jest.fn(),
            reorderByIds: jest.fn(),
            resetDefaults: jest.fn(),
            validateDraft: jest.fn(),
            matchPattern: jest.fn(),
        };
        mockCoreGet.mockReset().mockReturnValue(core);
        service = new SmartSortRuleService();
    });

    it('读写口逐参数原样转调核心 smartSortRuleService 行，结果原样上行', async () => {
        const rules = [{id: 1, pattern: 'p'}];
        const query = {};
        const input = {name: 'n', pattern: 'p'};
        const update = {ids: [1], pattern: 'q'};
        const remove = {ids: [1]};
        const enabled = {ids: [1, 2], enabled: false};
        const ordered = [3, 1, 2];
        core.queryByParams.mockResolvedValue(Result.ok(rules));
        core.insert.mockResolvedValue(Result.ok(rules[0]));
        core.updateByParams.mockResolvedValue(Result.ok(undefined));
        core.deleteByParams.mockResolvedValue(Result.ok(undefined));
        core.setEnabledByParams.mockResolvedValue(Result.ok(undefined));
        core.reorderByIds.mockResolvedValue(Result.ok(undefined));
        core.resetDefaults.mockResolvedValue(Result.ok(undefined));

        await expect(service.queryByParams(query)).resolves.toEqual(Result.ok(rules));
        await expect(service.insert(input)).resolves.toEqual(Result.ok(rules[0]));
        await expect(service.updateByParams(update)).resolves.toEqual(Result.ok(undefined));
        await expect(service.deleteByParams(remove)).resolves.toEqual(Result.ok(undefined));
        await expect(service.setEnabledByParams(enabled)).resolves.toEqual(Result.ok(undefined));
        await expect(service.reorderByIds(ordered)).resolves.toEqual(Result.ok(undefined));
        await expect(service.resetDefaults()).resolves.toEqual(Result.ok(undefined));

        expect(core.queryByParams).toHaveBeenCalledWith(query);
        expect(core.insert).toHaveBeenCalledWith(input);
        expect(core.updateByParams).toHaveBeenCalledWith(update);
        expect(core.deleteByParams).toHaveBeenCalledWith(remove);
        expect(core.setEnabledByParams).toHaveBeenCalledWith(enabled);
        expect(core.reorderByIds).toHaveBeenCalledWith(ordered);
        expect(core.resetDefaults).toHaveBeenCalledWith();
        expect(mockCoreGet).toHaveBeenCalledWith('smartSortRuleService');
    });

    it('validateDraft / matchPattern 同步口原样转调，返回值原样上行', () => {
        const fields = {name: 'n', pattern: 'p', flags: ''};
        const draftResult = Result.err(new Error('bad'));
        const matchResult = {matched: true};
        core.validateDraft.mockReturnValue(draftResult);
        core.matchPattern.mockReturnValue(matchResult);

        expect(service.validateDraft(fields)).toBe(draftResult);
        expect(service.matchPattern({pattern: 'p', flags: '', text: 't'})).toBe(matchResult);

        expect(core.validateDraft).toHaveBeenCalledWith(fields, undefined);
        expect(core.matchPattern).toHaveBeenCalledWith({pattern: 'p', flags: '', text: 't'});
    });
});