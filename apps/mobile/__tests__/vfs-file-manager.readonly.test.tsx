/**
 * T-PB3：readOnly 模式下无新建/删除/更多菜单入口；点文件进只读预览。
 * 同时守住红线：默认（不传 readOnly）行为与现状完全一致。
 *
 * Step 13 起界面提纯：测试渲染「宿主形态」（调 useVfsFileManager + 渲染
 * ui/vfs-file-manager 纯组件），行为断言面不变。
 */
import {WorkplaceOpsService} from '@novel-master/core/service/workplace';
import React from 'react';
import {describe, expect, it, jest, beforeEach, afterEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';

const mockShowToast = jest.fn();

jest.mock('@react-navigation/native', () => ({
    useFocusEffect: () => undefined,
    useIsFocused: () => true,
    // navigation-container-ref（「移动」入口的编程式导航）经本模块取工厂，给个空 ref。
    createNavigationContainerRef: () => ({current: null}),
}));

jest.mock('../src/ui/theme/ThemeContext', () => ({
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

jest.mock('../src/ui/theme/ThemeContext', () => ({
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

// 行菜单已是锚定在行尾 ⋯ 上的 paper Menu（关闭态也要读安全区 insets，无 provider 的树）。
jest.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0}),
    SafeAreaProvider: ({children}: {children: React.ReactNode}) => children,
}));

jest.mock('@/lib/hooks/common/useDismissOverlaysOnBlur', () => ({
    useDismissOverlaysOnBlur: () => undefined,
}));

jest.mock('@/ui/toast/toast-context', () => ({
    useToast: () => ({showToast: mockShowToast}),
}));

const mockMenuOpenCount = {opened: 0};

jest.mock('../src/ui/sheet/BottomSheetMenu', () => ({
    BottomSheetMenu: ({
        items,
    }: {
        visible: boolean;
        onSelect: (action: string) => void;
        items: {action: string}[];
    }) => {
        // 不看 visible：只按 items 内容计数——行菜单已不是 sheet（readOnly 行不挂 onMenu，
        // 由 vfs-row-menu-* testID 缺失守住）；这里守 more 菜单与「导入形式」sheet：
        // readOnly 下 items 必须全空，任何一张漏网都会被记上。
        if (items.length > 0) {
            mockMenuOpenCount.opened += 1;
        }
        return null;
    },
}));

jest.mock('../src/components/vfs/DirectoryRuleSheet', () => ({
    DirectoryRuleSheet: () => null,
}));

// hook 子树的列表加载经登记表现取（Services.get('vfsList')）：测试 mock 登记表按槽
// 给替身（spec §10.1），读未填槽即抛；vfsList 槽装真实列表装配服务（下方填槽），
// deps 指向同一 list fake，断言面不变。
jest.mock('@/lib/service/registry', () => ({
    Services: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));

import {VfsParts} from '@novel-master/core/service/vfs';
import {VfsRepositoryApi} from '@/lib/service/vfs/impl/vfs-repository.service';
import {VfsFileManager} from '../src/components/vfs/VfsFileManager';
import {useVfsFileManager} from '@/lib/hooks/vfs/useVfsFileManager';
import {VfsListManager} from '@/lib/service/vfs/impl/vfs-list.service';
import {fakeServices} from '../test-utils/fake-services';
import {Path} from '@novel-master/core/common';

// 物理树根目录形态：虚拟目录 + 全局文件（list 为唯一数据源，workplace 不传）。
const list = jest.fn(async () => ({
    ok: true as const,
    value: [
        {path: '/projects', kind: 'directory' as const},
        {path: '/template', kind: 'directory' as const},
        {path: '/meta', kind: 'directory' as const},
        {path: '/readme.md', kind: 'file' as const},
    ],
}));

const onOpenFile = jest.fn();

// 单树 VFS 假件：vfsList 槽的 deps 与 Host 的 vfs 形参共用同一实例（list 是唯一数据源）。
const vfsFake = {
    list,
    relativePath: (path: string, base: string) => Path.relative(base, path),
};

// vfsList 槽装真实装配服务（reloadRows 内部走上面的 list fake）；无 workplace 宿主
// 不传 workplaceRootPath，工厂不会被调——被调即红（测试漏配依赖）。
fakeServices('vfsApi', new VfsRepositoryApi({vfsRepo: {refreshRuleSnapshot: async () => ({ok: true as const, value: undefined})} as never, vfsIoRepo: {} as never, workplaceOps: WorkplaceOpsService, vfsParts: VfsParts}));
fakeServices('vfsList', new VfsListManager({
    vfs: () => vfsFake as never,
    workplace: () => {
        throw new Error('vfs-file-manager.readonly 测试是无 workplace 宿主，workplace 工厂不应被调');
    },
    workplaceOps: WorkplaceOpsService,
}));

function flushPromises(): Promise<void> {
    return new Promise(resolve => setImmediate(resolve));
}

function Host({readOnly}: {readOnly: boolean}) {
    const fm = useVfsFileManager({
        vfs: vfsFake as never,
        rootPath: '/',
        readOnly,
        onOpenFile,
    });
    return <VfsFileManager fm={fm} />;
}

function findOptionalByTestId(
    root: TestRenderer.ReactTestInstance,
    testID: string,
): TestRenderer.ReactTestInstance | undefined {
    try {
        return root.findByProps({testID});
    } catch {
        return undefined;
    }
}

describe('T-PB3: VfsFileManager readOnly 模式（全局文件浏览器）', () => {
    let tree: TestRenderer.ReactTestRenderer | undefined;

    beforeEach(() => {
        list.mockClear();
        onOpenFile.mockClear();
        mockShowToast.mockClear();
        mockMenuOpenCount.opened = 0;
        list.mockResolvedValue({
            ok: true,
            value: [
                {path: '/projects', kind: 'directory' as const},
                {path: '/template', kind: 'directory' as const},
                {path: '/meta', kind: 'directory' as const},
                {path: '/readme.md', kind: 'file' as const},
            ],
        });
    });

    afterEach(() => {
        if (tree != null) {
            act(() => {
                tree!.unmount();
            });
        }
        tree = undefined;
    });

    it('readOnly：无「更多」菜单与行菜单入口，长按不进批量', async () => {
        await act(async () => {
            tree = TestRenderer.create(<Host readOnly />);
            await flushPromises();
        });

        expect(findOptionalByTestId(tree!.root, 'vfs-more-action')).toBeUndefined();
        expect(
            findOptionalByTestId(tree!.root, 'vfs-row-menu-readme.md'),
        ).toBeUndefined();
        expect(
            findOptionalByTestId(tree!.root, 'vfs-row-menu-template'),
        ).toBeUndefined();

        // 长按不挂监听（不进入批量多选）。
        const fileItem = tree!.root.findByProps({
            testID: 'vfs-row-item-readme.md',
        });
        expect(fileItem.props.onLongPress).toBeUndefined();
        // more 菜单与「导入形式」sheet 的 items 全空（T-MM3：导入形式 sheet 也要守住）。
        expect(mockMenuOpenCount.opened).toBe(0);
    });

    it('readOnly：点文件走 onOpenFile（进只读预览），点目录可逐级导航', async () => {
        await act(async () => {
            tree = TestRenderer.create(<Host readOnly />);
            await flushPromises();
        });

        await act(async () => {
            tree!.root
                .findByProps({testID: 'vfs-row-item-readme.md'})
                .props.onPress();
            await flushPromises();
        });
        expect(onOpenFile).toHaveBeenCalledWith('/readme.md');

        await act(async () => {
            tree!.root.findByProps({testID: 'vfs-row-item-template'}).props.onPress();
            await flushPromises();
        });
        expect(list).toHaveBeenCalledWith('/template');
    });

    it('红线：默认（不传 readOnly）「更多」与行菜单入口仍在', async () => {
        await act(async () => {
            tree = TestRenderer.create(<Host readOnly={false} />);
            await flushPromises();
        });

        expect(findOptionalByTestId(tree!.root, 'vfs-more-action')).toBeDefined();
        expect(
            findOptionalByTestId(tree!.root, 'vfs-row-menu-readme.md'),
        ).toBeDefined();
    });
});
