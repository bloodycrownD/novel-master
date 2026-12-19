/**
 * KeyValueListScreen（服务商「请求头 / 自定义参数」键值列表页，风格稿 provider-editors 屏 2-5）：
 * 一卡两行渲染、新建空卡命名落盘、改名 / 改值经弹窗保存、值的类型判断规则、JSON 写坏标红、
 * 长按进多选（顶栏换已选数、箭头收起、没有勾选框）、选中描主题色边框、批量删除整表写回。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {TextInput as DialogInput} from 'react-native';
import {Button as PaperButton} from 'react-native-paper';
import {Result} from '@novel-master/core/common';
import type {AppConfirmChoice, AppConfirmRequest} from '@/lib/app-confirm';
import type {HeaderOverride} from '@/components/context/HeaderContext';

// 确认弹窗桥替身：批量删除用例里按「确认」自动收场（对齐旧 Alert 自动点删除钮的打法）。
const mockAppConfirm = jest.fn<(request: AppConfirmRequest) => Promise<AppConfirmChoice>>();
jest.mock('@/lib/app-confirm', () => ({AppConfirm: {confirm: (request: AppConfirmRequest) => mockAppConfirm(request)}}));

jest.mock('@/ui/theme/ThemeContext', () => {
    const {Tokens} = jest.requireActual('@/ui/theme/tokens') as typeof import('@/ui/theme/tokens');
    return {useTheme: () => ({tokens: Tokens.forMode('light')})};
});
jest.mock('react-native-safe-area-context', () => ({...jest.requireActual('react-native-safe-area-context') as typeof import('react-native-safe-area-context'), useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));

const mockSetStackOverride = jest.fn<(override: HeaderOverride | undefined) => void>();
jest.mock('@/components/context/HeaderContext', () => ({useStackOverrideSetter: () => mockSetStackOverride}));
jest.mock('@/lib/hooks/common/useBatchBackExit', () => ({useBatchBackExit: jest.fn()}));
jest.mock('@/lib/hooks/common/useDismissOverlaysOnBlur', () => ({useDismissOverlaysOnBlur: jest.fn()}));

const provider = {
    id: 'p1',
    displayName: '网关',
    protocol: 'openai',
    baseUrl: 'https://api.example.com/v1',
    headers: {Referer: 'https://novel-master.local', 'X-Title': 'nm'},
    bodyParams: {temperature: 0.7, thinking: {type: 'enabled'}, broken: '{oops'},
    isBuiltin: false,
};
const mockGet = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockEdit = jest.fn<(patch: Record<string, unknown>) => Promise<unknown>>();
/** 当前服务商记录：edit 按整表替换语义合并，get 返回最新（与 core 行为一致）。 */
let current = provider;
// 页面已切 registry 取件（Container.get('providers')）：测试按槽给替身（spec §10.1），读未填槽即抛。
jest.mock('@/lib/container', () => ({Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)}}));
fakeServices('providerService', {queryById: mockGet, update: mockEdit});

const mockShowToast = jest.fn();
jest.mock('@/ui/toast/toast-context', () => ({useToast: () => ({showToast: mockShowToast})}));

import {BODY_PARAMS_CODEC, HEADERS_TEXT_CODEC, KeyValueListScreen, type KeyValueListScreenProps} from '@/components/provider/KeyValueListScreen';
import {fakeServices} from '../test-utils/fake-services';
import {UI_TOKENS, treeText, UiHost} from './helpers/ui-test-utils';

const HEADERS_PROPS: KeyValueListScreenProps = {providerId: 'p1', title: '请求头', readEntries: p => p.headers, toPatch: next => ({headers: next as Record<string, string>}), codec: HEADERS_TEXT_CODEC, testIDPrefix: 'provider-headers'};
const BODY_PROPS: KeyValueListScreenProps = {providerId: 'p1', title: '自定义参数', readEntries: p => p.bodyParams ?? {}, toPatch: next => ({bodyParams: next}), codec: BODY_PARAMS_CODEC, testIDPrefix: 'provider-body-params'};

function host(renderer: TestRenderer.ReactTestRenderer, testID: string) {
    return renderer.root.findAll(node => typeof node.type === 'string' && node.props.testID === testID)[0];
}

async function press(renderer: TestRenderer.ReactTestRenderer, testID: string) {
    await act(async () => {
        renderer.root.findAll(node => node.props.testID === testID && typeof node.props.onPress === 'function')[0].props.onPress();
    });
}

async function typeAndConfirm(renderer: TestRenderer.ReactTestRenderer, text: string) {
    await act(async () => {
        renderer.root.findAllByType(DialogInput)[0].props.onChangeText(text);
    });
    await act(async () => {
        renderer.root.findAllByType(PaperButton).find(node => treeText(node) === '确定')?.props.onPress?.();
    });
}

/** 样式数组/单对象统一拍平（exp/unistyles 后行值样式是解析后的单对象）。 */
function flattenStyles(style: unknown): Record<string, unknown> {
    if (Array.isArray(style)) return Object.assign({}, ...style.map(flattenStyles));
    return (style ?? {}) as Record<string, unknown>;
}

/** 值行上的文本颜色（标红断言用）。 */
function rowValueColor(renderer: TestRenderer.ReactTestRenderer, rowTestID: string): string | undefined {
    const row = host(renderer, rowTestID);
    const value = row.findAll(node => typeof node.type === 'string' && node.props.style != null && treeText(node) !== '').find(node => flattenStyles(node.props.style).flex === 1);
    return flattenStyles(value?.props.style).color as string | undefined;
}

async function render(props: KeyValueListScreenProps) {
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
        renderer = TestRenderer.create(<UiHost><KeyValueListScreen {...props} /></UiHost>);
    });
    return renderer;
}

describe('键值判型规则（入参 codec）', () => {
    it('请求头：值永远是文本，不判型不标红', () => {
        expect(HEADERS_TEXT_CODEC.parse(' {"a": 1} ')).toBe(' {"a": 1} ');
        expect(HEADERS_TEXT_CODEC.format('x')).toBe('x');
        expect(HEADERS_TEXT_CODEC.invalid('{oops')).toBe(false);
    });

    it('自定义参数：数字 → number、true/false → boolean、{ [ 开头按 JSON 解析、其余文本', () => {
        expect(BODY_PARAMS_CODEC.parse('0.7')).toBe(0.7);
        expect(BODY_PARAMS_CODEC.parse('4096')).toBe(4096);
        expect(BODY_PARAMS_CODEC.parse('true')).toBe(true);
        expect(BODY_PARAMS_CODEC.parse('false')).toBe(false);
        expect(BODY_PARAMS_CODEC.parse('{"type": "enabled"}')).toEqual({type: 'enabled'});
        expect(BODY_PARAMS_CODEC.parse('[1,2]')).toEqual([1, 2]);
        expect(BODY_PARAMS_CODEC.parse('nm')).toBe('nm');
        // 解析失败按原字符串存
        expect(BODY_PARAMS_CODEC.parse('{oops')).toBe('{oops');
        expect(BODY_PARAMS_CODEC.parse('')).toBe('');
    });

    it('自定义参数：format 文本直通、其余 JSON.stringify；invalid 只标 JSON 写坏的字符串', () => {
        expect(BODY_PARAMS_CODEC.format(0.7)).toBe('0.7');
        expect(BODY_PARAMS_CODEC.format(true)).toBe('true');
        expect(BODY_PARAMS_CODEC.format({type: 'enabled'})).toBe('{"type":"enabled"}');
        expect(BODY_PARAMS_CODEC.format('nm')).toBe('nm');
        expect(BODY_PARAMS_CODEC.invalid('{oops')).toBe(true);
        expect(BODY_PARAMS_CODEC.invalid('{ "a": 1 }')).toBe(false);
        expect(BODY_PARAMS_CODEC.invalid('[oops')).toBe(true);
        expect(BODY_PARAMS_CODEC.invalid('plain')).toBe(false);
        expect(BODY_PARAMS_CODEC.invalid(0.7)).toBe(false);
    });
});

/** 顶栏动作位是调用方给的 React 元素（真实顶栏由它渲染；测试里直调它的回调）。 */
function headerAction(): React.ReactElement<{onPress: () => void}> {
    return mockSetStackOverride.mock.calls.at(-1)![0]?.action as React.ReactElement<{onPress: () => void}>;
}

/** 点顶栏「新建」（经 stack override 的动作位）。 */
async function pressAdd() {
    await act(async () => {
        headerAction().props.onPress();
    });
}

describe('KeyValueListScreen 请求头页', () => {
    beforeEach(() => {
        mockSetStackOverride.mockClear();
        mockShowToast.mockClear();
        current = provider;
        mockGet.mockReset().mockImplementation(async () => Result.ok(current));
        mockEdit.mockReset().mockImplementation(async (patch: Record<string, unknown>) => {
            const {id: _id, ...rest} = patch;
            current = {...current, ...rest};
            return Result.ok(1);
        });
    });

    it('渲染：一条记录一张卡，卡里「名称 · 值」两行；底部说明文字在', async () => {
        const renderer = await render(HEADERS_PROPS);
        expect(treeText(host(renderer, 'provider-headers-row-Referer-name'))).toContain('Referer');
        expect(treeText(host(renderer, 'provider-headers-row-Referer-value'))).toContain('https://novel-master.local');
        expect(treeText(host(renderer, 'provider-headers-row-X-Title-value'))).toContain('nm');
        // 列表底部不再有说明小字。
        expect(host(renderer, 'provider-headers-hint')).toBeUndefined();
    });

    it('改值：弹窗预填当前值，确定后整表写回 headers', async () => {
        const renderer = await render(HEADERS_PROPS);
        await press(renderer, 'provider-headers-row-X-Title-value');
        expect(renderer.root.findAllByType(DialogInput)[0].props.value).toBe('nm');
        await typeAndConfirm(renderer, 'nm2');
        expect(mockEdit).toHaveBeenCalledTimes(1);
        expect(mockEdit).toHaveBeenCalledWith({id: 'p1', headers: {Referer: 'https://novel-master.local', 'X-Title': 'nm2'}});
    });

    it('改值未变：确定只关弹窗，不调 edit', async () => {
        const renderer = await render(HEADERS_PROPS);
        await press(renderer, 'provider-headers-row-X-Title-value');
        await typeAndConfirm(renderer, 'nm');
        expect(mockEdit).not.toHaveBeenCalled();
    });

    it('改名：弹窗预填旧名，确定后原位换键', async () => {
        const renderer = await render(HEADERS_PROPS);
        await press(renderer, 'provider-headers-row-X-Title-name');
        expect(renderer.root.findAllByType(DialogInput)[0].props.value).toBe('X-Title');
        await typeAndConfirm(renderer, 'X-Titled');
        expect(mockEdit).toHaveBeenCalledWith({id: 'p1', headers: {Referer: 'https://novel-master.local', 'X-Titled': 'nm'}});
    });

    it('改名撞同名：确定置灰、拒绝提交', async () => {
        const renderer = await render(HEADERS_PROPS);
        await press(renderer, 'provider-headers-row-Referer-name');
        await act(async () => {
            renderer.root.findAllByType(DialogInput)[0].props.onChangeText('X-Title');
        });
        expect(renderer.root.findAllByType(PaperButton).find(node => treeText(node) === '确定')?.props.disabled).toBe(true);
        await act(async () => {
            renderer.root.findAllByType(PaperButton).find(node => treeText(node) === '确定')?.props.onPress?.();
        });
        expect(mockEdit).not.toHaveBeenCalled();
    });

    it('新建：先加一张未命名空卡（名称/值「未设置」），命名确定后才写盘', async () => {
        const renderer = await render(HEADERS_PROPS);
        await pressAdd();
        expect(treeText(host(renderer, 'provider-headers-row-draft-name'))).toContain('未设置');
        expect(mockEdit).not.toHaveBeenCalled();

        await press(renderer, 'provider-headers-row-draft-name');
        await typeAndConfirm(renderer, 'Authorization');
        expect(mockEdit).toHaveBeenCalledTimes(1);
        expect(mockEdit).toHaveBeenCalledWith({id: 'p1', headers: {Referer: 'https://novel-master.local', 'X-Title': 'nm', Authorization: ''}});
        expect(host(renderer, 'provider-headers-row-draft')).toBeUndefined();
        expect(treeText(host(renderer, 'provider-headers-row-Authorization-value'))).toContain('未设置');
    });
});

describe('KeyValueListScreen 自定义参数页', () => {
    beforeEach(() => {
        mockSetStackOverride.mockClear();
        mockShowToast.mockClear();
        current = provider;
        mockGet.mockReset().mockImplementation(async () => Result.ok(current));
        mockEdit.mockReset().mockImplementation(async (patch: Record<string, unknown>) => {
            const {id: _id, ...rest} = patch;
            current = {...current, ...rest};
            return Result.ok(1);
        });
    });

    it('值按规则判型显示：数字、对象 JSON.stringify；JSON 写坏的那一行标红，其它行不受影响', async () => {
        const renderer = await render(BODY_PROPS);
        expect(treeText(host(renderer, 'provider-body-params-row-temperature-value'))).toContain('0.7');
        expect(treeText(host(renderer, 'provider-body-params-row-thinking-value'))).toContain('"type":"enabled"');
        expect(rowValueColor(renderer, 'provider-body-params-row-broken-value')).toBe(UI_TOKENS.danger);
        expect(rowValueColor(renderer, 'provider-body-params-row-temperature-value')).toBe(UI_TOKENS.text);
    });

    it('改值按规则判型落盘：数字串 → number', async () => {
        const renderer = await render(BODY_PROPS);
        await press(renderer, 'provider-body-params-row-temperature-value');
        await typeAndConfirm(renderer, '4096');
        expect(mockEdit).toHaveBeenCalledWith({id: 'p1', bodyParams: {temperature: 4096, thinking: {type: 'enabled'}, broken: '{oops'}});
    });

    it('JSON 写错的值按原字符串存', async () => {
        const renderer = await render(BODY_PROPS);
        await press(renderer, 'provider-body-params-row-broken-value');
        await typeAndConfirm(renderer, '{"a":');
        expect(mockEdit).toHaveBeenCalledWith({id: 'p1', bodyParams: {temperature: 0.7, thinking: {type: 'enabled'}, broken: '{"a":'}});
    });
});

describe('KeyValueListScreen 多选态（无勾选框，选中 = 描边）', () => {
    beforeEach(() => {
        mockSetStackOverride.mockClear();
        mockShowToast.mockClear();
        current = provider;
        mockGet.mockReset().mockImplementation(async () => Result.ok(current));
        mockEdit.mockReset().mockImplementation(async (patch: Record<string, unknown>) => {
            const {id: _id, ...rest} = patch;
            current = {...current, ...rest};
            return Result.ok(1);
        });
    });

    async function longPressCard(renderer: TestRenderer.ReactTestRenderer, rowTestID: string) {
        await act(async () => {
            renderer.root.findAll(node => node.props.testID === rowTestID && typeof node.props.onLongPress === 'function')[0].props.onLongPress();
        });
    }

    it('长按进多选：顶栏换已选数 + 返回退出 + 全选动作；行箭头收起、无勾选框', async () => {
        const renderer = await render(HEADERS_PROPS);
        await longPressCard(renderer, 'provider-headers-row-Referer');
        const batching = mockSetStackOverride.mock.calls.at(-1)![0] as {title: string; onBack: () => void; action: React.ReactElement<{testID: string}>};
        expect(batching.title).toBe('已选 1 项');
        expect(typeof batching.onBack).toBe('function');
        expect(batching.action.props.testID).toBe('provider-headers-select-all');
        // 多选态行降级成只读宿主 View：名称行没有可点宿主节点，也没有勾选框。
        expect(renderer.root.findAll(node => typeof node.type === 'string' && node.props.testID === 'provider-headers-row-Referer-name' && typeof node.props.onPress === 'function')).toHaveLength(0);
        expect(renderer.root.findAll(node => typeof node.type === 'string' && node.props.testID === 'provider-headers-row-Referer-name')).toHaveLength(1);
        expect(renderer.root.findAll(node => typeof node.props.testID === 'string' && node.props.testID.endsWith('-check'))).toHaveLength(0);
        // 草稿卡不可长按进多选（未命名记录不可删）。
        expect(renderer.root.findAll(node => typeof node.type === 'string' && node.props.testID === 'provider-headers-row-draft' && typeof node.props.onLongPress === 'function')).toHaveLength(0);
    });

    it('选中卡片描主题色边框（borderWidth 2 + primary），未选中保持浅描边', async () => {
        const renderer = await render(HEADERS_PROPS);
        await longPressCard(renderer, 'provider-headers-row-Referer');
        const selected = renderer.root.findAll(node => node.props.testID === 'provider-headers-row-Referer' && typeof node.type === 'string')[0];
        expect(selected.props.style.some((s: {borderWidth?: number}) => s?.borderWidth === 2)).toBe(true);
        // 描边色走 ListCard 的 unistyles 样式表（拍平后读 borderColor）。
        expect(flattenStyles(selected.props.style).borderColor).toBe(UI_TOKENS.primary);
        const unselected = renderer.root.findAll(node => node.props.testID === 'provider-headers-row-X-Title' && typeof node.type === 'string')[0];
        expect(unselected.props.style.some((s: {borderWidth?: number}) => s?.borderWidth === 2)).toBe(false);
        expect(flattenStyles(unselected.props.style).borderColor).toBe(UI_TOKENS.borderLight);
        // 点卡片即勾选：第二张卡按下后也描上主题色边框。
        await press(renderer, 'provider-headers-row-X-Title');
        expect(renderer.root.findAll(node => node.props.testID === 'provider-headers-row-X-Title' && typeof node.type === 'string')[0].props.style.some((s: {borderWidth?: number}) => s?.borderWidth === 2)).toBe(true);
    });

    it('批量删除：胶囊删除经确认后逐条整表写回，完成后退出多选', async () => {
        // 确认弹窗自动按「确认」收场。
        mockAppConfirm.mockResolvedValue('confirm');
        try {
            const renderer = await render(HEADERS_PROPS);
            await longPressCard(renderer, 'provider-headers-row-Referer');
            await press(renderer, 'provider-headers-row-X-Title');
            await press(renderer, 'provider-headers-delete');
            await act(async () => {
                await Promise.resolve();
                await Promise.resolve();
            });
            // 逐条删除 = 两次整表写回（core 的 headers patch 是整表替换）。
            expect(mockAppConfirm).toHaveBeenCalledTimes(1);
            expect(mockEdit).toHaveBeenCalledTimes(2);
            expect(mockEdit).toHaveBeenNthCalledWith(1, {id: 'p1', headers: {'X-Title': 'nm'}});
            expect(mockEdit).toHaveBeenNthCalledWith(2, {id: 'p1', headers: {}});
            // 完成后退出多选：顶栏回普通态标题。
            const exited = mockSetStackOverride.mock.calls.at(-1)![0] as {title?: string};
            expect(exited.title).toBe('请求头');
        } finally {
            mockAppConfirm.mockReset();
        }
    });
});
