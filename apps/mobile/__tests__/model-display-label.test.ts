/**
 * ModelDisplayLabel.label：模型存在且启用显示「服务商名 / 模型名」；
 * 已关闭、已删除、读取失败都显示「模型不存在」。
 */
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import {AppError, Result} from '@novel-master/core/common';

jest.mock('@/lib/container', () => ({
    Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));

import {ModelDisplayLabel} from '@/lib/logic/providers/model-display-label';
import {fakeServices, resetFakeServices} from '../test-utils/fake-services';

const PROVIDER = {id: 'p1', displayName: 'OpenAI'};
const MODEL = {
    id: 'm1',
    providerId: 'p1',
    vendorModelId: 'gpt-4',
    modelName: 'gpt-4',
    enabled: true,
};

function installServices(overrides: {model?: jest.Mock<(...args: unknown[]) => Promise<unknown>>; provider?: jest.Mock<(...args: unknown[]) => Promise<unknown>>} = {}) {
    const modelQueryById = overrides.model ?? jest.fn<(...args: unknown[]) => Promise<unknown>>().mockResolvedValue(Result.ok(MODEL));
    const providerQueryById = overrides.provider ?? jest.fn<(...args: unknown[]) => Promise<unknown>>().mockResolvedValue(Result.ok(PROVIDER));
    fakeServices('modelService', {queryById: modelQueryById});
    fakeServices('providerService', {queryById: providerQueryById});
    return {modelQueryById, providerQueryById};
}

describe('ModelDisplayLabel.label', () => {
    beforeEach(() => {
        resetFakeServices();
    });

    it('模型存在且启用：显示「服务商名 / 模型名」', async () => {
        const {modelQueryById, providerQueryById} = installServices();
        await expect(ModelDisplayLabel.label('m1')).resolves.toBe('OpenAI/gpt-4');
        expect(modelQueryById).toHaveBeenCalledWith('m1');
        expect(providerQueryById).toHaveBeenCalledWith('p1');
    });

    it('模型已关闭：显示「模型不存在」，不访问服务商', async () => {
        const {providerQueryById} = installServices({
            model: jest.fn<(...args: unknown[]) => Promise<unknown>>().mockResolvedValue(Result.ok({...MODEL, enabled: false})),
        });
        await expect(ModelDisplayLabel.label('m1')).resolves.toBe('模型不存在');
        expect(providerQueryById).not.toHaveBeenCalled();
    });

    it('模型已删除：显示「模型不存在」', async () => {
        installServices({
            model: jest.fn<(...args: unknown[]) => Promise<unknown>>().mockResolvedValue(Result.ok(null)),
        });
        await expect(ModelDisplayLabel.label('m1')).resolves.toBe('模型不存在');
    });

    it('读取失败：显示「模型不存在」且不抛错', async () => {
        installServices({
            model: jest.fn<(...args: unknown[]) => Promise<unknown>>().mockResolvedValue(
                Result.err(new AppError('PROVIDER_NOT_FOUND', {modelId: 'm1'})),
            ),
        });
        await expect(ModelDisplayLabel.label('m1')).resolves.toBe('模型不存在');
    });
});
