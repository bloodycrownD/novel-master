/**
 * DirectoryRuleSheet（mobile）C-2：styles.form 收缩契约（行为断言）。
 *
 * 面板超高（小屏 / 大字号）时，内容要向内收缩（flexShrink: 1），
 * 否则底部按钮行（actions）会被裁出可视区。tests/G-3：改 TestRenderer 渲染后
 * 断布局（渲染树里存在 flexShrink:1 的收缩容器），等价重构（挪样式、改写法）不再碎。
 *
 * 另覆盖新表单交互（设计稿风格 5/5b）：排序方式与排序方向是分段按钮（Tabs）、
 * 数量是步进器（Stepper）、问号弹解释页且「知道了」关闭、保存 input 含 clamp。
 */
import React from 'react';
import {describe, expect, it, jest} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {DirectoryRuleSheet} from '@/components/vfs/DirectoryRuleSheet';

jest.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0}),
}));

// DirectoryRuleSheet / Tabs / Stepper 都经 useTheme 取色板，给真实浅色 token（防 token 键漂移）。
jest.mock('@/ui/theme/ThemeContext', () => {
    const {Tokens} = jest.requireActual('@/ui/theme/tokens') as typeof import('@/ui/theme/tokens');
    return {useTheme: () => ({tokens: Tokens.forMode('light')})};
});

// AppModal 走 RN 原生 Modal，jest 环境渲染不出内容，换透传 View。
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

/** 把 RN style（对象/数组/嵌套数组）拍平成单层对象，忽略 StyleSheet id。 */
function flattenStyle(style: unknown): Record<string, unknown> {
    if (Array.isArray(style)) {
        return Object.assign({}, ...style.map(flattenStyle));
    }
    if (style && typeof style === 'object') {
        return style as Record<string, unknown>;
    }
    return {};
}

/** testID 在组合节点与宿主节点上重复出现；只数宿主节点才是真实控件数。 */
function hostNodesByTestID(renderer: TestRenderer.ReactTestRenderer, testID: string): TestRenderer.ReactTestInstance[] {
    return renderer.root.findAll(node => node.props?.testID === testID && typeof node.type === 'string');
}

describe('DirectoryRuleSheet (mobile) — C-2 flexShrink 契约', () => {
    it('渲染树存在 maxHeight + flexShrink:1 的收缩容器：超高内容向内收缩，底部按钮行不被裁', () => {
        let renderer!: TestRenderer.ReactTestRenderer;
        act(() => {
            renderer = TestRenderer.create(
                <DirectoryRuleSheet
                    visible
                    logicalPath="novel://project-x/"
                    onClose={jest.fn()}
                    onSave={jest.fn(async () => true)}
                />,
            );
        });
        const shrinkers = renderer.root.findAll(node => {
            const flat = flattenStyle(node.props?.style);
            return flat.flexShrink === 1 && typeof flat.maxHeight === 'number';
        });
        expect(shrinkers.length).toBeGreaterThan(0);
    });
});

/** 初值必须是完整的目录规则（kind 为 directory 才会被表单采用，其余取默认）。 */
const DIR_RULE = {kind: 'directory', enabled: true, sortField: 'name', sortOrder: 'asc', headCount: 0, tailCount: 1000, fillPolicy: 'header'} as const;

describe('DirectoryRuleSheet (mobile) — 排序方式分段按钮', () => {
    it('点「智能」分段后保存，onSave 收到 sortField smart（不再弹 PickerListModal）', async () => {
        const onSave = jest.fn(async () => true);
        const onClose = jest.fn();
        let renderer!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            renderer = TestRenderer.create(
                <DirectoryRuleSheet visible logicalPath="novel://project-x/原著" initial={{...DIR_RULE, sortField: 'name'}} onClose={onClose} onSave={onSave} />,
            );
        });
        // 旧值行 / 弹层选项不存在（排序方式改为分段按钮）。
        expect(renderer.root.findAll(node => node.props?.testID === 'sort-field-value-row').length).toBe(0);
        expect(renderer.root.findAll(node => node.props?.testID === 'sort-field-option-smart').length).toBe(0);

        await act(async () => {
            renderer.root.findByProps({testID: 'dir-rule-sortField-smart'}).props.onPress();
        });
        await act(async () => {
            renderer.root.findByProps({testID: 'dir-rule-save'}).props.onPress();
        });
        // onSave 收整份目录规则（规则是条目元信息，不再带 dirPath；目录规则默认启用）。
        expect(onSave).toHaveBeenCalledWith({
            kind: 'directory',
            enabled: true,
            sortField: 'smart',
            sortOrder: 'asc',
            headCount: 0,
            tailCount: 1000,
            fillPolicy: 'header',
        });
        expect(onClose).toHaveBeenCalled();
    });
});

describe('DirectoryRuleSheet (mobile) — 数量步进器', () => {
    it('尾部数量点加号 +1；保存时头/尾数量仍经 clamp（2000→1000，负数→0）', async () => {
        const onSave = jest.fn(async () => true);
        let renderer!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            renderer = TestRenderer.create(
                <DirectoryRuleSheet visible logicalPath="novel://project-x/" initial={{...DIR_RULE, headCount: 2000, tailCount: -5}} onClose={jest.fn()} onSave={onSave} />,
            );
        });
        await act(async () => {
            renderer.root.findByProps({testID: 'dir-rule-tailCount-inc'}).props.onPressIn();
            renderer.root.findByProps({testID: 'dir-rule-tailCount-inc'}).props.onPressOut();
        });
        await act(async () => {
            renderer.root.findByProps({testID: 'dir-rule-save'}).props.onPress();
        });
        // Stepper 只在 0–1000 内步进：-5 点加号 → -4，保存 clamp 归 0；2000 保存 clamp 到 1000。
        expect(onSave).toHaveBeenCalledWith(expect.objectContaining({headCount: 1000, tailCount: 0}));
    });

    it('头部数量到上限 1000 后点加号不再变化', async () => {
        const onSave = jest.fn(async () => true);
        let renderer!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            renderer = TestRenderer.create(
                <DirectoryRuleSheet visible logicalPath="novel://project-x/" initial={{...DIR_RULE, headCount: 1000}} onClose={jest.fn()} onSave={onSave} />,
            );
        });
        await act(async () => {
            renderer.root.findByProps({testID: 'dir-rule-headCount-inc'}).props.onPressIn();
            renderer.root.findByProps({testID: 'dir-rule-headCount-inc'}).props.onPressOut();
        });
        await act(async () => {
            renderer.root.findByProps({testID: 'dir-rule-save'}).props.onPress();
        });
        expect(onSave).toHaveBeenCalledWith(expect.objectContaining({headCount: 1000}));
    });
});

describe('DirectoryRuleSheet (mobile) — 保存失败', () => {
    it('onSave 返回 false 时不关面板，saving 复位后可再次点保存', async () => {
        const onSave = jest.fn(async () => false);
        const onClose = jest.fn();
        let renderer!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            renderer = TestRenderer.create(
                <DirectoryRuleSheet visible logicalPath="novel://project-x/原著" onClose={onClose} onSave={onSave} />,
            );
        });
        await act(async () => {
            renderer.root.findByProps({testID: 'dir-rule-save'}).props.onPress();
        });
        expect(onSave).toHaveBeenCalledTimes(1);
        expect(onClose).not.toHaveBeenCalled();
        // 面板保持打开：保存按钮回到可点状态（saving 由 finally 复位），能再次触发保存。
        expect(renderer.root.findByProps({testID: 'dir-rule-save'}).props.disabled).toBe(false);
        await act(async () => {
            renderer.root.findByProps({testID: 'dir-rule-save'}).props.onPress();
        });
        expect(onSave).toHaveBeenCalledTimes(2);
        expect(onClose).not.toHaveBeenCalled();
    });
});

describe('DirectoryRuleSheet (mobile) — 问号解释页', () => {
    it('点「?」弹解释页，点「知道了」关闭', async () => {
        let renderer!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            renderer = TestRenderer.create(
                <DirectoryRuleSheet visible logicalPath="novel://project-x/" onClose={jest.fn()} onSave={jest.fn(async () => true)} />,
            );
        });
        expect(hostNodesByTestID(renderer, 'dir-rule-help-ok').length).toBe(0);
        await act(async () => {
            renderer.root.findByProps({testID: 'dir-rule-help'}).props.onPress();
        });
        // 解释页开着：「知道了」按钮在（含标题文案）。
        expect(hostNodesByTestID(renderer, 'dir-rule-help-ok').length).toBe(1);
        await act(async () => {
            renderer.root.findByProps({testID: 'dir-rule-help-ok'}).props.onPress();
        });
        expect(hostNodesByTestID(renderer, 'dir-rule-help-ok').length).toBe(0);
    });
});
