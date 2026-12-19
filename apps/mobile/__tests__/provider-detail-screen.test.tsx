/**
 * ProviderDetailScreen 行为：页签切换；配置页签每行确定即只提交自己的字段（名称 / Headers），
 * 非法 JSON 被行内校验拦下；内置服务商的协议分段禁用；模型页签的拉取 / 新建入口打开对应弹层。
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

const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({
    useFocusEffect: (cb: () => void | (() => void)) => {
        require('react').useEffect(cb, []);
    },
    useIsFocused: () => true,
    useNavigation: () => ({navigate: mockNavigate, goBack: jest.fn()}),
    useRoute: () => ({params: {providerId: 'p1'}}),
}));

const mockSetStackOverride = jest.fn();
jest.mock('@/components/context/HeaderContext', () => ({useStackOverrideSetter: () => mockSetStackOverride}));
jest.mock('@/lib/hooks/common/useBatchBackExit', () => ({useBatchBackExit: jest.fn()}));
jest.mock('@/lib/hooks/common/useDismissOverlaysOnBlur', () => ({useDismissOverlaysOnBlur: (_dismiss: () => void) => undefined}));

const provider = {id: 'p1', displayName: '网关', protocol: 'openai', baseUrl: 'https://api.example.com/v1', headers: {}, bodyParams: {}, isBuiltin: false};
const savedModel = {id: 'm1', providerId: 'p1', modelName: 'gpt-4o', vendorModelId: 'gpt-4o', enabled: true, settings: {internal: {contextWindowTokens: 128000, tokenCounterMode: 'auto'}, generation: {thinkingLevel: 'off', sampling: {enabled: false}}}};
const mockGet = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockList = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockSavedList = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockEdit = jest.fn<(patch: Record<string, unknown>) => Promise<unknown>>();
const mockSave = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockSetEnabled = jest.fn<(input: Record<string, unknown>) => Promise<unknown>>();
const mockDeleteSaved = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockApiKey = jest.fn<(...args: unknown[]) => Promise<unknown>>();

// 屏幕已切 registry 取件（Container.get('providers')）：测试按槽给替身（spec §10.1），读未填槽即抛；旧 services holder mock 随 C4 删除。
jest.mock('@/lib/container', () => ({Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)}}));
fakeServices('providerService', {queryById: mockGet, queryAll: mockList, update: mockEdit, queryApiKeyByProviderId: mockApiKey});
fakeServices('modelService', {queryByParams: mockSavedList, insert: mockSave, updateByParams: mockSetEnabled, deleteById: mockDeleteSaved});
jest.mock('@/ui/toast/toast-context', () => ({useToast: () => ({showToast: mockShowToast})}));
const mockShowToast = jest.fn();

// 自定义模型 / 重命名走真实弹窗组件（FormInputDialog / TextPromptModal）；行菜单是真实 PopoverMenu。

import {ProviderDetailScreen} from '@/screens/providers/ProviderDetailScreen';
import {fakeServices} from '../test-utils/fake-services';
import {coreT} from '@/lib/utils/i18n/core';
import {treeText, UiHost} from './helpers/ui-test-utils';

function host(renderer: TestRenderer.ReactTestRenderer, testID: string) {
    return renderer.root.findAll(node => typeof node.type === 'string' && node.props.testID === testID)[0];
}

/** 分段开关的某一项（Pressable 复合实例，disabled 在它身上）。 */
function tab(renderer: TestRenderer.ReactTestRenderer, testID: string) {
    return renderer.root.findAll(node => node.props.testID === testID && 'onPress' in node.props)[0];
}

async function press(renderer: TestRenderer.ReactTestRenderer, testID: string) {
    await act(async () => {
        renderer.root.findAll(node => node.props.testID === testID && typeof node.props.onPress === 'function')[0].props.onPress();
    });
}

/** 点某一行弹出输入框，输入文本后点「确定」。 */
async function editRow(renderer: TestRenderer.ReactTestRenderer, rowTestID: string, text: string) {
    await press(renderer, rowTestID);
    await act(async () => {
        renderer.root.findAllByType(DialogInput)[0].props.onChangeText(text);
    });
    await act(async () => {
        renderer.root.findAllByType(PaperButton).find(node => treeText(node) === '确定')?.props.onPress?.();
    });
}

async function renderScreen() {
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
        renderer = TestRenderer.create(<UiHost><ProviderDetailScreen /></UiHost>);
    });
    return renderer;
}

describe('ProviderDetailScreen', () => {
    beforeEach(() => {
        mockNavigate.mockClear();
        mockShowToast.mockClear();
        mockSetStackOverride.mockClear();
        mockGet.mockReset().mockResolvedValue(Result.ok(provider));
        mockList.mockReset().mockResolvedValue(Result.ok([{...provider, apiKeyStatus: 'set'}]));
        mockSavedList.mockReset().mockResolvedValue(Result.ok([savedModel]));
        mockEdit.mockReset().mockImplementation(async (patch: Record<string, unknown>) => {
            const updated = {...provider, ...patch};
            mockGet.mockResolvedValue(Result.ok(updated));
            mockList.mockResolvedValue(Result.ok([{...updated, apiKeyStatus: 'set'}]));
            return Result.ok(1);
        });
        mockSave.mockReset().mockResolvedValue(Result.ok(savedModel));
        mockDeleteSaved.mockReset().mockResolvedValue(Result.ok(undefined));
        mockApiKey.mockReset().mockResolvedValue(Result.ok(null));
        mockSetEnabled.mockReset().mockImplementation(async (input: Record<string, unknown>) => Result.ok({...savedModel, enabled: input.enabled as boolean}));
    });

    it('⓪ 页签是一张悬浮卡片：钉在滚动区顶部的悬浮层里、不在随内容滚动的分组容器里（内容从它底下穿过）', async () => {
        const renderer = await renderScreen();
        const overlay = renderer.root.findAll(n => n.props && n.props.testID === 'provider-detail-top-overlay');
        expect(overlay.length).toBeGreaterThan(0);
        expect(overlay[0].findAll(n => n.props && n.props.testID === 'provider-detail-tabs').length).toBeGreaterThan(0);
        const groups = renderer.root.findAll(n => n.props && n.props.testID === 'provider-detail-groups')[0];
        expect(groups.findAll(n => n.props && n.props.testID === 'provider-detail-tabs')).toHaveLength(0);
    });

    it('① 默认在配置页签；切到模型页签后表单消失、模型行出现', async () => {
        const renderer = await renderScreen();
        expect(host(renderer, 'provider-form-name')).toBeDefined();
        expect(host(renderer, 'provider-model-row-m1')).toBeUndefined();
        expect(host(renderer, 'provider-detail-tab-config')).toBeDefined();

        await press(renderer, 'provider-detail-tab-models');
        expect(host(renderer, 'provider-form-name')).toBeUndefined();
        expect(treeText(host(renderer, 'provider-model-row-m1'))).toContain('gpt-4o');

        await press(renderer, 'provider-detail-tab-config');
        expect(host(renderer, 'provider-form-name')).toBeDefined();
    });

    it('② 点「名称」行确定后 providers.edit 只收到 {displayName}，栈顶标题跟着改', async () => {
        const renderer = await renderScreen();
        await editRow(renderer, 'provider-form-name', '新名称');
        expect(mockEdit).toHaveBeenCalledTimes(1);
        expect(mockEdit).toHaveBeenCalledWith({id: 'p1', displayName: '新名称'});
        // BatchMode 的普通态覆盖只带标题：与页面同底色（blendWithPage）、配置页签没有动作位、未进多选（无 onBack 键）
        expect(mockSetStackOverride).toHaveBeenLastCalledWith({title: '新名称', action: undefined, blendWithPage: true});
    });

    it('③ 「请求头」「自定义参数」两行跳独立的键值列表页（带 providerId），不再有 JSON 编辑入口', async () => {
        const renderer = await renderScreen();
        expect(host(renderer, 'provider-form-headers-editor')).toBeUndefined();
        await press(renderer, 'provider-form-headers');
        expect(mockNavigate).toHaveBeenCalledWith('ProviderHeaders', {providerId: 'p1'});
        await press(renderer, 'provider-form-body-params');
        expect(mockNavigate).toHaveBeenCalledWith('ProviderBodyParams', {providerId: 'p1'});
        expect(mockEdit).not.toHaveBeenCalled();
    });

    it('③b 名称留空时「确定」不可点，不调 edit', async () => {
        const renderer = await renderScreen();
        await press(renderer, 'provider-form-name');
        await act(async () => {
            renderer.root.findAllByType(DialogInput)[0].props.onChangeText('   ');
        });
        expect(renderer.root.findAllByType(PaperButton).find(node => treeText(node) === '确定')?.props.disabled).toBe(true);
        expect(mockEdit).not.toHaveBeenCalled();
    });

    it('④ 内置服务商的协议分段禁用', async () => {
        mockGet.mockResolvedValue(Result.ok({...provider, isBuiltin: true}));
        const renderer = await renderScreen();
        expect(tab(renderer, 'provider-form-protocol-segment-openai').props.disabled).toBe(true);
    });

    it('④b 非内置服务商的协议分段可点，点 anthropic 只提交 {protocol}', async () => {
        const renderer = await renderScreen();
        expect(tab(renderer, 'provider-form-protocol-segment-anthropic').props.disabled).toBe(false);
        await press(renderer, 'provider-form-protocol-segment-anthropic');
        expect(mockEdit).toHaveBeenCalledWith({id: 'p1', protocol: 'anthropic'});
    });

    it('⑤ 模型页签：没有「管理」按钮，顶栏只有一个「新建」；点开是浮窗菜单——远程拉取跳独立页面、自定义打开 FormInputDialog', async () => {
        const renderer = await renderScreen();
        expect(host(renderer, 'provider-models-manage')).toBeUndefined();
        expect(headerAction()).toBeUndefined();

        await press(renderer, 'provider-detail-tab-models');
        expect(mockSetStackOverride).toHaveBeenLastCalledWith(expect.objectContaining({blendWithPage: true}));
        expect(headerAction()!.props.visible).toBe(false);

        await act(async () => {
            headerActionEntry()!.props.onPress();
        });
        expect(headerAction()!.props.visible).toBe(true);
        const [remote, custom] = headerAction()!.props.items;

        // 远程拉取：不再开底部 sheet，跳独立二级页面（带 providerId）
        await act(async () => {
            remote.onPress();
        });
        expect(mockNavigate).toHaveBeenCalledWith('ProviderFetchModels', {providerId: 'p1'});

        // 自定义模型：FormInputDialog 两个字段（模型 ID 必填 + 名称可选），提交走 handleAdd
        await act(async () => {
            custom.onPress();
        });
        const inputs = renderer.root.findAllByType(DialogInput);
        expect(inputs).toHaveLength(2);
        await act(async () => {
            inputs[0].props.onChangeText('  glm-new  ');
        });
        await act(async () => {
            inputs[1].props.onChangeText(' 新名字 ');
        });
        const submit = () => renderer.root.findAllByProps({testID: 'provider-add-model-submit'})[0];
        expect(submit().props.disabled).toBe(false);
        await act(async () => {
            submit().props.onPress();
        });
        expect(mockSave).toHaveBeenCalledTimes(1);
        expect(mockSave).toHaveBeenCalledWith({providerId: 'p1', vendorModelId: 'glm-new', modelName: '新名字'});
        // 保存成功后弹窗关闭、toast 报成功
        expect(renderer.root.findAllByProps({testID: 'provider-add-model-submit'})).toHaveLength(0);
        expect(mockShowToast).toHaveBeenCalled();
    });

    it('⑤b 自定义模型：模型 ID 必填——空 ID 时确认不可点不提交；名称留空提交为 undefined', async () => {
        const renderer = await renderScreen();
        await press(renderer, 'provider-detail-tab-models');
        await act(async () => {
            headerActionEntry()!.props.onPress();
        });
        const [, custom] = headerAction()!.props.items;
        await act(async () => {
            custom.onPress();
        });
        // ID 没填：确认不可点（paper 禁用态不触发 onPress）
        expect(renderer.root.findAllByProps({testID: 'provider-add-model-submit'})[0].props.disabled).toBe(true);
        expect(mockSave).not.toHaveBeenCalled();
        // 只填 ID：可选名称留空 → save 第三参 undefined；空白 ID 仍拦
        const inputs = renderer.root.findAllByType(DialogInput);
        await act(async () => {
            inputs[0].props.onChangeText('   ');
        });
        expect(renderer.root.findAllByProps({testID: 'provider-add-model-submit'})[0].props.disabled).toBe(true);
        await act(async () => {
            inputs[0].props.onChangeText('glm-x');
        });
        const submit = renderer.root.findAllByProps({testID: 'provider-add-model-submit'})[0];
        expect(submit.props.disabled).toBe(false);
        await act(async () => {
            submit.props.onPress();
        });
        expect(mockSave).toHaveBeenCalledWith({providerId: 'p1', vendorModelId: 'glm-x', modelName: undefined});
    });

    it('⑥ 模型页签长按一行进入多选：顶栏标题换已选计数、返回键退出、动作位换全选开关、底部胶囊出删除', async () => {
        const renderer = await renderScreen();
        await press(renderer, 'provider-detail-tab-models');
        // 普通态：标题是服务商名、没有多选返回键、动作位是「新建」浮窗菜单。
        const normal = mockSetStackOverride.mock.calls.at(-1)![0] as {title?: string; onBack?: () => void};
        expect(normal.title).toBe('网关');
        expect(normal.onBack).toBeUndefined();
        expect(headerAction()!.props.visible).toBe(false);

        await act(async () => {
            renderer.root.findAll(node => node.props.testID === 'provider-model-row-m1' && typeof node.props.onLongPress === 'function')[0].props.onLongPress();
        });
        // 多选态：标题换成「已选 1 项」、返回键退出多选、动作位换成全选开关。
        const batching = mockSetStackOverride.mock.calls.at(-1)![0] as {title: string; onBack: () => void; action: React.ReactElement<{testID: string}>};
        expect(batching.title).toBe(coreT({key: 'ui.common.selected_count', params: {count: '1'}}));
        expect(typeof batching.onBack).toBe('function');
        expect(batching.action.props).toMatchObject({testID: 'provider-detail-batch-select-all'});
        // 底部胶囊：删除项可点（已勾上 1 行），accessibilityLabel 是删除文案。
        const deleteItem = renderer.root.findAll(node => node.props.testID === 'provider-detail-batch-delete' && typeof node.props.onPress === 'function')[0];
        expect(deleteItem.props.accessibilityLabel).toBe(coreT({key: 'ui.common.delete'}));
        expect(deleteItem.props.accessibilityState).toEqual({disabled: false});
        expect(renderer.root.findAll(node => node.props.testID === 'provider-model-row-m1-check' && node.props.status != null)[0].props.status).toBe('checked');
        expect(host(renderer, 'provider-model-menu-m1')).toBeUndefined();

        // 退出多选走顶栏返回键：标题回到服务商名、没有返回键、胶囊收起。
        await act(async () => {
            batching.onBack();
        });
        const exited = mockSetStackOverride.mock.calls.at(-1)![0] as {title?: string; onBack?: () => void};
        expect(exited.title).toBe('网关');
        expect(exited.onBack).toBeUndefined();
        expect(renderer.root.findAll(node => node.props.testID === 'provider-detail-batch-capsule')).toHaveLength(0);
    });

    it('⑦ 模型启用开关：拨动行尾开关调 setEnabled(m1, false)，成功后只翻本行状态、不重载列表', async () => {
        const renderer = await renderScreen();
        await press(renderer, 'provider-detail-tab-models');
        // 复合节点带 value、内层 Pressable 带 onPress（两者同 testID）。
        const sw = renderer.root.findByProps({testID: 'provider-model-row-m1-switch'});
        expect(sw.props.value).toBe(true);
        const pressable = renderer.root.findAll(node => node.props.testID === 'provider-model-row-m1-switch' && typeof node.props.onPress === 'function')[0];
        await act(async () => {
            pressable.props.onPress();
        });
        expect(mockSetEnabled).toHaveBeenCalledWith({savedModelId: 'm1', enabled: false});
        // 写库后只翻本行状态，不重载列表（不出现加载指示）。
        expect(sw.props.value).toBe(false);
        expect(mockSavedList).toHaveBeenCalledTimes(1);
    });

    it('⑦b 已关闭的模型：没有「已关闭」徽标，开关停在关位、可重新打开', async () => {
        mockSavedList.mockResolvedValue(Result.ok([{...savedModel, enabled: false}]));
        const renderer = await renderScreen();
        await press(renderer, 'provider-detail-tab-models');
        expect(treeText(host(renderer, 'provider-model-row-m1'))).not.toContain('已关闭');
        const sw = renderer.root.findByProps({testID: 'provider-model-row-m1-switch'});
        expect(sw.props.value).toBe(false);
        const pressable = renderer.root.findAll(node => node.props.testID === 'provider-model-row-m1-switch' && typeof node.props.onPress === 'function')[0];
        await act(async () => {
            pressable.props.onPress();
        });
        expect(mockSetEnabled).toHaveBeenCalledWith({savedModelId: 'm1', enabled: true});
        expect(sw.props.value).toBe(true);
    });

    it('⑦c 启用的模型没有「已关闭」徽标；多选态开关让位给 checkbox', async () => {
        const renderer = await renderScreen();
        await press(renderer, 'provider-detail-tab-models');
        expect(treeText(host(renderer, 'provider-model-row-m1'))).not.toContain('已关闭');

        await act(async () => {
            renderer.root.findAll(node => node.props.testID === 'provider-model-row-m1' && typeof node.props.onLongPress === 'function')[0].props.onLongPress();
        });
        expect(renderer.root.findAllByProps({testID: 'provider-model-row-m1-switch'})).toHaveLength(0);
        expect(renderer.root.findAllByProps({testID: 'provider-model-row-m1-check'}).length).toBeGreaterThan(0);
    });

    it('⑧ 模型行没有「更多」菜单：行尾只有启用开关（改名与单个删除在采样配置页）', async () => {
        const renderer = await renderScreen();
        await press(renderer, 'provider-detail-tab-models');
        expect(host(renderer, 'provider-model-menu-m1')).toBeUndefined();
        expect(renderer.root.findAll(node => node.props.accessibilityLabel === '更多')).toHaveLength(0);
        expect(renderer.root.findAllByProps({testID: 'provider-model-row-m1-switch'}).length).toBeGreaterThan(0);
    });
});

/** 栈顶覆盖里的动作位是调用方给的 React 元素（顶栏由它渲染）；模型页签下它是包着「新建」按钮的浮窗菜单。 */
type HeaderAction = {props: {visible: boolean; items: ReadonlyArray<{testID?: string; onPress: () => void}>; children: React.ReactElement<{onPress: () => void}>}};
function headerAction(): HeaderAction | undefined {
    const last = mockSetStackOverride.mock.calls.at(-1)?.[0] as {action?: HeaderAction} | undefined;
    return last?.action;
}

function headerActionEntry() {
    return headerAction()?.props.children;
}
