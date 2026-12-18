/**
 * 文件历史屏的路径展示文案（vfs-path-interface §8.2）：标题与还原确认不再露
 * `/projects/.../workplace` 内部段——按归属根换相对显示（核心层 VfsRoots.
 * relativeToOwningRoot），不属于任何业务根时回退文件名（Path.basename）。
 * 还原动作仍用绝对路径（restoreToVersion 收原 path），本套件不点确认。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {Result} from '@novel-master/core/common';
import type {FileHistoryEntry} from '@novel-master/core/model/vfs';
import type {VfsFileHistoryService} from '@novel-master/core/service/vfs';
import type {AppConfirmChoice, AppConfirmRequest} from '@/lib/app-confirm';
import {fakeServices} from '../test-utils/fake-services';

const mockDismiss = jest.fn();

const mockList = jest.fn<VfsFileHistoryService['listHistory']>();
const mockRestore = jest.fn<VfsFileHistoryService['restoreToVersion']>();

// 路由参数可变：归属根用例与「不属于任何业务根」用例各自覆盖。
const mockRouteParams: {path: string} = {path: '/projects/p1/sessions/s9/workplace/notes/a.md'};

jest.mock('@react-navigation/native', () => ({
    useRoute: () => ({params: mockRouteParams}),
}));

jest.mock('@/lib/container', () => ({
    Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));
fakeServices('fileHistoryService', {
    listHistory: mockList,
    restoreToVersion: mockRestore,
});

// 还原确认桥替身：记录 confirm 的文案参数，回填「取消」不真还原。
const mockConfirm = jest.fn<(request: AppConfirmRequest) => Promise<AppConfirmChoice>>();
jest.mock('@/lib/app-confirm', () => ({AppConfirm: {confirm: (request: AppConfirmRequest) => mockConfirm(request)}}));

// 空态/错误态组件引 ui/button（react-native-paper），Jest 下 paper 的 token 表加载
// 即炸；本套件只走正常列表分支，替身成 null 即可。
jest.mock('@/ui/list-card/ListStateView', () => ({ListStateView: () => null}));

const mockShowToast = jest.fn();
jest.mock('@/ui/toast/toast-context', () => ({useToast: () => ({showToast: mockShowToast})}));

jest.mock('@/ui/theme/ThemeContext', () => ({
    useTheme: () => ({
        tokens: {
            background: '#fff',
            surface: '#f8f8f8',
            border: '#ddd',
            borderLight: '#eee',
            text: '#111',
            textSecondary: '#666',
            primary: '#06c',
            danger: '#c00',
        },
    }),
}));

jest.mock('react-native', () => {
    const mockReact = require('react');
    return {
        ActivityIndicator: () => mockReact.createElement('ActivityIndicator'),
        FlatList: ({data, renderItem, keyExtractor, ListEmptyComponent}: {data: unknown[]; renderItem: (args: {item: unknown}) => React.ReactNode; keyExtractor?: (item: unknown, index: number) => string; ListEmptyComponent?: React.ReactNode}) =>
            mockReact.createElement('View', {testID: 'file-history-list'}, [
                ...data.map((item: unknown, index: number) => mockReact.createElement('View', {key: keyExtractor?.(item, index) ?? String(index)}, renderItem({item}))),
                ListEmptyComponent ?? null,
            ]),
        Pressable: ({children, onPress, disabled, testID, ...props}: {children?: React.ReactNode; onPress?: () => void; disabled?: boolean; testID?: string}) =>
            mockReact.createElement('Pressable', {testID, onPress: disabled ? undefined : onPress, ...props}, children),
        StyleSheet: {hairlineWidth: 1, create: (s: object) => s},
        Text: ({children, ...props}: {children?: React.ReactNode}) => mockReact.createElement('Text', props, children),
        View: ({children, testID, ...props}: {children?: React.ReactNode; testID?: string}) => mockReact.createElement('View', {testID, ...props}, children),
    };
});

import {FileHistoryScreen} from '@/screens/files/FileHistoryScreen';

const entry = (version: number, patch: Partial<FileHistoryEntry> = {}) =>
    ({version, mtimeMs: 1_700_000_000_000, status: 'live', isCurrent: version === 2, source: 'user', ...patch}) as unknown as FileHistoryEntry;

function textNodes(root: TestRenderer.ReactTestInstance): string[] {
    return root.findAll(node => Array.isArray(node.props?.children) || typeof node.props?.children === 'string').map(node => node.props.children).filter((c): c is string => typeof c === 'string');
}

async function renderScreen(): Promise<TestRenderer.ReactTestRenderer> {
    let tree!: TestRenderer.ReactTestRenderer;
    await act(async () => {
        tree = TestRenderer.create(<FileHistoryScreen />);
    });
    await act(async () => {
        await Promise.resolve();
    });
    return tree;
}

describe('FileHistoryScreen 路径展示文案（vfs-path-interface §8.2）', () => {
    beforeEach(() => {
        mockRouteParams.path = '/projects/p1/sessions/s9/workplace/notes/a.md';
        mockList.mockReset();
        mockRestore.mockReset();
        mockConfirm.mockReset();
        mockConfirm.mockResolvedValue('cancel');
        mockList.mockResolvedValue(Result.ok([entry(1, {isCurrent: false}), entry(2)]));
    });

    it('标题显示归属根下的相对路径，不露 /projects 内部段', async () => {
        const tree = await renderScreen();
        const texts = textNodes(tree.root).join('\n');
        expect(texts).toContain('notes/a.md');
        expect(texts).not.toContain('/projects');
    });

    it('还原确认文案同样显示相对路径；还原调用仍收绝对路径（取消不触发）', async () => {
        const tree = await renderScreen();
        const restoreBtn = tree.root.findByProps({testID: 'file-history-restore-2'});
        await act(async () => {
            restoreBtn.props.onPress();
            await Promise.resolve();
        });
        expect(mockConfirm).toHaveBeenCalledTimes(1);
        const call = mockConfirm.mock.calls[0]![0] as {message: string};
        expect(call.message).toContain('notes/a.md');
        expect(call.message).not.toContain('/projects');
        // 取消分支：restoreToVersion 不被调。
        expect(mockRestore).not.toHaveBeenCalled();
    });

    it('不属于任何业务根的路径回退显示文件名', async () => {
        mockRouteParams.path = '/loose/file.txt';
        const tree = await renderScreen();
        const texts = textNodes(tree.root).join('\n');
        expect(texts).toContain('file.txt');
        expect(texts).not.toContain('/loose');
    });
});
