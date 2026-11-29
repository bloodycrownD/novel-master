import React from 'react';
import {describe, expect, it, jest} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {Image, Text} from 'react-native';
import MaterialDesignIcons from '@react-native-vector-icons/material-design-icons';
import {ProjectIcon} from '@/features/projects/components/ProjectIcon';
import {Avatar} from '@/ui/avatar/Avatar';
const lightTheme = {
    bgSecondary: '#EEEEEE',
    surfaceVariant: '#DDDDDD',
    text: '#111111',
    primary: '#007AFF',
};
jest.mock('@/theme/tokens', () => ({lightTheme}));

const mockCtx = {
    mode: 'light' as const,
    tokens: lightTheme,
    loaded: true,
    setMode: jest.fn(),
    toggleMode: jest.fn(),
};
jest.mock('@/ui/theme/ThemeContext', () => ({useTheme: () => mockCtx}));
jest.mock('@/utils/entity-icon', () => ({
    EntityIcon: {pick: jest.fn(() => '📚')},
}));

function render(props: React.ComponentProps<typeof ProjectIcon>) {
    let tree!: TestRenderer.ReactTestRenderer;
    act(() => {
        tree = TestRenderer.create(<ProjectIcon {...props} />);
    });
    return tree;
}

describe('ProjectIcon', () => {
    it('有图片引用时原样交给 Avatar 显示图片，不显示 emoji', () => {
        const tree = render({
            projectId: 'p1',
            iconChoice: {kind: 'image', uri: 'file:///files/images/project-icon/p1.jpg?v=42'},
        });
        const image = tree.root.findByType(Avatar).findByType(Image);
        expect(image.props.source).toEqual({
            uri: 'file:///files/images/project-icon/p1.jpg?v=42',
        });
        expect(tree.root.findAllByType(Text)).toHaveLength(0);
    });

    it('图片引用带什么版本后缀就显示什么：两次写入引用不同，交给 Image 的 uri 也不同', () => {
        const first = render({
            projectId: 'p1',
            iconChoice: {kind: 'image', uri: 'file:///files/images/project-icon/p1.jpg?v=1'},
        });
        const second = render({
            projectId: 'p1',
            iconChoice: {kind: 'image', uri: 'file:///files/images/project-icon/p1.jpg?v=2'},
        });
        expect(first.root.findByType(Image).props.source).not.toEqual(
            second.root.findByType(Image).props.source,
        );
    });

    it('Material 图标显示字体图标，颜色取 token 的 primary，不显示图片', () => {
        const tree = render({
            projectId: 'p1',
            iconChoice: {kind: 'material', name: 'ab-testing'},
        });
        const icon = tree.root.findByType(Avatar).findByType(MaterialDesignIcons);
        expect(icon.props.name).toBe('ab-testing');
        expect(icon.props.color).toBe(lightTheme.primary);
        expect(tree.root.findAllByType(Image)).toHaveLength(0);
    });

    it('没有图标选择时显示按项目 id 选出的 emoji，颜色取 token，不显示图片', () => {
        const tree = render({projectId: 'p1', iconChoice: null});
        expect(tree.root.findByType(Text).props.children).toBe('📚');
        expect(tree.root.findByType(Text).props.style[1]).toEqual({
            color: lightTheme.text,
        });
        expect(tree.root.findAllByType(Image)).toHaveLength(0);
    });

    it('图片加载失败时回退到 emoji；换成新的引用后重新尝试加载', () => {
        const tree = render({
            projectId: 'p1',
            iconChoice: {kind: 'image', uri: 'file:///files/images/project-icon/p1.jpg?v=1'},
        });
        act(() => {
            tree.root.findByType(Image).props.onError();
        });
        expect(tree.root.findAllByType(Image)).toHaveLength(0);
        expect(tree.root.findByType(Text).props.children).toBe('📚');

        act(() => {
            tree.update(
                <ProjectIcon
                    projectId="p1"
                    iconChoice={{kind: 'image', uri: 'file:///files/images/project-icon/p1.jpg?v=2'}}
                />,
            );
        });
        expect(tree.root.findByType(Image).props.source).toEqual({
            uri: 'file:///files/images/project-icon/p1.jpg?v=2',
        });
        expect(tree.root.findAllByType(Text)).toHaveLength(0);
    });
});
