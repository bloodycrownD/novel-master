/**
 * workspace-push spec T-WP8（mobile）——文件浏览器工具栏并排：
 * 传 pullFromParent + pushToParent 时「从上级同步」与「推送到项目工作区」
 * 两个按钮并排渲染；readOnly 模式下两者都隐藏（覆盖类操作不外露）。
 * Step 13 后按钮提纯为 ui/vfs-file-manager 纯组件，mock 路径随之更新。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {Path} from '@novel-master/core/common';

jest.mock('@react-navigation/native', () => ({
    useFocusEffect: () => undefined,
    useIsFocused: () => true,
    // navigation-container-ref（「移动」入口的编程式导航）经本模块取工厂，给个空 ref。
    createNavigationContainerRef: () => ({current: null}),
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
}));

jest.mock('@/lib/hooks/common/useDismissOverlaysOnBlur', () => ({
    useDismissOverlaysOnBlur: () => undefined,
}));

// showToast 引用必须固定（模块级）：hook 的 reload useCallback
// 依赖 showToast，内联 jest.fn() 每次渲染换引用会触发 effect 死循环。
const mockShowToast = jest.fn();
jest.mock('@/ui/toast/toast-context', () => ({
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

jest.mock('@/components/vfs/DirectoryRuleSheet', () => ({
    DirectoryRuleSheet: () => null,
}));

// 树内 hook 已切 registry 取件（spec §10.1）：Container.get 接 fake-services 槽，读未填槽即抛；
// 旧 runtime-holder mock 已随迁移删除（vfs/workplace 现经宿主 props 传入，不再经 holder）。
jest.mock('@/lib/container', () => ({
    Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));

import {VfsParts} from '@novel-master/core/service/vfs';
import {VfsRepositoryApi} from '@/lib/service/vfs/impl/vfs-repository.service';
import {VfsFileManager} from '@/components/vfs/VfsFileManager';
import {useVfsFileManager} from '@/lib/hooks/vfs/useVfsFileManager';
import {fakeServices} from '../test-utils/fake-services';
import {VfsListManager} from '@/lib/service/vfs/impl/vfs-list.service';
import {WorkplaceOpsService, type WorkplacePort} from '@novel-master/core/service/workplace';

// 挂载即触两条 registry 读：useVfsFileManager 的 files.unifiedToolTurnEnabled()（会话子树开关，
// 给真开关的镜像值）与 useVfsDirNavigation 挂载 effect 的 vfsList.reloadRows（真工厂 + 字面量假
// deps，spec §10.1；空列表收场——本套件只钉工具栏并排，行集合不参与断言）。workplace 工厂本
// 用例不触（Host 不传）；fakeVfs 与 Host 的 vfs prop 共用同一 fake（对齐 breadcrumb 套件打法）。
const fakeVfs = {list: jest.fn(async () => ({ok: true as const, value: []})), relativePath: (path: string, base: string) => Path.relative(base, path)};
fakeServices('files', {unifiedToolTurnEnabled: () => true});
fakeServices('vfsApi', new VfsRepositoryApi({vfsRepository: {refreshRuleSnapshot: async () => ({ok: true as const, value: undefined})} as never, vfsIoRepository: {} as never, workplaceOps: WorkplaceOpsService, vfsParts: VfsParts}));
fakeServices('vfsList', new VfsListManager({vfs: () => fakeVfs as never, workplace: jest.fn() as unknown as (rootPath: string) => WorkplacePort, workplaceOps: WorkplaceOpsService}));

function flushPromises(): Promise<void> {
    return new Promise(resolve => setImmediate(resolve));
}

function Host({readOnly}: {readOnly?: boolean}) {
    const fm = useVfsFileManager({
        rootPath: '/',
        sessionId: 's1',
        vfs: fakeVfs as never,
        onOpenFile: () => {},
        pullFromParent: {
            sessionId: 's1',
            onPulled: () => {},
        },
        pushToParent: {
            sessionId: 's1',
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
