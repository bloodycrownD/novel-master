/**
 * ui/ 组件渲染测试的公共件：浅色 token、treeText、
 * paper 的 Provider + Portal.Host 外壳（Dialog 经 Portal 渲染必须有宿主）。
 * useTheme 的 jest.mock 写在各测试文件顶部（必须内联、且要提升到 import 之前，放这里不生效）。
 */
import React, {type ReactNode} from 'react';
import type {ReactTestInstance} from 'react-test-renderer';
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
