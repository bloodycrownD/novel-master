import {createProvidersService} from '@/lib/service/providers/providers.service';
import {ModelDisplayLabel} from '@/lib/service/providers/model-display-label';
import {Result} from '@novel-master/core/errors';

const deps = () => ({
    providers: {get: jest.fn(async (id: string) => (id === 'p1' ? Result.ok({id, displayName: 'OpenAI'}) : Result.err(new Error('missing'))))},
    providerModels: {getSavedById: jest.fn(async () => Result.ok({providerId: 'p1', modelName: 'gpt-4', enabled: true}))},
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

    it('modelLabelText 绑定依赖：等价于 ModelDisplayLabel.text(resolve(deps, id))', async () => {
        const d = deps();
        const service = createProvidersService(d);
        expect(await service.modelLabelText('m1')).toEqual(ModelDisplayLabel.text(await ModelDisplayLabel.resolve(d, 'm1')));
        expect(d.providerModels.getSavedById).toHaveBeenCalledWith('m1');
        expect(d.providers.get).toHaveBeenCalledWith('p1');
    });
});

describe('ModelDisplayLabel（模型启用开关：结构化三态，不回退裸 UUID）', () => {
    it('存在且启用：label 是服务商前缀真名，exists=true、enabled=true', async () => {
        const d = deps();
        const resolved = await ModelDisplayLabel.resolve(d, 'm1');
        expect(resolved).toEqual({label: expect.stringContaining('gpt-4'), enabled: true, exists: true});
        expect(resolved.label).not.toBe('m1');
    });

    it('存在但关闭：enabled=false、exists=true', async () => {
        const d = deps();
        d.providerModels.getSavedById.mockResolvedValueOnce(Result.ok({providerId: 'p1', modelName: 'gpt-4', enabled: false}));
        const resolved = await ModelDisplayLabel.resolve(d, 'm1');
        expect(resolved.enabled).toBe(false);
        expect(resolved.exists).toBe(true);
    });

    it('不存在：占位 label「（模型不存在）」+ exists=false，不返回裸 UUID、不报错', async () => {
        const d = deps();
        d.providerModels.getSavedById.mockResolvedValueOnce(Result.ok(null));
        const resolved = await ModelDisplayLabel.resolve(d, 'm1');
        expect(resolved).toEqual({label: '（模型不存在）', enabled: false, exists: false});
    });

    it('text()：关闭态带「（已关闭）」后缀，启用态原样，缺失态用占位', async () => {
        expect(ModelDisplayLabel.text({label: 'OpenAI / gpt-4', enabled: false, exists: true})).toBe('OpenAI / gpt-4（已关闭）');
        expect(ModelDisplayLabel.text({label: 'OpenAI / gpt-4', enabled: true, exists: true})).toBe('OpenAI / gpt-4');
        expect(ModelDisplayLabel.text({label: '（模型不存在）', enabled: false, exists: false})).toBe('（模型不存在）');
    });
});
