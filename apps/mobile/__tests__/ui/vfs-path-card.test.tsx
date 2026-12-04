/**
 * ui/vfs-file-manager/VfsPathCard：根与中间各级可点跳回并上报路径，当前级不可点且用正文色加粗；
 * 内容比滚动区宽时按多出来的宽度滚到最右。
 */
import React from 'react';
import {describe, expect, it} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {ScrollView, Text, View} from 'react-native';
import {VfsPathCard} from '@/ui/vfs-file-manager/VfsPathCard';
import {treeText} from '../helpers/ui-test-utils';

jest.mock('@/ui/theme/ThemeContext', () => {
    const {Tokens} = jest.requireActual(
        '@/ui/theme/tokens',
    ) as typeof import('@/ui/theme/tokens');
    return {useTheme: () => ({tokens: Tokens.forMode('light')})};
});

const CRUMBS = [
    {label: 'projects', path: '/projects'},
    {label: '大宋残梦', path: '/projects/大宋残梦'},
    {label: '卷一', path: '/projects/大宋残梦/卷一'},
];

function render(node: React.ReactElement) {
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
        renderer = TestRenderer.create(node);
    });
    return renderer.root;
}

/** 滚动等一帧再执行（见组件）：量完尺寸后把这一帧跑掉。 */
/** 各级自己量出的宽度（按路径），以及滚动区宽度。 */
function sizes(root: TestRenderer.ReactTestInstance, widths: Record<string, number>, view: number) {
    act(() => {
        root.findByType(ScrollView).props.onLayout({nativeEvent: {layout: {width: view, height: 48}}});
    });
    for (const [path, width] of Object.entries(widths)) {
        const node = root.findAllByProps({testID: `vfs-path-card-crumb-${path}`})[0];
        act(() => {
            node.props.onLayout({nativeEvent: {layout: {width, height: 20}}});
        });
    }
    act(() => {
        jest.runOnlyPendingTimers();
    });
}

describe('VfsPathCard', () => {
    beforeEach(() => {
        jest.useFakeTimers();
    });

    it('从根到当前级逐级排列', () => {
        const root = render(<VfsPathCard rootLabel="全部文件" crumbs={CRUMBS} onGoTo={jest.fn()} />);
        expect(treeText(root)).toContain('全部文件');
        for (const crumb of CRUMBS) {
            expect(root.findAllByProps({testID: `vfs-path-card-crumb-${crumb.label}`}).length).toBeGreaterThan(0);
        }
    });

    it('点根回到根目录，点中间级跳到该层，点当前级不上报', () => {
        const onGoTo = jest.fn();
        const root = render(<VfsPathCard rootLabel="全部文件" crumbs={CRUMBS} onGoTo={onGoTo} />);
        act(() => {
            root.findByProps({testID: 'vfs-path-card-root'}).props.onPress();
        });
        act(() => {
            root.findByProps({testID: 'vfs-path-card-crumb-projects'}).findAllByType(Text)[0].props.onPress();
        });
        expect(root.findByProps({testID: 'vfs-path-card-crumb-卷一'}).findAllByType(Text)[0].props.onPress).toBeUndefined();
        expect(onGoTo.mock.calls).toEqual([['/'], ['/projects']]);
    });

    it('在根目录时只有根一级且不可点', () => {
        const onGoTo = jest.fn();
        const root = render(<VfsPathCard rootLabel="全部文件" crumbs={[]} onGoTo={onGoTo} />);
        const chip = root.findByProps({testID: 'vfs-path-card-root'});
        expect(chip.props.onPress).toBeUndefined();
        expect(root.findAllByType(ScrollView).length).toBe(0);
    });

    it('各级宽度之和超过滚动区时，按多出来的宽度滚到最右，容器宽度写成各级之和', () => {
        const root = render(<VfsPathCard rootLabel="全部文件" crumbs={CRUMBS} onGoTo={jest.fn()} />);
        const scrollTo = jest.fn();
        root.findByType(ScrollView).instance.scrollTo = scrollTo;
        // 中间各级各 100 宽，分隔箭头不在测试里量，只验证算法：100 + 100 + 60 + 12 = 272。
        sizes(root, {'projects': 100, '大宋残梦': 100, '卷一': 60}, 200);
        expect(scrollTo).toHaveBeenCalledWith({x: 72, animated: false});
        expect(root.findByType(ScrollView).props.contentContainerStyle[1]).toEqual({width: 272});
    });

    it('容器的内容尺寸通知晚一拍（仍报上一级的宽度）时，照样滚到位', () => {
        let renderer!: TestRenderer.ReactTestRenderer;
        act(() => {
            renderer = TestRenderer.create(<VfsPathCard rootLabel="全部文件" crumbs={CRUMBS.slice(0, 2)} onGoTo={jest.fn()} />);
        });
        const root = renderer.root;
        const scrollTo = jest.fn();
        root.findByType(ScrollView).instance.scrollTo = scrollTo;
        sizes(root, {'projects': 80, '大宋残梦': 80}, 200);
        expect(scrollTo).not.toHaveBeenCalled();
        // 进入更深一级：容器通知没来（组件根本不监听它），只有新一级量出了宽度。
        act(() => {
            renderer.update(<VfsPathCard rootLabel="全部文件" crumbs={CRUMBS} onGoTo={jest.fn()} />);
        });
        act(() => {
            root.findByProps({testID: 'vfs-path-card-crumb-卷一'}).findAllByType(View)[0].props.onLayout({nativeEvent: {layout: {width: 60, height: 20}}});
        });
        act(() => {
            jest.runOnlyPendingTimers();
        });
        expect(scrollTo).toHaveBeenCalledWith({x: 32, animated: false});
    });

    it('内容放得下时不滚', () => {
        const root = render(<VfsPathCard rootLabel="全部文件" crumbs={CRUMBS} onGoTo={jest.fn()} />);
        const scrollTo = jest.fn();
        root.findByType(ScrollView).instance.scrollTo = scrollTo;
        sizes(root, {'projects': 100, '大宋残梦': 60, '卷一': 60}, 500);
        expect(scrollTo).not.toHaveBeenCalled();
    });
});
