/**
 * workspace-push spec T-WP8（mobile）——文件浏览器工具栏并排：
 * 传 pullFromParent + pushToParent 时「从上级同步」与「推送到项目工作区」
 * 两个按钮并排渲染；readOnly 模式下两者都隐藏（覆盖类操作不外露）。
 * Step 13 后按钮提纯为 ui/vfs-file-manager 纯组件，mock 路径随之更新。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';

jest.mock('@react-navigation/native', () => ({
    useFocusEffect: () => undefined,
    useIsFocused: () => true,
}));

jest.mock('@/ui/theme/ThemeContext', () => ({
    useTheme: () => ({
        tokens: {
            background: '#000',
            surface: '#111',
            surfaceElevated: '#111',
            border: '#222',
            borderLight: '#222',
            text: '#fff',
            textSecondary: '#ccc',
            textTertiary: '#777',
            primary: '#08f',
            danger: '#f00',
        },
    }),
}))

jest.mock('@/theme/ThemeProvider', () => ({
    useTheme: () => ({
        tokens: {
            background: '#000',
            surface: '#111',
            surfaceElevated: '#111',
            border: '#222',
            borderLight: '#222',
            text: '#fff',
            textSecondary: '#ccc',
            textTertiary: '#777',
            primary: '#08f',
            danger: '#f00',
        },
    }),
}));

jest.mock('@/lib/hooks/useDismissOverlaysOnBlur', () => ({
    useDismissOverlaysOnBlur: () => undefined,
}));

// showToast 引用必须固定（模块级）：hook 的 reload useCallback
// 依赖 showToast，内联 jest.fn() 每次渲染换引用会触发 effect 死循环。
const mockShowToast = jest.fn();
jest.mock('@/components/chrome/ToastHost', () => ({
    useToast: () => ({showToast: mockShowToast}),
}));

// 轻量标记组件：按朗读标签区分 pull / push，testID 直接断言并排渲染与 readOnly 隐藏
jest.mock('@/ui/vfs-file-manager/TemplateSyncButton', () => {
    const {createElement} = require('react') as typeof React;
    return {
        TemplateSyncButton: (props: {label: string}) =>
            createElement('View', {testID: props.label === '从上级同步' ? 'toolbar-pull' : 'toolbar-push'}),
    };
});

jest.mock('@/ui/sheet/BottomSheetMenu', () => ({
    BottomSheetMenu: () => null,
}));

jest.mock('@/ui/vfs-file-manager/DirectoryRuleSheet', () => ({
    DirectoryRuleSheet: () => null,
}));

const mockRuntime = {
    sessions: {pushSessionTemplate: jest.fn(), pullSessionTemplate: jest.fn()},
    workplace: jest.fn(),
    sessionKkv: {
        clearSession: jest.fn(async () => undefined),
        listKeys: jest.fn(async () => []),
    },
};

jest.mock('@/hooks/useRuntime', () => ({
    useRuntime: () => mockRuntime,
}));

import {VfsFileManager} from '@/ui/vfs-file-manager/VfsFileManager';
import {useVfsFileManager} from '@/lib/vfs-file-manager/useVfsFileManager';

function flushPromises(): Promise<void> {
    return new Promise(resolve => setImmediate(resolve));
}

function Host({readOnly}: {readOnly?: boolean}) {
    const fm = useVfsFileManager({
        scope: {kind: 'session', projectId: 'p1', sessionId: 's1'},
        vfs: {list: jest.fn(async () => [])} as never,
        onOpenFile: () => {},
        pullFromParent: {
            scope: {kind: 'session', sessionId: 's1'},
            onPulled: () => {},
        },
        pushToParent: {
            scope: {kind: 'session', sessionId: 's1'},
            onPushed: () => {},
        },
        readOnly,
    });
    return <VfsFileManager fm={fm} />;
}

describe('VfsFileManager 工具栏 pull/push 并排（T-WP8）', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('传 pullFromParent + pushToParent 时两按钮并排；readOnly 隐藏', async () => {
        const mount = async (readOnly?: boolean) => {
            let tree: TestRenderer.ReactTestRenderer | undefined;
            await act(async () => {
                tree = TestRenderer.create(<Host readOnly={readOnly} />);
                await flushPromises();
            });
            if (tree == null) {
                throw new Error('渲染失败');
            }
            return tree;
        };

        const normal = await mount();
        expect(normal.root.findByProps({testID: 'toolbar-pull'})).toBeTruthy();
        expect(normal.root.findByProps({testID: 'toolbar-push'})).toBeTruthy();

        const readonly = await mount(true);
        expect(
            readonly.root.findAllByProps({testID: 'toolbar-pull'}).length,
        ).toBe(0);
        expect(
            readonly.root.findAllByProps({testID: 'toolbar-push'}).length,
        ).toBe(0);
    });
});
