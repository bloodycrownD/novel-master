/**
 * ui/drawer/Drawer：挂载时机、进场动画等面板布局后才起跑、退场后卸载、侧滑手势的进度与关闭阈值。
 */
import React from 'react';
import {describe, expect, it, jest} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {Modal, Text, View} from 'react-native';
import {Drawer} from '@/ui/drawer/Drawer';
import {panCallbacks} from '../../test-utils/gesture-handler-mock';
import {UI_TOKENS, treeText} from '../helpers/ui-test-utils';

jest.mock('@/ui/theme/ThemeContext', () => {
    const {Tokens} = jest.requireActual('@/ui/theme/tokens') as typeof import('@/ui/theme/tokens');
    return {useTheme: () => ({tokens: Tokens.forMode('light')})};
});

jest.mock('react-native-safe-area-context', () => ({
    SafeAreaProvider: ({children}: {children: React.ReactNode}) => children,
    useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0}),
}));

// 仓库的 reanimated 桩不回调 withTiming 的完成函数；这里让它同步完成，才能验「退场播完才卸载」。
jest.mock('react-native-reanimated', () => {
    const actual = jest.requireActual('react-native-reanimated') as typeof import('react-native-reanimated');
    actual.withTiming = (value, _config, finished) => {
        finished?.(true);
        return value;
    };
    return actual;
});

type PanCb = (typeof panCallbacks)[number];

function lastPan(): PanCb {
    const pan = panCallbacks[panCallbacks.length - 1];
    if (!pan) {
        throw new Error('Drawer 没有建造 Pan 手势');
    }
    return pan;
}

function renderDrawer(props: Partial<React.ComponentProps<typeof Drawer>> = {}) {
    const onClose = jest.fn();
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
        renderer = TestRenderer.create(
            <Drawer open onClose={onClose} {...props}>
                <Text>面板内容</Text>
            </Drawer>,
        );
    });
    const update = (open: boolean) => {
        act(() => {
            renderer.update(
                <Drawer open={open} onClose={onClose} {...props}>
                    <Text>面板内容</Text>
                </Drawer>,
            );
        });
    };
    return {renderer, onClose, update};
}

function panel(renderer: TestRenderer.ReactTestRenderer) {
    const panels = renderer.root.findAllByType(View).filter(n => treeText(n).includes('面板内容'));
    // findAll 是前序遍历，最里面那层排在最后。
    return panels[panels.length - 1];
}

/** 面板当前的横向位移（进场后是 0，可能带 -0 号）。 */
function translateX(renderer: TestRenderer.ReactTestRenderer) {
    const transform = styleValue(panel(renderer), 'transform') as {translateX: number}[] | undefined;
    if (!transform) {
        throw new Error('面板没有 transform');
    }
    return transform[transform.length - 1].translateX + 0;
}

/** 面板内联样式里合并后的某个属性值。 */
function styleValue(node: TestRenderer.ReactTestInstance, key: string): unknown {
    const styles: unknown[] = Array.isArray(node.props.style) ? node.props.style : [node.props.style];
    for (const style of styles) {
        if (style && typeof style === 'object' && key in (style as object)) {
            return (style as Record<string, unknown>)[key];
        }
    }
    return undefined;
}

/** 面板布局事件：真机上由 Modal 窗口建立后触发，测试树里要手动发。 */
function firePanelLayout(renderer: TestRenderer.ReactTestRenderer) {
    act(() => {
        for (const node of renderer.root.findAll(n => typeof n.props.onLayout === 'function')) {
            node.props.onLayout({nativeEvent: {layout: {x: 0, y: 0, width: 320, height: 600}}});
        }
    });
}

describe('Drawer', () => {
    beforeEach(() => {
        panCallbacks.length = 0;
    });

    it('未打开时不渲染任何东西', () => {
        const {renderer} = renderDrawer({open: false});
        expect(renderer.toJSON()).toBeNull();
    });

    it('打开后挂在透明 Modal 里，面板宽度封顶 320、底色取 surfaceElevated', () => {
        const {renderer, onClose} = renderDrawer();
        const modal = renderer.root.findByType(Modal);
        expect(modal.props.visible).toBe(true);
        expect(modal.props.transparent).toBe(true);
        act(() => {
            modal.props.onRequestClose();
        });
        expect(onClose).toHaveBeenCalledTimes(1);

        firePanelLayout(renderer);
        const node = panel(renderer);
        expect(styleValue(node, 'width')).toBe(320);
        expect(styleValue(node, 'backgroundColor')).toBe(UI_TOKENS.surfaceElevated);
        // Jest 窗口宽 750：左抽屉进场后 translateX 落到 0。
        act(() => {
            renderer.update(
                <Drawer open onClose={onClose}>
                    <Text>面板内容</Text>
                </Drawer>,
            );
        });
        expect(translateX(renderer)).toBe(0);
    });

    it('打开：面板布局前停在屏幕外，布局后起跑进场动画落到 0', () => {
        const {renderer, update} = renderDrawer();
        expect(translateX(renderer)).toBe(-320);
        firePanelLayout(renderer);
        // 替身的 useAnimatedStyle 只在渲染时求值，赋值后要再渲染一次才能从样式断言。
        update(true);
        expect(translateX(renderer)).toBe(0);
    });

    it('关闭：退场动画播完才卸载 Modal', () => {
        const {renderer, update} = renderDrawer();
        expect(renderer.root.findAllByType(Modal)).toHaveLength(1);
        update(false);
        expect(renderer.toJSON()).toBeNull();
        // 关着的时候不再建新手势。
        expect(panCallbacks).toHaveLength(1);
        update(true);
        expect(renderer.root.findAllByType(Modal)).toHaveLength(1);
    });

    it('左抽屉：向左拖动按距离推进进度，向右拖动不动', () => {
        const {renderer, update} = renderDrawer();
        act(() => {
            lastPan().onUpdate?.({translationX: -160, velocityX: 0});
        });
        update(true);
        expect(translateX(renderer)).toBe(-160);

        act(() => {
            lastPan().onUpdate?.({translationX: 160, velocityX: 0});
        });
        update(true);
        expect(translateX(renderer)).toBe(0);
    });

    it('右抽屉：从右侧进出，向右拖动才推进进度', () => {
        const {renderer, update} = renderDrawer({side: 'right'});
        act(() => {
            lastPan().onUpdate?.({translationX: 160, velocityX: 0});
        });
        update(true);
        expect(translateX(renderer)).toBe(160);
    });

    it('拖过 30% 或甩得够快才关闭，小幅拖动回弹', () => {
        const {renderer, onClose, update} = renderDrawer();
        act(() => {
            lastPan().onEnd?.({translationX: -320 * 0.3, velocityX: 0});
        });
        update(true);
        expect(onClose).not.toHaveBeenCalled();
        expect(translateX(renderer)).toBe(0);

        act(() => {
            lastPan().onEnd?.({translationX: -320 * 0.31, velocityX: 0});
        });
        update(true);
        expect(onClose).toHaveBeenCalledTimes(1);

        act(() => {
            lastPan().onEnd?.({translationX: -8, velocityX: -601});
        });
        update(true);
        expect(onClose).toHaveBeenCalledTimes(2);

        // 朝屏幕内甩（右拖）不算关闭。
        act(() => {
            lastPan().onEnd?.({translationX: 200, velocityX: 601});
        });
        update(true);
        expect(onClose).toHaveBeenCalledTimes(2);
    });
});
