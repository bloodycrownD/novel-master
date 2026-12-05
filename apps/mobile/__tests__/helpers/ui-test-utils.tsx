/**
 * ui/ 组件渲染测试的公共件：浅色 token、treeText、
 * paper 的 Provider + Portal.Host 外壳（Dialog 经 Portal 渲染必须有宿主）。
 * useTheme 的 jest.mock 写在各测试文件顶部（必须内联、且要提升到 import 之前，放这里不生效）。
 */
import React, {type ReactNode} from 'react';
import {act, type ReactTestInstance} from 'react-test-renderer';
import {Portal, Provider} from 'react-native-paper';
import {Tokens} from '@/ui/theme/tokens';

export const UI_TOKENS = Tokens.forMode('light');

export function UiHost({children}: {children: ReactNode}) {
    return (
        <Provider>
            <Portal.Host>{children}</Portal.Host>
        </Provider>
    );
}

export function treeText(node: ReactTestInstance | string | number | null): string {
    if (node == null) {
        return '';
    }
    if (typeof node !== 'object') {
        return String(node);
    }
    return node.children.map(child => treeText(child)).join('');
}

/**
 * PopoverMenu（锚定浮窗菜单）在 react-test-renderer 里的驱动工具。
 * 原生量测在 Jest 里不会自己发生：RN jest preset 给每个 View 实例的 measureInWindow
 * 是「不回调」的 jest.fn（实例字段，原型补丁无效），卡片要先量到锚点（measureInWindow）
 * 再量到自身高度（onLayout）才渲染项，所以打开菜单 = 换量测 → 点锚点 → 手动触发卡片 onLayout。
 */
type FakeRect = {x: number; y: number; width: number; height: number};

/** 菜单项（带 onPress 的 Pressable）在卡片里的定位谓词；文案即 accessibilityLabel。 */
function popoverItemNodes(card: ReactTestInstance, label?: string): ReactTestInstance[] {
    return card.findAll(node => typeof node.props.onPress === 'function' && (label == null ? typeof node.props.accessibilityLabel === 'string' : node.props.accessibilityLabel === label));
}

/** 把树里全部 PopoverMenu 锚点 View（collapsable=false 的类组件实例）的 measureInWindow 换成同步回报 rect 的替身。 */
export function fakeMeasureAnchorViews(root: ReactTestInstance, rect: FakeRect = {x: 0, y: 0, width: 40, height: 40}): void {
    for (const node of root.findAll(node => typeof node.type === 'function' && node.props.collapsable === false)) {
        const instance = node.instance as {measureInWindow?: unknown} | null;
        if (instance != null && typeof instance === 'object') {
            instance.measureInWindow = (cb: (x: number, y: number, width: number, height: number) => void) => cb(rect.x, rect.y, rect.width, rect.height);
        }
    }
}

/** 按内容 testID 取浮窗卡片节点：findByProps 浅命中会先撞上同 testID 的 PopoverMenu 复合节点，卡片以 onLayout 函数区分。 */
export function popoverCard(root: ReactTestInstance, contentTestId: string): ReactTestInstance {
    const card = root.findAllByProps({testID: contentTestId}).find(node => typeof node.props.onLayout === 'function');
    if (card == null) {
        throw new Error(`PopoverMenu card ${contentTestId} not mounted（锚点还没按下或量测没生效）`);
    }
    return card;
}

/** 手动触发浮窗卡片 onLayout 回填高度（react-test-renderer 不触发布局回调），返回卡片节点。 */
export async function revealPopoverCard(root: ReactTestInstance, contentTestId: string): Promise<ReactTestInstance> {
    const card = popoverCard(root, contentTestId);
    await act(async () => {
        card.props.onLayout({nativeEvent: {layout: {x: 0, y: 0, width: 180, height: 200}}});
        // 高度回填后的重渲染要等 act 的异步段才落定。
        await new Promise(resolve => setImmediate(resolve));
    });
    return card;
}

/** 打开浮窗菜单：点锚点按钮 → 等宿主显隐与量测替身在 act 异步段里落定 → 手动触发卡片 onLayout，返回卡片节点。 */
export async function openPopoverMenu(root: ReactTestInstance, anchorTestId: string, contentTestId: string): Promise<ReactTestInstance> {
    fakeMeasureAnchorViews(root);
    const anchor = root.findAllByProps({testID: anchorTestId}).find(node => typeof node.props.onPress === 'function');
    if (anchor == null) {
        throw new Error(`PopoverMenu anchor ${anchorTestId} has no pressable node`);
    }
    await act(async () => {
        anchor.props.onPress();
        // 宿主的显隐 setState 要等 act 的异步段才落到渲染树（同步 act 出口拿不到新树）。
        await new Promise(resolve => setImmediate(resolve));
    });
    return revealPopoverCard(root, contentTestId);
}

/** 卡片里菜单项文案列表（accessibilityLabel，保持装配顺序；置灰项也带 onPress，照常计入）。 */
export function popoverItemLabels(card: ReactTestInstance): string[] {
    return popoverItemNodes(card).map(node => node.props.accessibilityLabel as string);
}

/** 按文案（accessibilityLabel）找菜单项并按下（直调 onPress，绕过手势 responder）。 */
export function pressPopoverItem(card: ReactTestInstance, label: string): void {
    const item = popoverItemNodes(card, label).at(-1);
    if (item == null) {
        throw new Error(`no popover item labeled ${label}`);
    }
    item.props.onPress();
}
