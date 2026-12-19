/**
 * CR-F04（core2 A-1）：ProvidersScreen 删除服务商时的 currentModelId 软指针兜底。
 *
 * 牙齿：providers.delete 会级联抹掉该服务商名下的 saved model 行——若把
 *「取 currentModelId + 判归属」放在 delete **之后**，getById 恒为 null，
 * resetCurrentModelId 永不执行，currentModelId 悬空固化进新会话的 agent_config_json，
 * 发消息才抛 INVALID_SAVED_MODEL_ID 且 UI 零解释。
 *
 * 下面的假 runtime 忠实模拟级联：providers.delete 真的抹掉该 provider 名下的模型行，
 * 所以「先判后删」与「先删后判」在这里分红——不是靠 mock 调用次数硬凑的。
 *
 * 依赖 core `DefaultProviderService.delete` 把 currentModelId 当软指针（不参与
 * SAVED_MODEL_IN_USE 前置拒绝）这半契约；cli / desktop 两端须保持同一顺序。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach, afterEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {Result} from '@novel-master/core/common';

// 确认弹窗桥替身：用例里按「确认」自动收场（对齐旧 Alert 手动点删除钮后的链路）。
const mockAppConfirm = jest.fn<(...args: unknown[]) => Promise<unknown>>();
jest.mock('@/lib/app-confirm', () => ({AppConfirm: {confirm: (...args: unknown[]) => mockAppConfirm(...args)}}));

jest.mock('@/ui/theme/ThemeContext', () => {
    const {Tokens} = jest.requireActual('@/ui/theme/tokens') as typeof import('@/ui/theme/tokens');
    return {useTheme: () => ({tokens: Tokens.forMode('light')})};
});
jest.mock('react-native-safe-area-context', () => ({...jest.requireActual<typeof import('react-native-safe-area-context')>('react-native-safe-area-context'), useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));

jest.mock('@react-navigation/native', () => {
    const mockReact = require('react');
    return {
        useFocusEffect: (cb: () => void | (() => void)) => {
            mockReact.useEffect(cb, []);
        },
        useNavigation: () => ({navigate: jest.fn()}),
    };
});

jest.mock('@/lib/hooks/common/useDismissOverlaysOnBlur', () => ({
    useDismissOverlaysOnBlur: (_dismiss: () => void) => undefined,
}));
jest.mock('@/components/context/HeaderContext', () => ({
    useStackOverrideSetter: () => () => undefined,
}));
jest.mock('@/lib/hooks/common/useBatchBackExit', () => ({
    useBatchBackExit: () => undefined,
}));

// 行菜单已统一到 PopoverMenu（真实组件渲染）：入口 testID 仍是 `provider-menu-<id>`，卡片是 `provider-menu-content-<id>`，按项文案「删除」驱动。

jest.mock('@/ui/toast/toast-context', () => ({
    useToast: () => ({showToast: jest.fn()}),
}));

interface FakeSaved {
    id: string;
    providerId: string;
}

/** 忠实模拟级联的假 runtime：delete 真的抹掉该 provider 名下的模型行。 */
function makeFakeRuntime() {
    const savedModels = new Map<string, FakeSaved>([
        ['M1', {id: 'M1', providerId: 'P1'}],
    ]);
    const state = {
        currentProviderId: 'P1' as string | undefined,
        currentModelId: 'M1' as string | undefined,
    };
    const callOrder: string[] = [];
    const runtime = {
        providerService: {
            queryAll: jest.fn(async () =>
                Result.ok([
                    {id: 'P1', displayName: '网关甲', protocol: 'openai', apiKeyStatus: 'set'},
                ]),
            ),
            deleteById: jest.fn(async (providerId: string) => {
                callOrder.push('providerService.deleteById');
                for (const [id, m] of [...savedModels]) {
                    if (m.providerId === providerId) {
                        savedModels.delete(id);
                    }
                }
                return {ok: true as const, value: undefined};
            }),
        },
        modelService: {
            queryByParams: jest.fn(async () => Result.ok([])),
            queryById: jest.fn(async (id: string) => {
                callOrder.push('queryById');
                return {ok: true as const, value: savedModels.get(id) ?? null};
            }),
        },
        state: {
            getCurrentProviderId: jest.fn(async () => ({
                ok: true as const,
                value: state.currentProviderId,
            })),
            getCurrentModelId: jest.fn(async () => ({
                ok: true as const,
                value: state.currentModelId,
            })),
            resetCurrentProviderId: jest.fn(async () => {
                callOrder.push('resetCurrentProviderId');
                state.currentProviderId = undefined;
                return {ok: true as const, value: undefined};
            }),
            resetCurrentModelId: jest.fn(async () => {
                callOrder.push('resetCurrentModelId');
                state.currentModelId = undefined;
                return {ok: true as const, value: undefined};
            }),
        },
    };
    return {runtime, state, callOrder};
}

function installFakeServices(runtime: ReturnType<typeof makeFakeRuntime>['runtime']): void {
    fakeServices('providerService', runtime.providerService);
    fakeServices('modelService', runtime.modelService);
    fakeServices('state', runtime.state);
}

let mockFake = makeFakeRuntime();

// 屏幕已切 registry 取件（Container.get('providers')）：测试按槽给替身（spec §10.1），读未填槽即抛；
// 旧 services holder mock 已随迁移删除（ProvidersScreen 全树只经登记表取件，不再读旧持有者）。
jest.mock('@/lib/container', () => ({
    Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));

import {ProvidersScreen} from '@/screens/providers/ProvidersScreen';
import {fakeServices} from '../test-utils/fake-services';
import {UiHost, openPopoverMenu, pressPopoverItem} from './helpers/ui-test-utils';

/** 冲干净 deleteProviderOne 里那一串 await（确认回填后的删除链不会被 act 等到）。 */
async function flushAsync() {
    await new Promise<void>(resolve => setTimeout(resolve, 0));
}

/** 渲染列表，走「行尾更多 → PopoverMenu 删除 → 确认弹窗（自动确认）」整条链。 */
async function openDeleteConfirm() {
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
        renderer = TestRenderer.create(<UiHost><ProvidersScreen /></UiHost>);
    });
    // 行 → 浮窗菜单「删除」 → 确认弹窗（替身自动回填「确认」）→ 删除链。
    const card = await openPopoverMenu(renderer.root, 'provider-menu-P1', 'provider-menu-content-P1');
    await act(async () => {
        pressPopoverItem(card, '删除');
        await flushAsync();
        await flushAsync();
    });
    return renderer;
}

describe('ProvidersScreen 删除服务商清理 currentModelId（CR-F04）', () => {
    beforeEach(() => {
        mockFake = makeFakeRuntime();
        installFakeServices(mockFake.runtime);
        mockAppConfirm.mockReset().mockResolvedValue('confirm');
    });

    afterEach(() => {
        mockAppConfirm.mockReset();
    });

    it('CR-F04: currentModelId 指向被删服务商的模型时，删除后必须清空', async () => {
        await openDeleteConfirm();

        expect(mockAppConfirm).toHaveBeenCalledTimes(1);
        expect(mockAppConfirm).toHaveBeenCalledWith(expect.objectContaining({title: '删除服务商', confirm: {label: '删除', danger: true}}));

        await act(async () => {
            await flushAsync();
        });

        expect(mockFake.runtime.providerService.deleteById).toHaveBeenCalledWith('P1');
        // currentModelId 指向已删模型 = 悬空指针，必须在删除成功后被清掉
        expect(mockFake.state.currentModelId).toBeUndefined();
        expect(mockFake.state.currentProviderId).toBeUndefined();

        // 顺序牙齿：归属判定必须发生在 delete 之前，否则 queryById 恒 null。
        expect(mockFake.callOrder.indexOf('queryById')).toBeGreaterThanOrEqual(0);
        expect(mockFake.callOrder.indexOf('queryById')).toBeLessThan(
            mockFake.callOrder.indexOf('providerService.deleteById'),
        );
        expect(mockFake.callOrder.indexOf('resetCurrentModelId')).toBeGreaterThan(
            mockFake.callOrder.indexOf('providerService.deleteById'),
        );
    });

    it('CR-F04: currentModelId 指向别家模型时不动它', async () => {
        // 反向对照：归属判定跑到了，但归属不匹配 ⇒ 不许误清别人的当前模型
        mockFake = makeFakeRuntime();
        // 换了新假件实例要重新指槽：屏幕经 fakeGet 读的是槽里那一份，不指槽就还落在 beforeEach 的旧实例上。
        installFakeServices(mockFake.runtime);
        mockFake.state.currentModelId = 'M1';
        mockFake.runtime.modelService.queryById = jest.fn(async () => ({
            ok: true as const,
            value: {id: 'M1', providerId: 'P-OTHER'},
        })) as never;

        await openDeleteConfirm();

        expect(mockFake.state.currentModelId).toBe('M1');
        expect(mockFake.runtime.state.resetCurrentModelId).not.toHaveBeenCalled();
    });
});