/**
 * 手机端 ModelService：与核心模型端口同名同参，每个方法把参数原样交给核心端口，返回值原样上行。
 */
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import {Result} from '@novel-master/core/common';

jest.mock('@novel-master/core/registry', () => ({CoreServices: {get: jest.fn()}}));

import {CoreServices} from '@novel-master/core/registry';
import {ModelService} from '@/api/provider/model.service';

type CorePort = {
    fetchByProviderId: jest.Mock<(providerId: string) => unknown>;
    insert: jest.Mock<(input: unknown) => unknown>;
    queryByParams: jest.Mock<(params: unknown) => unknown>;
    queryById: jest.Mock<(savedModelId: string) => unknown>;
    updateByParams: jest.Mock<(input: unknown) => unknown>;
    deleteById: jest.Mock<(savedModelId: string) => unknown>;
    queryValidModels: jest.Mock<() => unknown>;
    updateDefaultById: jest.Mock<(savedModelId: string) => unknown>;
};

const mockCoreGet = CoreServices.get as unknown as jest.Mock<(name: string) => unknown>;

describe('ModelService（手机端纯转手）', () => {
    let core: CorePort;

    beforeEach(() => {
        core = {
            fetchByProviderId: jest.fn<(providerId: string) => unknown>(),
            insert: jest.fn<(input: unknown) => unknown>(),
            queryByParams: jest.fn<(params: unknown) => unknown>(),
            queryById: jest.fn<(savedModelId: string) => unknown>(),
            updateByParams: jest.fn<(input: unknown) => unknown>(),
            deleteById: jest.fn<(savedModelId: string) => unknown>(),
            queryValidModels: jest.fn<() => unknown>(),
            updateDefaultById: jest.fn<(savedModelId: string) => unknown>(),
        };
        mockCoreGet.mockReset().mockReturnValue(core);
    });

    it('fetchByProviderId 原样交 providerId 并返回在途请求', async () => {
        const service = new ModelService();
        const request = {result: Promise.resolve({kind: 'completed' as const, value: []}), abort: jest.fn()};
        core.fetchByProviderId.mockResolvedValue(request);
        await expect(service.fetchByProviderId('p1')).resolves.toBe(request);
        expect(core.fetchByProviderId).toHaveBeenCalledWith('p1');
        expect(mockCoreGet).toHaveBeenCalledWith('modelService');
    });

    it('insert 原样交输入对象并返回核心结果', async () => {
        const service = new ModelService();
        const input = {providerId: 'p1', vendorModelId: 'gpt-4', modelName: 'GPT-4'};
        const result = Result.ok({id: 'm1'});
        core.insert.mockResolvedValue(result);
        await expect(service.insert(input as Parameters<ModelService['insert']>[0])).resolves.toBe(result);
        expect(core.insert).toHaveBeenCalledWith(input);
    });

    it('queryByParams 原样交查询条件并返回核心结果', async () => {
        const service = new ModelService();
        const params = {providerId: 'p1', enabled: true};
        const result = Result.ok([]);
        core.queryByParams.mockResolvedValue(result);
        await expect(service.queryByParams(params)).resolves.toBe(result);
        expect(core.queryByParams).toHaveBeenCalledWith(params);
    });

    it('queryById 原样交 savedModelId 并返回核心结果', async () => {
        const service = new ModelService();
        const result = Result.ok(null);
        core.queryById.mockResolvedValue(result);
        await expect(service.queryById('m1')).resolves.toBe(result);
        expect(core.queryById).toHaveBeenCalledWith('m1');
    });

    it('updateByParams 原样交更新对象并返回核心结果', async () => {
        const service = new ModelService();
        const input = {savedModelId: 'm1', enabled: false};
        const result = Result.ok({id: 'm1'});
        core.updateByParams.mockResolvedValue(result);
        await expect(service.updateByParams(input as Parameters<ModelService['updateByParams']>[0])).resolves.toBe(result);
        expect(core.updateByParams).toHaveBeenCalledWith(input);
    });

    it('deleteById 原样交 savedModelId 并返回核心结果', async () => {
        const service = new ModelService();
        const result = Result.ok(undefined);
        core.deleteById.mockResolvedValue(result);
        await expect(service.deleteById('m1')).resolves.toBe(result);
        expect(core.deleteById).toHaveBeenCalledWith('m1');
    });

    it('queryValidModels 无参转调并返回核心结果', async () => {
        const service = new ModelService();
        const result = Result.ok([{savedModelId: 'm1', label: 'OpenAI/gpt-4'}]);
        core.queryValidModels.mockResolvedValue(result);
        await expect(service.queryValidModels()).resolves.toBe(result);
        expect(core.queryValidModels).toHaveBeenCalledWith();
    });

    it('updateDefaultById 原样交 savedModelId 并返回核心结果', async () => {
        const service = new ModelService();
        const result = Result.ok(undefined);
        core.updateDefaultById.mockResolvedValue(result);
        await expect(service.updateDefaultById('m1')).resolves.toBe(result);
        expect(core.updateDefaultById).toHaveBeenCalledWith('m1');
    });
});
