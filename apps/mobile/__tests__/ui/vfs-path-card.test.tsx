/**
 * ui/vfs-file-manager/VfsPathCard：根与中间各级可点跳回并上报路径，当前级不可点且用正文色加粗。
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

describe('VfsPathCard', () => {
    it('从根到当前级逐级排列', () => {
        const root = render(<VfsPathCard rootLabel="文件浏览器" crumbs={CRUMBS} onGoTo={jest.fn()} />);
        expect(treeText(root)).toContain('文件浏览器');
        for (const crumb of CRUMBS) {
            expect(root.findAllByProps({testID: `vfs-path-card-crumb-${crumb.label}`}).length).toBeGreaterThan(0);
        }
    });

    it('点根回到根目录，点中间级跳到该层，点当前级不上报', () => {
        const onGoTo = jest.fn();
        const root = render(<VfsPathCard rootLabel="文件浏览器" crumbs={CRUMBS} onGoTo={onGoTo} />);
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
        const root = render(<VfsPathCard rootLabel="文件浏览器" crumbs={[]} onGoTo={onGoTo} />);
        const chip = root.findByProps({testID: 'vfs-path-card-root'});
        expect(chip.props.onPress).toBeUndefined();
        act(() => {
            chip.props.onPress?.();
        });
        expect(onGoTo).not.toHaveBeenCalled();
    });

    it('路径变长时滚到最右，当前级可见', () => {
        const root = render(<VfsPathCard rootLabel="文件浏览器" crumbs={CRUMBS} onGoTo={jest.fn()} />);
        const scrollToEnd = jest.fn();
        root.findByType(ScrollView).instance.scrollToEnd = scrollToEnd;
        act(() => {
            root.findByType(ScrollView).props.onContentSizeChange(800, 48);
        });
        expect(scrollToEnd).toHaveBeenCalledWith({animated: false});
    });
});
