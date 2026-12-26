/**
 * ModelSamplingScreen：每个字段独立提交（改上下文只调一次 updateSettings 且 patch 只含 contextWindowTokens）；
 * 名称留空被拒；厂商 ID 是模型卡里的禁用行（有 vendorModelId 才渲染）；生成参数组状态默认「协议默认」、
 * 保存过显式参数后「已自定义」；采样开关打开时写协议默认值、步进器加号提交带显式值的 sampling.params，
 * 跨行连拨按目标值合并且排队落盘；恢复默认行只在采样打开时出现，重置上下文并关采样；页面没有保存按钮。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {Button as PaperButton} from 'react-native-paper';
// 输入弹窗（ui/dialog）里的输入框是 RN TextInput，不再是 paper 的。
import {TextInput as DialogInput} from 'react-native';
import {Result} from '@novel-master/core/common';

jest.mock('@/ui/theme/ThemeContext', () => {
    const {Tokens} = jest.requireActual('@/ui/theme/tokens') as typeof import('@/ui/theme/tokens');
    return {useTheme: () => ({tokens: Tokens.forMode('light')})};
});
jest.mock('react-native-safe-area-context', () => ({...jest.requireActual('react-native-safe-area-context') as typeof import('react-native-safe-area-context'), useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));

const mockGoBack = jest.fn();
jest.mock('@react-navigation/native', () => ({useFocusEffect: (cb: () => void | (() => void)) => require('react').useEffect(cb, [cb]), useNavigation: () => ({goBack: mockGoBack}), useRoute: () => ({params: {savedModelId: 'm1'}}), useIsFocused: () => true}));

type HeaderActionElement = React.ReactElement<{onPress: () => void; accessibilityLabel?: string}>;
/** 顶栏覆盖的写入序列：取最后一个非 undefined 的 action 就是当前顶栏动作。 */
const mockHeaderOverrides: Array<{action?: HeaderActionElement} | undefined> = [];
jest.mock('@/components/context/HeaderContext', () => ({useStackOverrideSetter: () => (override?: {action?: HeaderActionElement}) => mockHeaderOverrides.push(override)}));
const mockConfirm = jest.fn<(request: {message?: string}) => Promise<string>>();
jest.mock('@/lib/app-confirm', () => ({AppConfirm: {confirm: (request: {message?: string}) => mockConfirm(request)}}));

const currentHeaderAction = () => mockHeaderOverrides.filter(entry => entry != null).at(-1)?.action;
const savedModel = {id: 'm1', providerId: 'p1', modelName: 'gpt-4o', vendorModelId: 'vendor-gpt-4o', enabled: true, settings: {internal: {contextWindowTokens: 128000}, generation: {thinkingLevel: 'off', sampling: {enabled: false}}}};
/** 自定义采样已打开并保存过显式参数的记录（生成参数组「已自定义」、恢复默认行出现的形态）。 */
const customSamplingModel = {...savedModel, settings: {...savedModel.settings, generation: {...savedModel.settings.generation, sampling: {enabled: true, params: {protocol: 'openai', openai: {temperature: 1, top_p: 1, max_tokens: 16000}}}}}};
type UpdateSettingsPatch = {sampling: {enabled: boolean; params: {protocol: string; openai: {temperature: number; top_p: number; max_tokens: number}}}};
type UpdateByParamsInput = {savedModelId: string; settings?: {contextWindowTokens?: number; sampling?: UpdateSettingsPatch['sampling']}; resetContextWindow?: boolean; modelName?: string};
const mockGetSavedById = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockProviderGet = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockUpdateByParams = jest.fn<(input: UpdateByParamsInput) => Promise<unknown>>();
const mockDeleteSaved = jest.fn<(...args: unknown[]) => Promise<unknown>>();

// 页面已切 registry 取件（Container.get('providers')）：测试按槽给替身（spec §10.1），读未填槽即抛。
jest.mock('@/lib/container', () => ({Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)}}));
fakeServices('modelService', {queryById: mockGetSavedById, updateByParams: mockUpdateByParams, deleteById: mockDeleteSaved});
fakeServices('providerService', {queryById: mockProviderGet});
jest.mock('@/ui/toast/toast-context', () => ({useToast: () => ({showToast: mockShowToast})}));
const mockShowToast = jest.fn();

import {ModelSamplingScreen} from '@/screens/models/ModelSamplingScreen';
import {fakeServices} from '../test-utils/fake-services';
import {treeText, UiHost} from './helpers/ui-test-utils';

async function press(renderer: TestRenderer.ReactTestRenderer, testID: string) {
    await act(async () => {
        renderer.root.findAll(node => node.props.testID === testID && typeof node.props.onPress === 'function')[0].props.onPress();
    });
}

/** 某个 testID 节点下的全部展示文本。 */
const findText = (root: TestRenderer.ReactTestInstance, testID: string): string => treeText(root.findAll(node => node.props.testID === testID)[0]);

/** 点一次步进器（按下 + 抬起）。 */
async function tapStepper(renderer: TestRenderer.ReactTestRenderer, testID: string) {
    await act(async () => {
        const button = renderer.root.findByProps({testID});
        button.props.onPressIn();
        button.props.onPressOut();
    });
}

async function renderScreen() {
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
        renderer = TestRenderer.create(<UiHost><ModelSamplingScreen /></UiHost>);
    });
    return renderer;
}

describe('ModelSamplingScreen', () => {
    beforeEach(() => {
        mockGoBack.mockClear();
        mockShowToast.mockClear();
        mockHeaderOverrides.length = 0;
        mockConfirm.mockReset().mockResolvedValue('cancel');
        mockDeleteSaved.mockReset().mockResolvedValue(Result.ok(undefined));
        mockGetSavedById.mockReset().mockResolvedValue(Result.ok(savedModel));
        mockProviderGet.mockReset().mockResolvedValue(Result.ok({id: 'p1', displayName: '网关', protocol: 'openai'}));
        mockUpdateByParams.mockReset().mockResolvedValue(Result.ok(savedModel));
    });

    it('① 改上下文只调一次 updateSettings，且 patch 只含 contextWindowTokens', async () => {
        const renderer = await renderScreen();
        await press(renderer, 'model-sampling-context');
        await act(async () => {
            renderer.root.findAllByType(DialogInput)[0].props.onChangeText('90000');
        });
        await act(async () => {
            renderer.root.findAllByType(PaperButton).find(node => treeText(node) === '确定')?.props.onPress?.();
        });
        expect(mockUpdateByParams).toHaveBeenCalledTimes(1);
        expect(mockUpdateByParams).toHaveBeenCalledWith({savedModelId: 'm1', settings: {contextWindowTokens: 90000}});
        expect(mockGoBack).not.toHaveBeenCalled();
    });

    it('①c 「计数方式」行已随 tokenCounterMode 删除，内部预算组只剩上下文上限行', async () => {
        const renderer = await renderScreen();
        expect(renderer.root.findAll(node => node.props.testID === 'model-sampling-counter')).toHaveLength(0);
        expect(findText(renderer.root, 'model-sampling-budget')).toContain('上下文上限');
    });

    it('①b 上下文填 0 被行内校验拒绝', async () => {
        const renderer = await renderScreen();
        await press(renderer, 'model-sampling-context');
        await act(async () => {
            renderer.root.findAllByType(DialogInput)[0].props.onChangeText('0');
        });
        expect(renderer.root.findAllByType(PaperButton).find(node => treeText(node) === '确定')?.props.disabled).toBe(true);
        expect(mockUpdateByParams).not.toHaveBeenCalled();
    });

    it('② 名称留空被拒：留空时「确定」不可点、不调 editName', async () => {
        const renderer = await renderScreen();
        await press(renderer, 'model-sampling-name');
        await act(async () => {
            renderer.root.findAllByType(DialogInput)[0].props.onChangeText('   ');
        });
        expect(renderer.root.findAllByType(PaperButton).find(node => treeText(node) === '确定')?.props.disabled).toBe(true);
        expect(mockUpdateByParams).not.toHaveBeenCalled();
    });

    it('②b 名称改成新值后 editName 收到 trim 后的名字，不 goBack', async () => {
        const renderer = await renderScreen();
        await press(renderer, 'model-sampling-name');
        await act(async () => {
            renderer.root.findAllByType(DialogInput)[0].props.onChangeText(' 快速模型 ');
        });
        await act(async () => {
            renderer.root.findAllByType(PaperButton).find(node => treeText(node) === '确定')?.props.onPress?.();
        });
        expect(mockUpdateByParams).toHaveBeenCalledWith({savedModelId: 'm1', modelName: '快速模型'});
        expect(mockGoBack).not.toHaveBeenCalled();
    });

    /** 让 updateSettings 把采样 patch 并进返回的记录：步进器以服务端返回值为准，否则打开开关后界面仍是关闭态。 */
    function echoSampling() {
        mockUpdateByParams.mockImplementation(async (input: UpdateByParamsInput) => Result.ok({...savedModel, settings: {...savedModel.settings, generation: {...savedModel.settings.generation, sampling: input.settings?.sampling ?? savedModel.settings.generation.sampling}}}));
    }

    it('③ 采样关闭时步进器禁用、点不出提交；打开开关把协议默认值整体写成显式值', async () => {
        echoSampling();
        const renderer = await renderScreen();
        // 步进器按钮仍在（置灰不收触摸）：禁用态下直接调按下也提交不出去。
        await tapStepper(renderer, 'model-sampling-max-output-stepper-inc');
        expect(mockUpdateByParams).not.toHaveBeenCalled();
        await press(renderer, 'model-sampling-custom-enabled');
        expect(mockUpdateByParams).toHaveBeenCalledTimes(1);
        const {params} = mockUpdateByParams.mock.calls[0][0].settings!.sampling!;
        expect(params.protocol).toBe('openai');
        expect(params.openai.max_tokens).toBe(64000);
        // 打开后步进器可用：加号在默认值上 +1024，且带上开关写入的其余默认字段。
        await tapStepper(renderer, 'model-sampling-max-output-stepper-inc');
        expect(mockUpdateByParams).toHaveBeenLastCalledWith({savedModelId: 'm1', settings: {sampling: {enabled: true, params: {...params, openai: {...params.openai, max_tokens: 65024}}}}});
    });

    it('③b 温度加号按 0.1 一位小数提交（默认 1 → 1.1）', async () => {
        echoSampling();
        const renderer = await renderScreen();
        await press(renderer, 'model-sampling-custom-enabled');
        await tapStepper(renderer, 'model-sampling-temperature-stepper-inc');
        const {params} = mockUpdateByParams.mock.calls[0][0].settings!.sampling!;
        expect(mockUpdateByParams).toHaveBeenLastCalledWith({savedModelId: 'm1', settings: {sampling: {enabled: true, params: {...params, openai: {...params.openai, temperature: 1.1}}}}});
    });

    it('③c 关掉开关写 enabled:false；关掉采样不必经过恢复默认（上下文窗口不动）', async () => {
        echoSampling();
        const renderer = await renderScreen();
        await press(renderer, 'model-sampling-custom-enabled');
        await press(renderer, 'model-sampling-custom-enabled');
        expect(mockUpdateByParams).toHaveBeenLastCalledWith({savedModelId: 'm1', settings: {sampling: {enabled: false}}});
        expect(mockUpdateByParams.mock.calls.some(call => call[0].resetContextWindow === true)).toBe(false);
    });

    it('③d 温度写入未返回时再拨最大输出：后一次提交以目标值为底合并，两次写入排队不并发', async () => {
        echoSampling();
        const renderer = await renderScreen();
        await press(renderer, 'model-sampling-custom-enabled');
        mockUpdateByParams.mockClear();
        let release!: () => void;
        const first = new Promise<void>(resolve => {
            release = resolve;
        });
        const defaults = {protocol: 'openai', openai: {temperature: 1, top_p: 1, max_tokens: 64000}};
        let calls = 0;
        let inFlight = 0;
        let maxInFlight = 0;
        mockUpdateByParams.mockImplementation(async (input: UpdateByParamsInput) => {
            calls += 1;
            inFlight += 1;
            maxInFlight = Math.max(maxInFlight, inFlight);
            if (calls === 1) {
                await first;
            }
            inFlight -= 1;
            return Result.ok({...savedModel, settings: {...savedModel.settings, generation: {...savedModel.settings.generation, sampling: input.settings?.sampling ?? savedModel.settings.generation.sampling}}});
        });
        // 第一行（温度）的写入被挂起时拨第二行（最大输出）：第二行的界面值立即更新（不阻塞），
        // 但落盘排在第一行后面，此刻服务层只收到第一笔。
        await tapStepper(renderer, 'model-sampling-temperature-stepper-inc');
        await tapStepper(renderer, 'model-sampling-max-output-stepper-inc');
        expect(findText(renderer.root, 'model-sampling-max-output')).toContain('65024');
        expect(mockUpdateByParams.mock.calls.length).toBe(1);
        expect(maxInFlight).toBe(1);
        await act(async () => {
            release();
            for (let i = 0; i < 10; i++) {
                await Promise.resolve();
            }
        });
        expect(mockUpdateByParams.mock.calls.length).toBe(2);
        expect(maxInFlight).toBe(1);
        const patches = mockUpdateByParams.mock.calls.map(call => call[0].settings?.sampling?.params);
        expect(patches[0]).toEqual({...defaults, openai: {...defaults.openai, temperature: 1.1}});
        expect(patches[1]).toEqual({...defaults, openai: {...defaults.openai, temperature: 1.1, max_tokens: 65024}});
    });

    it('④ 恢复默认只在自定义采样打开时出现，调 resetContextWindowToDefault 并关采样', async () => {
        // 采样关着：恢复默认行不渲染。
        const closed = await renderScreen();
        expect(closed.root.findAll(node => node.props.testID === 'model-sampling-reset')).toHaveLength(0);
        mockGetSavedById.mockReset().mockResolvedValue(Result.ok(customSamplingModel));
        const renderer = await renderScreen();
        await press(renderer, 'model-sampling-reset');
        expect(mockUpdateByParams).toHaveBeenNthCalledWith(1, {savedModelId: 'm1', resetContextWindow: true});
        expect(mockUpdateByParams).toHaveBeenNthCalledWith(2, {savedModelId: 'm1', settings: {sampling: {enabled: false}}});
    });

    it('⑥ 生成参数组状态小字：默认「协议默认」，保存过自定义采样参数后「已自定义」', async () => {
        const renderer = await renderScreen();
        expect(findText(renderer.root, 'model-sampling-generation-header')).toContain('协议默认');
        expect(findText(renderer.root, 'model-sampling-generation-header')).not.toContain('已自定义');
        echoSampling();
        // 打开开关（写协议默认值整体为显式参数）后状态翻成「已自定义」。
        await press(renderer, 'model-sampling-custom-enabled');
        expect(findText(renderer.root, 'model-sampling-generation-header')).toContain('已自定义');
    });

    it('⑦ 厂商 ID 是模型卡里的禁用行：整行不可点；没有 vendorModelId 时不渲染', async () => {
        const renderer = await renderScreen();
        const vendorRow = renderer.root.findByProps({testID: 'model-sampling-vendor-id'});
        expect(treeText(vendorRow)).toContain('vendor-gpt-4o');
        expect(vendorRow.props.onPress).toBeUndefined();
        // 名称行不再带厂商 ID 小字。
        expect(treeText(renderer.root.findByProps({testID: 'model-sampling-name'}))).not.toContain('vendor-gpt-4o');
        mockGetSavedById.mockReset().mockResolvedValue(Result.ok({...savedModel, vendorModelId: ''}));
        const bare = await renderScreen();
        expect(bare.root.findAll(node => node.props.testID === 'model-sampling-vendor-id')).toHaveLength(0);
    });

    it('⑤ 页面没有保存按钮（底部动作栏不渲染）', async () => {
        const renderer = await renderScreen();
        expect(renderer.root.findAll(node => typeof node.props.testID === 'string' && node.props.testID.endsWith('-primary'))).toHaveLength(0);
        expect(renderer.root.findAllByType(PaperButton).filter(node => treeText(node) === '保存')).toHaveLength(0);
    });

    it('⑤b 已关闭的模型：模型组头右侧带「已关闭」状态小字；启用的模型没有', async () => {
        const renderer = await renderScreen();
        expect(findText(renderer.root, 'model-sampling-model-header')).not.toContain('已关闭');

        mockGetSavedById.mockReset().mockResolvedValue(Result.ok({...savedModel, enabled: false}));
        const closed = await renderScreen();
        expect(findText(closed.root, 'model-sampling-model-header')).toContain('已关闭');
    });

    it('⑥ 顶栏带「删除」：确认后调 delete(m1) 并退回上一页；取消不删不退', async () => {
        const renderer = await renderScreen();
        const deleteButton = currentHeaderAction();
        expect(deleteButton).toBeTruthy();

        await act(async () => {
            deleteButton!.props.onPress();
        });
        expect(mockConfirm).toHaveBeenCalledTimes(1);
        expect(mockConfirm.mock.calls[0][0].message).toContain('gpt-4o');
        expect(deleteButton!.props.accessibilityLabel).toBe('删除');
        expect(mockDeleteSaved).not.toHaveBeenCalled();
        expect(mockGoBack).not.toHaveBeenCalled();

        mockConfirm.mockResolvedValue('confirm');
        await act(async () => {
            deleteButton!.props.onPress();
        });
        expect(mockDeleteSaved).toHaveBeenCalledTimes(1);
        expect(mockDeleteSaved.mock.calls[0][0]).toBe('m1');
        expect(mockGoBack).toHaveBeenCalledTimes(1);
    });

    it('⑥b 删除失败：留在本页并弹错误提示；记录没读到时顶栏没有删除按钮', async () => {
        mockDeleteSaved.mockResolvedValue(Result.err(new Error('db locked')));
        const renderer = await renderScreen();
        mockConfirm.mockResolvedValue('confirm');
        await act(async () => {
            currentHeaderAction()!.props.onPress();
        });
        expect(mockGoBack).not.toHaveBeenCalled();
        expect(mockShowToast).toHaveBeenCalledWith(expect.stringContaining('删除失败'), {kind: 'error'});

        mockGetSavedById.mockReset().mockResolvedValue(new Promise(() => undefined));
        await renderScreen();
        expect(currentHeaderAction()).toBeUndefined();
    });
});
