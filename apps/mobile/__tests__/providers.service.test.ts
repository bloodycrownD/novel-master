import {ProvidersService} from '@/lib/service/providers/impl/providers.service';
import {ModelDisplayLabel} from '@/lib/logic/providers/model-display-label';
import {Result} from '@novel-master/core/common';
import {Container} from '@/lib/container';

const deps = () => {
    const d = {
        // 成员名 = 登记表条目名（spec §2.2）：撞名的 core 条目 coreProviders；core 接口全量形状在测试里以
        // 字面量假件 + 调用点断言对齐（savedModelRepository 仓储已收回核心不再出厂，spec §253）。
        coreProviders: {
            list: jest.fn(async () => Result.ok([{id: 'p1', displayName: 'OpenAI', apiKeyStatus: 'set'}])),
            get: jest.fn(async (id: string) => (id === 'p1' ? Result.ok({id, displayName: 'OpenAI'}) : Result.err(new Error('missing')))),
            create: jest.fn(),
            edit: jest.fn(),
            delete: jest.fn(),
        },
        providerModels: {
            getSavedById: jest.fn(async (): Promise<Result<{providerId: string; modelName: string; enabled: boolean} | null, never>> => Result.ok({providerId: 'p1', modelName: 'gpt-4', enabled: true})),
            savedList: jest.fn(async () => Result.ok([{id: 'm1', providerId: 'p1', modelName: 'gpt-4', vendorModelId: 'gpt-4', enabled: true}])),
            modelPickerRows: jest.fn(async (): Promise<Result<{rows: {savedModelId: string; label: string}[]; selectedId?: string}, never>> => Result.ok({rows: [], selectedId: undefined})),
            setDefaultModel: jest.fn(async () => Result.ok(undefined)),
        },
        state: {getCurrentModelId: jest.fn()},
        sessions: {getSessionAgentConfig: jest.fn()},
    };
    // 服务零参构造后依赖全经登记表现取：四个核心条目槽给替身（条目优先于行，deps 注入随对象装配退役）。
    Container.register('coreProviders', d.coreProviders as never);
    Container.register('providerModels', d.providerModels as never);
    Container.register('state', d.state as never);
    Container.register('sessions', d.sessions as never);
    return d;
};

/** 最小假件只供 ModelDisplayLabel 读 displayName / modelName / enabled，按窄口参数类型做一次测试边界断言。 */
function modelDisplayLabelDeps(d: ReturnType<typeof deps>): Parameters<typeof ModelDisplayLabel.resolve>[0] {
    return {providers: d.coreProviders, providerModels: d.providerModels} as unknown as Parameters<typeof ModelDisplayLabel.resolve>[0];
}

describe('providers service', () => {
    it('五成员换手机端窄口：UI 拿不到 core 裸对象，调用经闭包薄委托透传 deps', async () => {
        const d = deps();
        const service = new ProvidersService();
        // 成员不再是 deps 上的裸服务对象（窄接口只放行界面调用过的核心方法）。
        expect(service.providers).not.toBe(d.coreProviders);
        expect(service.providerModels).not.toBe(d.providerModels);
        expect(service.state).not.toBe(d.state);
        expect(service.sessions).not.toBe(d.sessions);
        // 接线不变：同参转发、返回值原样上行。
        const got = await service.providers.get('p1');
        expect(d.coreProviders.get).toHaveBeenCalledWith('p1');
        expect(got).toEqual(Result.ok({id: 'p1', displayName: 'OpenAI'}));
        expect(await service.providers.list()).toEqual(Result.ok([{id: 'p1', displayName: 'OpenAI', apiKeyStatus: 'set'}]));
        expect(d.coreProviders.list).toHaveBeenCalledTimes(1);
    });

    it('savedModelRepository 窄口实现体改走 providerModels.savedList（仓储收回核心，spec §253）；用量统计页调用面零改动', async () => {
        const d = deps();
        const service = new ProvidersService();
        const saved = await service.savedModelRepository.listByProvider('p1');
        expect(d.providerModels.savedList).toHaveBeenCalledWith('p1');
        expect(saved).toEqual(Result.ok([{id: 'm1', providerId: 'p1', modelName: 'gpt-4', vendorModelId: 'gpt-4', enabled: true}]));
    });

    it('R19 新成员逐签名透传：modelPickerRows 读 selectedId、setDefaultModel 走核心 enabled 校验通道', async () => {
        const d = deps();
        const service = new ProvidersService();
        const picker = {rows: [{savedModelId: 'm1', label: 'OpenAI / gpt-4'}], selectedId: 'm1'};
        d.providerModels.modelPickerRows.mockResolvedValueOnce(Result.ok(picker));
        expect(await service.providerModels.modelPickerRows({selectedId: 'm1'})).toEqual(Result.ok(picker));
        expect(d.providerModels.modelPickerRows).toHaveBeenCalledWith({selectedId: 'm1'});
        await service.providerModels.setDefaultModel({savedModelId: 'm1'});
        expect(d.providerModels.setDefaultModel).toHaveBeenCalledWith({savedModelId: 'm1'});
    });

    it('modelLabelText 绑定依赖：等于 ModelDisplayLabel.resolve(deps, id) 的 label', async () => {
        const d = deps();
        const service = new ProvidersService();
        // ModelDisplayLabel 参数保持 {providers, providerModels} 成员名，实现侧由 coreProviders 转接（spec §3.2 chatSessionsApi 先例）。
        expect(await service.modelLabelText('m1')).toEqual((await ModelDisplayLabel.resolve(modelDisplayLabelDeps(d), 'm1')).label);
        expect(d.providerModels.getSavedById).toHaveBeenCalledWith('m1');
        expect(d.coreProviders.get).toHaveBeenCalledWith('p1');
    });
});

describe('ModelDisplayLabel（已关闭与已删除不区分，不回退裸 UUID）', () => {
    it('存在且启用：label 是服务商前缀真名，exists=true', async () => {
        const d = deps();
        const resolved = await ModelDisplayLabel.resolve(modelDisplayLabelDeps(d), 'm1');
        expect(resolved).toEqual({label: expect.stringContaining('gpt-4'), exists: true});
        expect(resolved.label).not.toBe('m1');
    });

    it('存在但关闭：与已删除同样显示「模型不存在」（无括号）、exists=false', async () => {
        const d = deps();
        d.providerModels.getSavedById.mockResolvedValueOnce(Result.ok({providerId: 'p1', modelName: 'gpt-4', enabled: false}));
        expect(await ModelDisplayLabel.resolve(modelDisplayLabelDeps(d), 'm1')).toEqual({label: '模型不存在', exists: false});
    });

    it('不存在：占位 label「模型不存在」+ exists=false，不返回裸 UUID、不报错', async () => {
        const d = deps();
        d.providerModels.getSavedById.mockResolvedValueOnce(Result.ok(null));
        expect(await ModelDisplayLabel.resolve(modelDisplayLabelDeps(d), 'm1')).toEqual({label: '模型不存在', exists: false});
    });

    it('服务商读不到：同样落占位', async () => {
        const d = deps();
        d.providerModels.getSavedById.mockResolvedValueOnce(Result.ok({providerId: 'p404', modelName: 'gpt-4', enabled: true}));
        expect(await ModelDisplayLabel.resolve(modelDisplayLabelDeps(d), 'm1')).toEqual({label: '模型不存在', exists: false});
    });
});
