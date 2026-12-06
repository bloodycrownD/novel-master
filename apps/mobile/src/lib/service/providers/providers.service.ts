/**
 * 服务商与模型服务：core 的服务商 / 已保存模型 / 当前指针 / 用量仓储 / 会话服务直接露出，
 * 不写转发函数；`modelLabelText` 是绑定依赖的模型行展示文本（结构化解析 + 关闭/缺失态文案口径单源）。
 */
import type {PersistentState} from '@novel-master/core';
import type {ProviderModelService, ProviderService, ProviderServiceBundle} from '@novel-master/core/provider';
import type {SessionService} from '@novel-master/core/chat';
import {ModelDisplayLabel} from './model-display-label';

export interface ProvidersService extends ProvidersServiceDeps {
    /** 行展示文本（关闭态带「（已关闭）」、缺失态占位，不回退裸 UUID）；页面组件经注册表取用。 */
    readonly modelLabelText: (savedModelId: string) => Promise<string>;
}

export interface ProvidersServiceDeps {
    readonly providers: ProviderService;
    readonly providerModels: ProviderModelService;
    readonly state: PersistentState;
    readonly savedModelRepo: ProviderServiceBundle['savedModelRepo'];
    readonly sessions: SessionService;
}

// nm-style: keep-public — spec：service 是页面的唯一出口（接口+工厂形态）；ServiceFactory 是唯一调用方，内联会把域装配搬进工厂
// nm-style: keep-bare: 工厂+类型族(skill 5.3 例外)
export function createProvidersService(deps: ProvidersServiceDeps): ProvidersService {
    return {
        providers: deps.providers,
        providerModels: deps.providerModels,
        state: deps.state,
        savedModelRepo: deps.savedModelRepo,
        sessions: deps.sessions,
        modelLabelText: async (savedModelId: string) => ModelDisplayLabel.text(await ModelDisplayLabel.resolve(deps, savedModelId)),
    };
}
