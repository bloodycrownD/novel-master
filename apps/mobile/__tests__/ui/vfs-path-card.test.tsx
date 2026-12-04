/**
 * ui/vfs-file-manager/VfsPathCard：根与中间各级可点跳回并上报路径，当前级不可点且用正文色加粗；
 * 内容比滚动区宽时按多出来的宽度滚到最右。
 */
import React from 'react';
import {describe, expect, it} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {ScrollView, Text} from 'react-native';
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
function sizes(root: TestRenderer.ReactTestInstance, view: number, content: number) {
    act(() => {
        root.findByType(ScrollView).props.onLayout({nativeEvent: {layout: {width: view, height: 48}}});
    });
    act(() => {
        root.findByType(ScrollView).props.onContentSizeChange(content, 48);
    });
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

    it('内容比滚动区宽时，按多出来的宽度滚到最右', () => {
        const root = render(<VfsPathCard rootLabel="全部文件" crumbs={CRUMBS} onGoTo={jest.fn()} />);
        const scrollTo = jest.fn();
        root.findByType(ScrollView).instance.scrollTo = scrollTo;
        sizes(root, 200, 480);
        expect(scrollTo).toHaveBeenCalledWith({x: 280, animated: false});
    });

    it('内容放得下时不滚', () => {
        const root = render(<VfsPathCard rootLabel="全部文件" crumbs={CRUMBS} onGoTo={jest.fn()} />);
        const scrollTo = jest.fn();
        root.findByType(ScrollView).instance.scrollTo = scrollTo;
        sizes(root, 500, 480);
        expect(scrollTo).not.toHaveBeenCalled();
    });
});
