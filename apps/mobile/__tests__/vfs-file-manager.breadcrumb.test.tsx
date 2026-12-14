import React from 'react';
import {describe, expect, it, jest, beforeEach, afterEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {Path} from '@novel-master/core/common';
import {fakeServices} from '../test-utils/fake-services';
import {VfsRepositoryApi} from '@/lib/service/vfs/impl/vfs-repository.service';
import {VfsListManager} from '@/lib/service/vfs/impl/vfs-list.service';

// 树内 hook 已切 registry 取件（spec §10.1）：Container.get 接 fake-services 槽，读未填槽即抛。
jest.mock('@/lib/container', () => ({
    Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));

const mockShowToast = jest.fn();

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

jest.mock('@/ui/toast/toast-context', () => ({
    useToast: () => ({showToast: mockShowToast}),
}));

jest.mock('@/ui/sheet/BottomSheetMenu', () => ({
    BottomSheetMenu: () => null,
}));

jest.mock('@/components/vfs/DirectoryRuleSheet', () => ({
    DirectoryRuleSheet: () => null,
}));

jest.mock('@/components/vfs/FileReferencePicker', () => ({
    FileReferencePicker: () => null,
}));

import {VfsFileManager} from '@/components/vfs/VfsFileManager';
import {useVfsFileManager} from '@/lib/hooks/vfs/useVfsFileManager';

// 物理树 list 的 mock：每层目录返回一个子目录行，带 label 的行模拟
// 项目/会话名（物理树 list 对 /projects/{pid}、/projects/{pid}/sessions/{sid}
// 的合成行携带 label；/projects、sessions 等中间目录行不带 label）。
const listByPath: Record<
    string,
    {path: string; kind: 'directory'; label?: string}[]
> = {
    '/': [{path: '/projects', kind: 'directory'}],
    '/projects': [{path: '/projects/p1', kind: 'directory', label: '我的小说'}],
    '/projects/p1': [{path: '/projects/p1/sessions', kind: 'directory'}],
    '/projects/p1/sessions': [
        {path: '/projects/p1/sessions/s9', kind: 'directory', label: '第三章草稿'},
    ],
};
const list = jest.fn(async (path: string) => ({
    ok: true as const,
    value: listByPath[path] ?? [],
}));
const fakeVfs = {
    list,
    relativePath: (path: string, base: string) => Path.relative(base, path),
};

// vfsApi / vfsList 槽用零参真实例（对象装配拍板②：依赖改类内取值属性现取），
// 行 deps 改逐槽登记：vfs 槽给同一 fakeVfs（label 累积与行映射走真 vfsList 服务，
// 断言仍落 fakeVfs.list 的调用记录上，Host 的 vfs prop 与槽引用同一假件）；
// workplace 工厂本用例不触（Host 不传 workplace）；vfsApi 的 vfsRepository / vfsIoRepository
// 槽给字面量假件（本用例只触 refreshRuleSnapshot）。
fakeServices('vfsRepository', {refreshRuleSnapshot: async () => ({ok: true as const, value: undefined})} as never);
fakeServices('vfsIoRepository', {} as never);
// vfs / workplace 条目是工厂方法（runtime.vfs(): VfsPort）：vfs 槽给返回同一
// fakeVfs 的工厂（Host 的 vfs prop 与槽产物同引用），workplace 工厂本用例不触
// （Host 不传 workplace，workplaceRootPath 恒 undefined）。
fakeServices('vfs', () => fakeVfs as never);
fakeServices('workplace', () => ({}) as never);
fakeServices('vfsApi', new VfsRepositoryApi());
fakeServices('vfsList', new VfsListManager());

function flushPromises(): Promise<void> {
    return new Promise(resolve => setImmediate(resolve));
}

function currentPathText(tree: TestRenderer.ReactTestRenderer): string {
    const node = tree.root.findAllByProps({testID: 'vfs-current-path'})[0];
    expect(node).toBeDefined();
    return node.props.children as string;
}

function Host() {
    const fm = useVfsFileManager({
        vfs: fakeVfs as never,
        onOpenFile: jest.fn(),
        rootPath: '/',
        readOnly: true,
    });
    return <VfsFileManager fm={fm} />;
}

/**
 * mobile/G-1 用例①：list 返回带 label 的合成目录行后，
 * labelByPathRef 逐层累积，顶栏路径逐段替换为展示名。
 * 顺带断言 mapVfsListEntry 的 label 回退分支（行名用 label 而非 basename）。
 */
describe('VfsFileManager 顶栏面包屑 label 替换（readOnly 物理树）', () => {
    let tree: TestRenderer.ReactTestRenderer | undefined;

    beforeEach(() => {
        list.mockClear();
        mockShowToast.mockClear();
    });

    afterEach(() => {
        if (tree != null) {
            act(() => {
                tree!.unmount();
            });
        }
        tree = undefined;
    });

    it('进入带 label 的目录后，顶栏路径逐段替换为展示名', async () => {
        await act(async () => {
            tree = TestRenderer.create(<Host />);
            await flushPromises();
        });
        expect(currentPathText(tree!)).toBe('/');

        // 进入 /projects（无 label 的普通目录行）：顶栏保持原文。
        await act(async () => {
            tree!.root.findByProps({testID: 'vfs-row-item-projects'}).props.onPress();
            await flushPromises();
        });
        expect(currentPathText(tree!)).toBe('/projects');
        expect(list).toHaveBeenCalledWith('/projects');

        // /projects 的子行带 label「我的小说」：mapVfsListEntry 以 label
        // 作为行名（回退分支），点击进入该目录。
        const projectRow = tree!.root.findByProps({
            testID: 'vfs-row-item-我的小说',
        });
        await act(async () => {
            projectRow.props.onPress();
            await flushPromises();
        });
        // labelByPathRef 已累积 /projects/p1 → 我的小说，顶栏替换该段。
        expect(currentPathText(tree!)).toBe('/projects/我的小说');

        // sessions 是不带 label 的中间目录：顶栏该段保持原文。
        const sessionsRow = tree!.root.findByProps({
            testID: 'vfs-row-item-sessions',
        });
        await act(async () => {
            sessionsRow.props.onPress();
            await flushPromises();
        });
        expect(currentPathText(tree!)).toBe('/projects/我的小说/sessions');

        // 再进一层具体会话（label「第三章草稿」）：两段同时替换。
        const sessionRow = tree!.root.findByProps({
            testID: 'vfs-row-item-第三章草稿',
        });
        await act(async () => {
            sessionRow.props.onPress();
            await flushPromises();
        });
        expect(currentPathText(tree!)).toBe(
            '/projects/我的小说/sessions/第三章草稿',
        );
    });
});
