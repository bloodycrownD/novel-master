/**
 * ModelSamplingScreen：每个字段独立提交（改上下文只调一次 updateSettings 且 patch 只含 contextWindowTokens）；
 * 名称留空被拒；采样开关打开时写协议默认值、步进器加号提交带显式值的 sampling.params，跨行连拨按目标值合并且排队落盘；恢复默认重置上下文并关采样；页面没有保存按钮。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {Button as PaperButton} from 'react-native-paper';
// 输入弹窗（ui/dialog）里的输入框是 RN TextInput，不再是 paper 的。
import {TextInput as DialogInput} from 'react-native';
import {Result} from '@novel-master/core/errors';

jest.mock('@/ui/theme/ThemeContext', () => {
    const {Tokens} = jest.requireActual('@/ui/theme/tokens') as typeof import('@/ui/theme/tokens');
    return {useTheme: () => ({tokens: Tokens.forMode('light')})};
});
jest.mock('react-native-safe-area-context', () => ({...jest.requireActual('react-native-safe-area-context'), useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));

const mockGoBack = jest.fn();
jest.mock('@react-navigation/native', () => ({useNavigation: () => ({goBack: mockGoBack}), useRoute: () => ({params: {savedModelId: 'm1'}}), useIsFocused: () => true}));

const savedModel = {id: 'm1', providerId: 'p1', modelName: 'gpt-4o', vendorModelId: 'vendor-gpt-4o', settings: {internal: {contextWindowTokens: 128000, tokenCounterMode: 'auto'}, generation: {thinkingLevel: 'off', sampling: {enabled: false}}}};
const mockGetSavedById = jest.fn();
const mockProviderGet = jest.fn();
const mockEditSaved = jest.fn();
const mockUpdateSettings = jest.fn();
const mockReset = jest.fn();
const mockRuntime = {providers: {get: mockProviderGet}, providerModels: {getSavedById: mockGetSavedById, editSaved: mockEditSaved, updateSettings: mockUpdateSettings, resetContextWindowToDefault: mockReset}};

jest.mock('@/lib/service/services', () => ({Services: {get: () => ({providers: mockRuntime})}}));
jest.mock('@/shell/providers/ToastHost', () => ({useToast: () => ({showToast: mockShowToast})}));
jest.mock('@/ui/toast/toast-context', () => ({useToast: () => ({showToast: mockShowToast})}));
const mockShowToast = jest.fn();

import {ModelSamplingScreen} from '@/screens/stack/ModelSamplingScreen';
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
        mockGetSavedById.mockReset().mockResolvedValue(Result.ok(savedModel));
        mockProviderGet.mockReset().mockResolvedValue(Result.ok({id: 'p1', displayName: '网关', protocol: 'openai'}));
        mockEditSaved.mockReset().mockResolvedValue(Result.ok(savedModel));
        mockUpdateSettings.mockReset().mockResolvedValue(Result.ok(savedModel));
        mockReset.mockReset().mockResolvedValue(Result.ok(savedModel));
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
        expect(mockUpdateSettings).toHaveBeenCalledTimes(1);
        expect(mockUpdateSettings).toHaveBeenCalledWith('m1', {contextWindowTokens: 90000});
        expect(mockGoBack).not.toHaveBeenCalled();
    });

    it('①b 上下文填 0 被行内校验拒绝', async () => {
        const renderer = await renderScreen();
        await press(renderer, 'model-sampling-context');
        await act(async () => {
            renderer.root.findAllByType(DialogInput)[0].props.onChangeText('0');
        });
        expect(renderer.root.findAllByType(PaperButton).find(node => treeText(node) === '确定')?.props.disabled).toBe(true);
        expect(mockUpdateSettings).not.toHaveBeenCalled();
    });

    it('② 名称留空被拒：名称行显示 vendor id，留空时「确定」不可点、不调 editSaved', async () => {
        const renderer = await renderScreen();
        expect(treeText(renderer.root.findByProps({testID: 'model-sampling-name'}))).toContain('vendor-gpt-4o');
        await press(renderer, 'model-sampling-name');
        await act(async () => {
            renderer.root.findAllByType(DialogInput)[0].props.onChangeText('   ');
        });
        expect(renderer.root.findAllByType(PaperButton).find(node => treeText(node) === '确定')?.props.disabled).toBe(true);
        expect(mockEditSaved).not.toHaveBeenCalled();
    });

    it('②b 名称改成新值后 editSaved 收到 trim 后的名字，不 goBack', async () => {
        const renderer = await renderScreen();
        await press(renderer, 'model-sampling-name');
        await act(async () => {
            renderer.root.findAllByType(DialogInput)[0].props.onChangeText(' 快速模型 ');
        });
        await act(async () => {
            renderer.root.findAllByType(PaperButton).find(node => treeText(node) === '确定')?.props.onPress?.();
        });
        expect(mockEditSaved).toHaveBeenCalledWith('m1', '快速模型');
        expect(mockGoBack).not.toHaveBeenCalled();
    });

    /** 让 updateSettings 把采样 patch 并进返回的记录：步进器以服务端返回值为准，否则打开开关后界面仍是关闭态。 */
    function echoSampling() {
        mockUpdateSettings.mockImplementation(async (_id: string, patch: {sampling?: {enabled: boolean; params?: unknown}}) => Result.ok({...savedModel, settings: {...savedModel.settings, generation: {...savedModel.settings.generation, sampling: patch.sampling ?? savedModel.settings.generation.sampling}}}));
    }

    it('③ 采样关闭时步进器禁用、点不出提交；打开开关把协议默认值整体写成显式值', async () => {
        echoSampling();
        const renderer = await renderScreen();
        // 步进器按钮仍在（置灰不收触摸）：禁用态下直接调按下也提交不出去。
        await tapStepper(renderer, 'model-sampling-max-output-stepper-inc');
        expect(mockUpdateSettings).not.toHaveBeenCalled();
        await press(renderer, 'model-sampling-custom-enabled');
        expect(mockUpdateSettings).toHaveBeenCalledTimes(1);
        const {params} = mockUpdateSettings.mock.calls[0][1].sampling;
        expect(params.protocol).toBe('openai');
        expect(params.openai.max_tokens).toBe(16000);
        // 打开后步进器可用：加号在默认值上 +1024，且带上开关写入的其余默认字段。
        await tapStepper(renderer, 'model-sampling-max-output-stepper-inc');
        expect(mockUpdateSettings).toHaveBeenLastCalledWith('m1', {sampling: {enabled: true, params: {...params, openai: {...params.openai, max_tokens: 17024}}}});
    });

    it('③b 温度加号按 0.1 一位小数提交（默认 1 → 1.1）', async () => {
        echoSampling();
        const renderer = await renderScreen();
        await press(renderer, 'model-sampling-custom-enabled');
        await tapStepper(renderer, 'model-sampling-temperature-stepper-inc');
        const {params} = mockUpdateSettings.mock.calls[0][1].sampling;
        expect(mockUpdateSettings).toHaveBeenLastCalledWith('m1', {sampling: {enabled: true, params: {...params, openai: {...params.openai, temperature: 1.1}}}});
    });

    it('③c 关掉开关写 enabled:false；关掉采样不必经过恢复默认（上下文窗口不动）', async () => {
        echoSampling();
        const renderer = await renderScreen();
        await press(renderer, 'model-sampling-custom-enabled');
        await press(renderer, 'model-sampling-custom-enabled');
        expect(mockUpdateSettings).toHaveBeenLastCalledWith('m1', {sampling: {enabled: false}});
        expect(mockReset).not.toHaveBeenCalled();
    });

    it('③d 温度写入未返回时再拨最大输出：后一次提交以目标值为底合并，两次写入排队不并发', async () => {
        echoSampling();
        const renderer = await renderScreen();
        await press(renderer, 'model-sampling-custom-enabled');
        mockUpdateSettings.mockClear();
        let release!: () => void;
        const first = new Promise<void>(resolve => {
            release = resolve;
        });
        const defaults = {protocol: 'openai', openai: {temperature: 1, top_p: 1, max_tokens: 16000}};
        let calls = 0;
        let inFlight = 0;
        let maxInFlight = 0;
        mockUpdateSettings.mockImplementation(async (_id: string, patch: {sampling?: {enabled: boolean; params?: unknown}}) => {
            calls += 1;
            inFlight += 1;
            maxInFlight = Math.max(maxInFlight, inFlight);
            if (calls === 1) {
                await first;
            }
            inFlight -= 1;
            return Result.ok({...savedModel, settings: {...savedModel.settings, generation: {...savedModel.settings.generation, sampling: patch.sampling ?? savedModel.settings.generation.sampling}}});
        });
        // 第一行（温度）的写入被挂起时拨第二行（最大输出）：第二行的界面值立即更新（不阻塞），
        // 但落盘排在第一行后面，此刻服务层只收到第一笔。
        await tapStepper(renderer, 'model-sampling-temperature-stepper-inc');
        await tapStepper(renderer, 'model-sampling-max-output-stepper-inc');
        expect(findText(renderer.root, 'model-sampling-max-output')).toContain('17024');
        expect(mockUpdateSettings.mock.calls.length).toBe(1);
        expect(maxInFlight).toBe(1);
        await act(async () => {
            release();
            for (let i = 0; i < 10; i++) {
                await Promise.resolve();
            }
        });
        expect(mockUpdateSettings.mock.calls.length).toBe(2);
        expect(maxInFlight).toBe(1);
        const patches = mockUpdateSettings.mock.calls.map(call => call[1].sampling?.params);
        expect(patches[0]).toEqual({...defaults, openai: {...defaults.openai, temperature: 1.1}});
        expect(patches[1]).toEqual({...defaults, openai: {...defaults.openai, temperature: 1.1, max_tokens: 17024}});
    });

    it('④ 恢复默认调 resetContextWindowToDefault 并关采样', async () => {
        const renderer = await renderScreen();
        await press(renderer, 'model-sampling-reset');
        expect(mockReset).toHaveBeenCalledWith('m1');
        expect(mockUpdateSettings).toHaveBeenCalledWith('m1', {sampling: {enabled: false}});
    });

    it('⑤ 页面没有保存按钮（底部动作栏不渲染）', async () => {
        const renderer = await renderScreen();
        expect(renderer.root.findAll(node => typeof node.props.testID === 'string' && node.props.testID.endsWith('-primary'))).toHaveLength(0);
        expect(renderer.root.findAllByType(PaperButton).filter(node => treeText(node) === '保存')).toHaveLength(0);
    });
});
