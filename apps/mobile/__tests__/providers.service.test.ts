import {createProvidersService} from '@/lib/service/providers/providers.service';
import {ModelDisplayLabel} from '@/lib/service/providers/model-display-label';
import {Result} from '@novel-master/core/errors';

const deps = () => ({
    providers: {get: jest.fn(async (id: string) => (id === 'p1' ? Result.ok({id, displayName: 'OpenAI'}) : Result.err(new Error('missing'))))},
    providerModels: {getSavedById: jest.fn(async () => Result.ok({providerId: 'p1', modelName: 'gpt-4'}))},
    state: {getCurrentModelId: jest.fn()},
    savedModelRepo: {listByProvider: jest.fn()},
    sessions: {getSessionAgentConfig: jest.fn()},
});

describe('providers service', () => {
    it('直接露出 core 服务，不写转发', () => {
        const d = deps();
        const service = createProvidersService(d);
        expect(service.providers).toBe(d.providers);
        expect(service.providerModels).toBe(d.providerModels);
        expect(service.state).toBe(d.state);
        expect(service.savedModelRepo).toBe(d.savedModelRepo);
        expect(service.sessions).toBe(d.sessions);
    });

    it('modelLabel 绑定依赖：等价于 ModelDisplayLabel.resolve(deps, id)', async () => {
        const d = deps();
        const service = createProvidersService(d);
        expect(await service.modelLabel('m1')).toEqual(await ModelDisplayLabel.resolve(d, 'm1'));
        expect(d.providerModels.getSavedById).toHaveBeenCalledWith('m1');
        expect(d.providers.get).toHaveBeenCalledWith('p1');
    });
});
