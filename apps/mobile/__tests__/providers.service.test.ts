import {createProvidersService} from '@/lib/service/providers/impl/providers.service';
import {ModelDisplayLabel} from '@/lib/logic/providers/model-display-label';
import {Result} from '@novel-master/core/errors';

const deps = () => ({
    providers: {
        list: jest.fn(async () => Result.ok([{id: 'p1', displayName: 'OpenAI', apiKeyStatus: 'set'}])),
        get: jest.fn(async (id: string) => (id === 'p1' ? Result.ok({id, displayName: 'OpenAI'}) : Result.err(new Error('missing')))),
        create: jest.fn(),
        edit: jest.fn(),
        delete: jest.fn(),
    },
    providerModels: {getSavedById: jest.fn(async () => Result.ok({providerId: 'p1', modelName: 'gpt-4', enabled: true}))},
    state: {getCurrentModelId: jest.fn()},
    savedModelRepo: {listByProvider: jest.fn()},
    sessions: {getSessionAgentConfig: jest.fn()},
});

describe('providers service', () => {
    it('五成员换手机端窄口：UI 拿不到 core 裸对象，调用经闭包薄委托透传 deps', async () => {
        const d = deps();
        const service = createProvidersService(d);
        // 成员不再是 deps 上的裸服务对象（窄接口只放行界面调用过的核心方法）。
        expect(service.providers).not.toBe(d.providers);
        expect(service.providerModels).not.toBe(d.providerModels);
        expect(service.state).not.toBe(d.state);
        expect(service.savedModelRepo).not.toBe(d.savedModelRepo);
        expect(service.sessions).not.toBe(d.sessions);
        // 接线不变：同参转发、返回值原样上行。
        const got = await service.providers.get('p1');
        expect(d.providers.get).toHaveBeenCalledWith('p1');
        expect(got).toEqual(Result.ok({id: 'p1', displayName: 'OpenAI'}));
        expect(await service.providers.list()).toEqual(Result.ok([{id: 'p1', displayName: 'OpenAI', apiKeyStatus: 'set'}]));
        expect(d.providers.list).toHaveBeenCalledTimes(1);
    });

    it('modelLabelText 绑定依赖：等于 ModelDisplayLabel.resolve(deps, id) 的 label', async () => {
        const d = deps();
        const service = createProvidersService(d);
        expect(await service.modelLabelText('m1')).toEqual((await ModelDisplayLabel.resolve(d, 'm1')).label);
        expect(d.providerModels.getSavedById).toHaveBeenCalledWith('m1');
        expect(d.providers.get).toHaveBeenCalledWith('p1');
    });
});

describe('ModelDisplayLabel（已关闭与已删除不区分，不回退裸 UUID）', () => {
    it('存在且启用：label 是服务商前缀真名，exists=true', async () => {
        const d = deps();
        const resolved = await ModelDisplayLabel.resolve(d, 'm1');
        expect(resolved).toEqual({label: expect.stringContaining('gpt-4'), exists: true});
        expect(resolved.label).not.toBe('m1');
    });

    it('存在但关闭：与已删除同样显示「模型不存在」（无括号）、exists=false', async () => {
        const d = deps();
        d.providerModels.getSavedById.mockResolvedValueOnce(Result.ok({providerId: 'p1', modelName: 'gpt-4', enabled: false}));
        expect(await ModelDisplayLabel.resolve(d, 'm1')).toEqual({label: '模型不存在', exists: false});
    });

    it('不存在：占位 label「模型不存在」+ exists=false，不返回裸 UUID、不报错', async () => {
        const d = deps();
        d.providerModels.getSavedById.mockResolvedValueOnce(Result.ok(null));
        expect(await ModelDisplayLabel.resolve(d, 'm1')).toEqual({label: '模型不存在', exists: false});
    });

    it('服务商读不到：同样落占位', async () => {
        const d = deps();
        d.providerModels.getSavedById.mockResolvedValueOnce(Result.ok({providerId: 'p404', modelName: 'gpt-4', enabled: true}));
        expect(await ModelDisplayLabel.resolve(d, 'm1')).toEqual({label: '模型不存在', exists: false});
    });
});
