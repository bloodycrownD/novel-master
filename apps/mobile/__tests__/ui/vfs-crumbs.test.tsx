/**
 * ui/vfs-file-manager/VfsCrumbs：根级与中间各级可点、上报对应目录，
 * 当前级不可点；各级文本在场，超长时整条中间省略，只有根名时尾部省略。
 */
import React from 'react';
import {describe, expect, it, jest} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {Text} from 'react-native';
import {VfsCrumbs} from '@/ui/vfs-file-manager/VfsCrumbs';
import {UiHost, treeText} from '../helpers/ui-test-utils';

jest.mock('@/ui/theme/ThemeContext', () => {
    const {Tokens} = jest.requireActual('@/ui/theme/tokens') as typeof import('@/ui/theme/tokens');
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
        renderer = TestRenderer.create(<UiHost>{node}</UiHost>);
    });
    return renderer.root;
}

describe('VfsCrumbs', () => {
    it('点根级上报根目录，点中间级上报该层路径，当前级不可点', () => {
        const onGoTo = jest.fn();
        const root = render(<VfsCrumbs title="全部文件" crumbs={CRUMBS} onGoTo={onGoTo} />);
        act(() => {
            root.findByProps({testID: 'chat-crumb-root'}).props.onPress();
        });
        act(() => {
            root.findByProps({testID: 'chat-crumb-projects'}).props.onPress();
        });
        act(() => {
            root.findByProps({testID: 'chat-crumb-大宋残梦'}).props.onPress();
        });
        expect(root.findByProps({testID: 'chat-crumb-卷一'}).props.onPress).toBeUndefined();
        expect(onGoTo.mock.calls).toEqual([['/'], ['/projects'], ['/projects/大宋残梦']]);
    });

    it('根名与各级文本在场；超长在中间省略，只有根名时尾部省略', () => {
        const root = render(<VfsCrumbs title="全部文件" crumbs={CRUMBS} onGoTo={jest.fn()} />);
        const text = treeText(root);
        expect(text).toContain('全部文件');
        for (const crumb of CRUMBS) {
            expect(text).toContain(crumb.label);
        }
        expect(root.findAllByType(Text).find(node => node.props.numberOfLines === 1)?.props.ellipsizeMode).toBe('middle');

        const bare = render(<VfsCrumbs title="全部文件" crumbs={[]} onGoTo={jest.fn()} />);
        expect(bare.findAllByType(Text).find(node => node.props.numberOfLines === 1)?.props.ellipsizeMode).toBe('tail');
    });
});
