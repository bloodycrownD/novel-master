/**
 * ModelPickerModal 错误处理（cr-fix-spec b2/B-1、b2/B-2）：
 * - B-1：加载失败渲染错误文案 + 重试，不再吞错伪装成空态；重试成功恢复列表
 * - B-2：选中写入失败 toast「设置失败」且不回调不关弹窗；成功才 onSelected + onClose
 *
 * 照 fetch-models-sheet.test.tsx 的 TestRenderer 直测风格。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {AppError, Result} from '@novel-master/core/common';

jest.mock('@/ui/theme/ThemeContext', () => ({
    useTheme: () => ({
        tokens: {
            background: '#fff',
            surface: '#f8f8f8',
            text: '#111',
            textSecondary: '#666',
            border: '#ccc',
            primary: '#007aff',
            danger: '#f00',
        },
    }),
}))

jest.mock('@/ui/theme/ThemeContext', () => ({
    useTheme: () => ({
        tokens: {
            background: '#fff',
            surface: '#f8f8f8',
            text: '#111',
            textSecondary: '#666',
            border: '#ccc',
            primary: '#007aff',
            danger: '#f00',
        },
    }),
}));

jest.mock('@/ui/dialog/AppModal', () => {
    const mockReact = require('react');
    return {
        AppModal: ({
            children,
            visible,
        }: {
            children?: React.ReactNode;
            visible?: boolean;
        }) =>
            visible
                ? mockReact.createElement('View', {testID: 'app-modal'}, children)
                : null,
    };
});

const mockShowToast = jest.fn();

jest.mock('@/ui/toast/toast-context', () => ({
    useToast: () => ({showToast: mockShowToast}),
}));

const mockGetCurrentModelId = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockModelPickerRows = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockSetDefaultModel = jest.fn<(...args: unknown[]) => Promise<unknown>>();

const mockRuntime = {
    state: {
        getCurrentModelId: mockGetCurrentModelId,
    },
    providerModels: {modelPickerRows: mockModelPickerRows, setDefaultModel: mockSetDefaultModel},
};

// 弹层已切 registry 取件（Container.get('providers')）：测试按槽给替身（spec §10.1），读未填槽即抛。
// 槽值固定引用（模块级一次），避免 reload 的 useCallback 重建导致 effect 无限重跑。
jest.mock('@/lib/container', () => ({Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)}}));
fakeServices('providers', mockRuntime);

import {ModelPickerModal} from '@/components/provider/ModelPickerModal';
import {fakeServices} from '../test-utils/fake-services';

/** 递归收集渲染树里全部展示文本（避开 toJSON 的循环引用）。 */
function treeText(
    node: TestRenderer.ReactTestInstance | string | number,
): string {
    if (node == null) {
        return '';
    }
    if (typeof node === 'string' || typeof node === 'number') {
        return String(node);
    }
    let out = '';
    for (const child of node.children) {
        out += treeText(child);
    }
    return out;
}

/** 收集节点子树里自有（非可点击后代）文案，避开 backdrop 这类包裹全部内容的节点。 */
function collectText(node: any): string {
    if (node == null) {
        return '';
    }
    if (typeof node === 'string' || typeof node === 'number') {
        return String(node);
    }
    if (Array.isArray(node)) {
        return node.map(collectText).join('');
    }
    let out = '';
    const children = Array.isArray(node.children) ? node.children : [];
    for (const child of children) {
        if (
            child &&
            typeof child === 'object' &&
            child.props &&
            typeof child.props.onPress === 'function'
        ) {
            continue;
        }
        out += collectText(child);
    }
    return out;
}

function json(renderer: TestRenderer.ReactTestRenderer) {
    return treeText(renderer.root);
}

/** 找子树自有文案包含 text 的可点击节点。 */
function findClickableByText(
    root: TestRenderer.ReactTestInstance,
    text: string,
): TestRenderer.ReactTestInstance | undefined {
    return root
        .findAll(n => n.props && typeof n.props.onPress === 'function')
        .find(node => collectText(node).includes(text));
}

/** 找按钮文案精确等于 text 的可点击节点。 */
function findButtonByText(
    root: TestRenderer.ReactTestInstance,
    text: string,
): TestRenderer.ReactTestInstance | undefined {
    return root
        .findAll(n => n.props && typeof n.props.onPress === 'function')
        .find(node => collectText(node).trim() === text);
}

async function renderPicker(
    props: Partial<React.ComponentProps<typeof ModelPickerModal>> = {},
) {
    const onClose = jest.fn();
    const onSelected = jest.fn();
    let renderer: TestRenderer.ReactTestRenderer;
    await act(async () => {
        renderer = TestRenderer.create(
            <ModelPickerModal
                visible
                onClose={onClose}
                onSelected={onSelected}
                {...props}
            />,
        );
    });
    return {renderer: renderer!, onClose, onSelected};
}

// 行拼装（可选列表 + 同名查重 + label + 排序 + 关闭态插回）已进核心 modelPickerRows（R19）：
// 弹层只读 workspace/session 指针得 selectedId、透传给核心并渲染返回行。替身直接给拼好的行。
const ROWS = [{savedModelId: 'm1', label: 'OpenAI / gpt-4o'}];

describe('ModelPickerModal 错误处理', () => {
    beforeEach(() => {
        mockGetCurrentModelId.mockReset().mockResolvedValue(Result.ok('m1'));
        mockModelPickerRows.mockReset().mockResolvedValue(Result.ok({rows: ROWS, selectedId: 'm1'}));
        mockSetDefaultModel.mockReset().mockResolvedValue(Result.ok(undefined));
        mockShowToast.mockReset();
    });

    it('B-1: 加载失败渲染错误文案与重试，空态文案不出现', async () => {
        mockModelPickerRows.mockRejectedValueOnce(new Error('服务商读取失败'));
        const {renderer} = await renderPicker();
        const text = json(renderer);
        expect(text).toContain('服务商读取失败');
        expect(text).toContain('重试');
        expect(text).not.toContain('暂无已保存模型');
        // mobile 只传 selectedId（读 workspace 当前模型），拼装参数面收敛在核心。
        expect(mockModelPickerRows).toHaveBeenCalledWith({selectedId: 'm1'});
    });

    it('B-1: 点重试成功后恢复列表', async () => {
        mockModelPickerRows
            .mockRejectedValueOnce(new Error('服务商读取失败'))
            .mockResolvedValueOnce(Result.ok({rows: ROWS, selectedId: 'm1'}));
        const {renderer} = await renderPicker();
        expect(json(renderer)).toContain('服务商读取失败');

        await act(async () => {
            findButtonByText(renderer.root, '重试')!.props.onPress();
        });
        expect(json(renderer)).toContain('OpenAI / gpt-4o');
        expect(json(renderer)).not.toContain('服务商读取失败');
    });

    it('模型行用单线图标块（cpu），没有 emoji', async () => {
        const {renderer} = await renderPicker();
        expect(renderer.root.findAll(node => node.props.testID === 'line-icon-cpu').length).toBeGreaterThan(0);
        expect(json(renderer)).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
    });

    it('B-2: 选中写入失败 toast「设置失败」且不回调不关闭', async () => {
        mockSetDefaultModel.mockResolvedValueOnce(Result.err(new Error('写入炸了')));
        const {renderer, onClose, onSelected} = await renderPicker();

        await act(async () => {
            findClickableByText(renderer.root, 'OpenAI / gpt-4o')!.props.onPress();
        });

        expect(mockShowToast).toHaveBeenCalledWith('设置失败：写入炸了', {kind: 'error'});
        expect(onSelected).not.toHaveBeenCalled();
        expect(onClose).not.toHaveBeenCalled();
    });

    it('B-2: 写入成功才 onSelected + onClose（workspace 设默认经核心 setDefaultModel）', async () => {
        const {renderer, onClose, onSelected} = await renderPicker();

        await act(async () => {
            findClickableByText(renderer.root, 'OpenAI / gpt-4o')!.props.onPress();
        });

        expect(mockShowToast).not.toHaveBeenCalled();
        expect(mockSetDefaultModel).toHaveBeenCalledWith({savedModelId: 'm1'});
        expect(onSelected).toHaveBeenCalledWith('m1');
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('裁决⑦：已关闭的模型不允许设为默认——核心 PROVIDER_MODEL_UNAVAILABLE 上行 toast，不回调不关闭', async () => {
        // enabled 校验在核心单点（两端统一）；弹层职责是把错误如实上行到界面。
        mockSetDefaultModel.mockResolvedValueOnce(Result.err(new AppError('PROVIDER_MODEL_UNAVAILABLE', {modelId: 'm1', model_label: 'gpt-4o'})));
        const {renderer, onClose, onSelected} = await renderPicker();

        await act(async () => {
            findClickableByText(renderer.root, 'OpenAI / gpt-4o')!.props.onPress();
        });

        expect(mockSetDefaultModel).toHaveBeenCalledWith({savedModelId: 'm1'});
        expect(mockShowToast).toHaveBeenCalledTimes(1);
        expect(mockShowToast.mock.calls[0]![1]).toEqual({kind: 'error'});
        expect(onSelected).not.toHaveBeenCalled();
        expect(onClose).not.toHaveBeenCalled();
    });

    it('关闭态选中显示（裁定 I）：核心返回的插回行渲染且带选中态，selectedId 透传', async () => {
        // 可选列表只有 m1；当前选中 m2（已被关闭，插回行为核心 modelPickerRows 产出）。
        mockGetCurrentModelId.mockResolvedValue(Result.ok('m2'));
        mockModelPickerRows.mockResolvedValue(Result.ok({rows: [{savedModelId: 'm2', label: 'OpenAI / gpt-3', subtitle: '已关闭'}], selectedId: 'm2'}));
        const {renderer} = await renderPicker();

        const text = json(renderer);
        expect(text).toContain('OpenAI / gpt-3');
        expect(text).toContain('已关闭');
        expect(mockModelPickerRows).toHaveBeenCalledWith({selectedId: 'm2'});
        // 插回的行带「当前」选中标记。
        const inserted = findClickableByText(renderer.root, 'OpenAI / gpt-3');
        expect(inserted).toBeDefined();
        expect(collectText(inserted!)).toContain('当前');
    });

    it('关闭态选中显示：核心未返回该行（不存在）→ 不渲染，维持不高亮口径', async () => {
        mockGetCurrentModelId.mockResolvedValue(Result.ok('m2'));
        mockModelPickerRows.mockResolvedValue(Result.ok({rows: ROWS, selectedId: 'm2'}));
        const {renderer} = await renderPicker();

        const text = json(renderer);
        expect(text).not.toContain('OpenAI / gpt-3');
        expect(text).not.toContain('已关闭');
        // 可选模型照常渲染。
        expect(text).toContain('OpenAI / gpt-4o');
    });
});
