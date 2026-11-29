/**
 * ui/avatar/Avatar：有图显示图片、无图显示兜底内容，尺寸与配色取 props / token。
 */
import React from 'react';
import {describe, expect, it} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {Image, Text, View} from 'react-native';
import {Avatar} from '@/ui/avatar/Avatar';
import {UI_TOKENS, treeText} from '../helpers/ui-test-utils';

jest.mock('@/ui/theme/ThemeContext', () => {
    const {Tokens} = jest.requireActual(
        '@/ui/theme/tokens',
    ) as typeof import('@/ui/theme/tokens');
    return {useTheme: () => ({tokens: Tokens.forMode('light')})};
});

function render(node: React.ReactElement) {
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
        renderer = TestRenderer.create(node);
    });
    return renderer.root;
}

const BOX = {
    width: 40,
    height: 40,
    borderRadius: 10,
    backgroundColor: UI_TOKENS.surfaceVariant,
};

describe('Avatar', () => {
    it('有图：渲染 Image 并铺满容器，不渲染兜底内容', () => {
        const root = render(
            <Avatar
                source={{uri: 'file:///icons/p1.jpg'}}
                fallback={<Text>📚</Text>}
            />,
        );
        const image = root.findByType(Image);
        expect(image.props.source).toEqual({uri: 'file:///icons/p1.jpg'});
        expect(image.props.style).toEqual({width: '100%', height: '100%'});
        expect(root.findAllByType(Text)).toHaveLength(0);
        const box = root.findByType(View);
        expect(box.props.style[1]).toEqual(BOX);
    });

    it('无图：渲染兜底内容，容器 40dp 正方形、圆角 10、底色 surfaceVariant', () => {
        const root = render(<Avatar fallback={<Text>📚</Text>} />);
        expect(root.findAllByType(Image)).toHaveLength(0);
        expect(treeText(root)).toBe('📚');
        expect(root.findByType(View).props.style[1]).toEqual(BOX);
    });

    it('自定义尺寸按四分之一取圆角', () => {
        const root = render(<Avatar size={64} fallback={<Text>📖</Text>} />);
        expect(root.findByType(View).props.style[1]).toEqual({
            width: 64,
            height: 64,
            borderRadius: 16,
            backgroundColor: UI_TOKENS.surfaceVariant,
        });
    });

    it('图片加载失败：切到兜底内容；换一个来源后重新尝试加载', () => {
        let renderer!: TestRenderer.ReactTestRenderer;
        act(() => {
            renderer = TestRenderer.create(
                <Avatar
                    source={{uri: 'file:///icons/p1.jpg?v=1'}}
                    fallback={<Text>📚</Text>}
                />,
            );
        });
        act(() => {
            renderer.root.findByType(Image).props.onError();
        });
        expect(renderer.root.findAllByType(Image)).toHaveLength(0);
        expect(treeText(renderer.root)).toBe('📚');

        act(() => {
            renderer.update(
                <Avatar
                    source={{uri: 'file:///icons/p1.jpg?v=2'}}
                    fallback={<Text>📚</Text>}
                />,
            );
        });
        expect(renderer.root.findByType(Image).props.source).toEqual({
            uri: 'file:///icons/p1.jpg?v=2',
        });
        expect(renderer.root.findAllByType(Text)).toHaveLength(0);
    });

    it('同一个来源重渲染不会自己从失败里恢复', () => {
        let renderer!: TestRenderer.ReactTestRenderer;
        const node = (
            <Avatar
                source={{uri: 'file:///icons/p1.jpg'}}
                fallback={<Text>📚</Text>}
            />
        );
        act(() => {
            renderer = TestRenderer.create(node);
        });
        act(() => {
            renderer.root.findByType(Image).props.onError();
        });
        act(() => {
            renderer.update(
                <Avatar
                    source={{uri: 'file:///icons/p1.jpg'}}
                    fallback={<Text>📖</Text>}
                />,
            );
        });
        expect(renderer.root.findAllByType(Image)).toHaveLength(0);
        expect(treeText(renderer.root)).toBe('📖');
    });
});
