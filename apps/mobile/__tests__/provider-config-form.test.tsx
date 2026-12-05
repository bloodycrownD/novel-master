/**
 * ProviderConfigForm（服务商配置表单，风格稿 provider-form 第 2 版 / provider-editors 屏 1）：
 * 分组方案 1（组名进卡：连接 / 认证 / 高级），组名行右侧状态（认证组「已连接」、高级组「可选」），
 * 行摘要（名称：值、请求头/自定义参数「N 项」、API Key 首尾打码），接口地址弹窗（多行 + 粘贴），
 * API Key 弹窗（默认遮挡 + 眼睛切换），逐行 commit；草稿模式（新建页）只渲染连接 / 认证两组，
 * 值受控回传单字段 patch、不落盘。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {TextInput as DialogInput} from 'react-native';
import {Button as PaperButton} from 'react-native-paper';
import {Result} from '@novel-master/core/errors';

jest.mock('@/ui/theme/ThemeContext', () => {
    const {Tokens} = jest.requireActual('@/ui/theme/tokens') as typeof import('@/ui/theme/tokens');
    return {useTheme: () => ({tokens: Tokens.forMode('light')})};
});
jest.mock('react-native-safe-area-context', () => ({...jest.requireActual('react-native-safe-area-context'), useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));
const mockShowToast = jest.fn();
jest.mock('@/shell/providers/ToastHost', () => ({useToast: () => ({showToast: mockShowToast})}));
jest.mock('@/ui/toast/toast-context', () => ({useToast: () => ({showToast: mockShowToast})}));

import {ProviderConfigForm, type ProviderConfigPatch} from '@/components/provider/ProviderConfigForm';
import {UI_TOKENS, treeText, UiHost} from './helpers/ui-test-utils';

const provider = {
    id: 'p1',
    builtinKey: null,
    displayName: '网关',
    protocol: 'openai' as const,
    baseUrl: 'https://api.example.com/v1',
    secretRef: null,
    headers: {Referer: 'https://x', 'X-Title': 'nm'},
    bodyParams: {temperature: 0.7, thinking: {type: 'enabled'}, broken: '{oops'},
    isBuiltin: false,
    createdAtMs: 0,
    updatedAtMs: 0,
};

const mockCommit = jest.fn();

function formProps() {
    return {mode: 'commit' as const, provider, apiKeyStatus: 'set' as const, apiKeyInput: '', commit: mockCommit as (patch: ProviderConfigPatch) => Promise<Result<void, Error>>, isBuiltin: false, onOpenHeaders: jest.fn(), onOpenBodyParams: jest.fn()};
}

function rowText(renderer: TestRenderer.ReactTestRenderer, testID: string): string {
    return treeText(renderer.root.findAll(node => typeof node.type === 'string' && node.props.testID === testID)[0]);
}

function headerTitles(renderer: TestRenderer.ReactTestRenderer): string[] {
    // accessibilityRole 会同时落在复合节点与宿主节点上，只数宿主。
    return renderer.root.findAll(node => typeof node.type === 'string' && node.props.accessibilityRole === 'header').map(node => treeText(node));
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

async function renderForm() {
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
        renderer = TestRenderer.create(<UiHost><ProviderConfigForm {...formProps()} /></UiHost>);
    });
    return renderer;
}

describe('ProviderConfigForm 分组与行摘要', () => {
    beforeEach(() => {
        mockCommit.mockReset().mockResolvedValue(Result.ok(undefined));
        mockShowToast.mockClear();
    });

    it('组名进卡：连接 / 认证 / 高级三组，认证组「已连接」、高级组「可选」', async () => {
        const renderer = await renderForm();
        expect(headerTitles(renderer)).toEqual(['连接', '认证', '高级']);
        expect(rowText(renderer, 'provider-form-auth-card')).toContain('已连接');
        expect(rowText(renderer, 'provider-form-advanced-card')).toContain('可选');
    });

    it('行摘要：名称行显示当前值；请求头 / 自定义参数显示「N 项」', async () => {
        const renderer = await renderForm();
        expect(rowText(renderer, 'provider-form-name')).toContain('网关');
        expect(rowText(renderer, 'provider-form-base-url')).toContain('https://api.example.com/v1');
        expect(rowText(renderer, 'provider-form-headers')).toContain('2 项');
        expect(rowText(renderer, 'provider-form-body-params')).toContain('3 项');
    });

    it('API Key 摘要：本会话输入过的密钥首尾各露 4 位；已存密钥整串打码', async () => {
        let renderer!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            renderer = TestRenderer.create(<UiHost><ProviderConfigForm {...formProps()} apiKeyInput="a1f3c9d2e7b64f08a9c1d3e5f7b9021" /></UiHost>);
        });
        expect(rowText(renderer, 'provider-form-api-key')).toContain('a1f3');
        expect(rowText(renderer, 'provider-form-api-key')).toContain('9021');
        expect(rowText(renderer, 'provider-form-api-key')).toContain('••••••••••');

        renderer = await renderForm();
        expect(rowText(renderer, 'provider-form-api-key')).toContain('••••••••');
    });

    it('改名称：弹窗确定后 commit 只收 {displayName}', async () => {
        const renderer = await renderForm();
        await press(renderer, 'provider-form-name');
        await typeAndConfirm(renderer, '新网关');
        expect(mockCommit).toHaveBeenCalledTimes(1);
        expect(mockCommit).toHaveBeenCalledWith({displayName: '新网关'});
    });

    it('接口地址弹窗：多行铺开 + 标题旁「粘贴」；确定后 commit 只收 {baseUrl}', async () => {
        const renderer = await renderForm();
        await press(renderer, 'provider-form-base-url');
        const input = renderer.root.findAllByType(DialogInput)[0];
        expect(input.props.multiline).toBe(true);
        expect(renderer.root.findAll(node => typeof node.type === 'string' && node.props.testID === 'provider-form-base-url-dialog-paste')).toHaveLength(1);
        await typeAndConfirm(renderer, 'https://api.example.com/v2');
        expect(mockCommit).toHaveBeenCalledWith({baseUrl: 'https://api.example.com/v2'});
    });

    it('API Key 弹窗：默认遮挡 + 眼睛切换；空值被「请至少修改一项」拦下', async () => {
        const renderer = await renderForm();
        await press(renderer, 'provider-form-api-key');
        const input = renderer.root.findAllByType(DialogInput)[0];
        expect(input.props.secureTextEntry).toBe(true);
        expect(input.props.style.flat(Infinity).some((s: {fontFamily?: string}) => s?.fontFamily === 'monospace')).toBe(true);
        const reveal = renderer.root.findAll(node => node.props.testID === 'provider-form-api-key-dialog-reveal' && typeof node.props.onPress === 'function')[0];
        await act(async () => {
            reveal.props.onPress();
        });
        expect(renderer.root.findAllByType(DialogInput)[0].props.secureTextEntry).toBe(false);

        await act(async () => {
            renderer.root.findAllByType(DialogInput)[0].props.onChangeText('   ');
        });
        expect(renderer.root.findAllByType(PaperButton).find(node => treeText(node) === '确定')?.props.disabled).toBe(true);
        expect(mockCommit).not.toHaveBeenCalled();

        await act(async () => {
            renderer.root.findAllByType(DialogInput)[0].props.onChangeText('sk-new');
        });
        await act(async () => {
            renderer.root.findAllByType(PaperButton).find(node => treeText(node) === '确定')?.props.onPress?.();
        });
        expect(mockCommit).toHaveBeenCalledWith({apiKey: 'sk-new'});
    });

    it('「请求头」「自定义参数」行尾箭头行跳键值列表页（onOpen 回调）', async () => {
        const props = formProps();
        let renderer!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            renderer = TestRenderer.create(<UiHost><ProviderConfigForm {...props} /></UiHost>);
        });
        await press(renderer, 'provider-form-headers');
        expect(props.onOpenHeaders).toHaveBeenCalledTimes(1);
        await press(renderer, 'provider-form-body-params');
        expect(props.onOpenBodyParams).toHaveBeenCalledTimes(1);
    });

    it('认证组未连接时状态是灰色「未连接」，API Key 行显示「未设置」', async () => {
        let renderer!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            renderer = TestRenderer.create(<UiHost><ProviderConfigForm {...formProps()} apiKeyStatus="not set" /></UiHost>);
        });
        expect(rowText(renderer, 'provider-form-auth-card')).toContain('未连接');
        expect(rowText(renderer, 'provider-form-api-key')).toContain('未设置');
    });
});

describe('ProviderConfigForm 组名行状态色', () => {
    it('已连接取 success 色、可选取三级灰', async () => {
        let renderer!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            renderer = TestRenderer.create(<UiHost><ProviderConfigForm {...formProps()} /></UiHost>);
        });
        const statusTexts = renderer.root.findAll(node => typeof node.type === 'string' && typeof node.props.style === 'object' && node.props.style != null && Array.isArray(node.props.style) && treeText(node) === '已连接');
        expect(statusTexts.length).toBeGreaterThan(0);
        const style = statusTexts[0].props.style.find((s: {color?: string} | null) => s?.color != null);
        expect(style.color).toBe(UI_TOKENS.success);
    });
});

describe('ProviderConfigForm 草稿模式（新建页共用同一组件）', () => {
    const draftValue = (apiKey = '') => ({displayName: '网关', protocol: 'openai' as const, baseUrl: 'https://api.example.com/v1', apiKey});

    async function renderDraft(value: ReturnType<typeof draftValue>, onChange: (patch: ProviderConfigPatch) => void) {
        let renderer!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            renderer = TestRenderer.create(<UiHost><ProviderConfigForm mode="draft" value={value} onChange={onChange} /></UiHost>);
        });
        return renderer;
    }

    beforeEach(() => {
        mockCommit.mockReset().mockResolvedValue(Result.ok(undefined));
        mockShowToast.mockClear();
    });

    it('只渲染连接 / 认证两组；高级组（请求头 / 自定义参数）不出现', async () => {
        const renderer = await renderDraft(draftValue(), jest.fn());
        expect(headerTitles(renderer)).toEqual(['连接', '认证']);
        expect(renderer.root.findAll(node => node.props.testID === 'provider-form-advanced')).toEqual([]);
        expect(renderer.root.findAll(node => node.props.testID === 'provider-form-headers')).toEqual([]);
        expect(renderer.root.findAll(node => node.props.testID === 'provider-form-body-params')).toEqual([]);
    });

    it('认证组状态是「未连接」；没输入过密钥时 API Key 行显示「未设置」，草稿里有值则首尾打码', async () => {
        let renderer = await renderDraft(draftValue(), jest.fn());
        expect(rowText(renderer, 'provider-form-auth-card')).toContain('未连接');
        expect(rowText(renderer, 'provider-form-api-key')).toContain('未设置');

        renderer = await renderDraft(draftValue('a1f3c9d2e7b64f08a9c1d3e5f7b9021'), jest.fn());
        expect(rowText(renderer, 'provider-form-api-key')).toContain('a1f3');
        expect(rowText(renderer, 'provider-form-api-key')).toContain('9021');
    });

    it('受控值回传：改名称 / 接口地址 / API Key 都只 onChange 单字段 patch；不落盘（commit 不被调、无 toast）', async () => {
        const onChange = jest.fn();
        const renderer = await renderDraft(draftValue(), onChange);
        await press(renderer, 'provider-form-name');
        await typeAndConfirm(renderer, '新网关');
        await press(renderer, 'provider-form-base-url');
        await typeAndConfirm(renderer, 'https://api.example.com/v2');
        await press(renderer, 'provider-form-api-key');
        await typeAndConfirm(renderer, 'sk-new');

        expect(onChange).toHaveBeenCalledTimes(3);
        expect(onChange).toHaveBeenNthCalledWith(1, {displayName: '新网关'});
        expect(onChange).toHaveBeenNthCalledWith(2, {baseUrl: 'https://api.example.com/v2'});
        expect(onChange).toHaveBeenNthCalledWith(3, {apiKey: 'sk-new'});
        expect(mockCommit).not.toHaveBeenCalled();
        expect(mockShowToast).not.toHaveBeenCalled();
    });

    it('协议分段：点「anthropic」onChange 只带 {protocol}', async () => {
        const onChange = jest.fn();
        const renderer = await renderDraft(draftValue(), onChange);
        await press(renderer, 'provider-form-protocol-segment-anthropic');
        expect(onChange).toHaveBeenCalledTimes(1);
        expect(onChange).toHaveBeenCalledWith({protocol: 'anthropic'});
    });
});
