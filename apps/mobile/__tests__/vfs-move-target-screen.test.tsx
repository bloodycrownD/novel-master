/**
 * VfsMoveTargetScreen（批量移动的目标目录选择页，风格稿 skill-forms 3A）行为测试：
 * - 就是文件浏览器那套：路径卡片（根一级 = 宿主给的 rootLabel）+ 浏览器目录行；
 * - 选择模式只列文件夹、不显示文件；面包屑与行名只出现相对当前根的路径
 *   （整棵树里找不到内部完整路径）；
 * - 被移动项自身子树的目录置灰、不可进入；当前位置是原位置时「移到这里」置灰；
 * - 「移到这里」走确认回调槽回宿主执行移动并退出本页；
 * - 头部返回键在子目录时逐级上翻（useVfsBackNavigation），根目录才退出。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {AppError, Result} from '@novel-master/core/common';
import {Path} from '@novel-master/core/common';
import {coreT} from '@/lib/utils/i18n/core';
import {treeText} from './helpers/ui-test-utils';
// 对象装配改道（原核心包出口单例 VfsParts / WorkplaceOpsService 随「两端不引核心包
// 实例」退役）：VfsRepositoryApi / VfsListManager 的零件与规则依赖改走核心常驻行。
import {VfsRepositoryApi} from '@/lib/service/vfs/impl/vfs-repository.service';
import {vfsMoveTargetSlot} from '@/lib/hooks/vfs/vfs-move-target-callback';

// 屏幕与浏览器 hook 已切登记表取件（spec §10.1/§10.4）：mock registry + fake-services
// 槽（屏幕取 skills 行、useVfsDirNavigation 取 vfsList 行），读未填槽即抛；旧
// services / runtime-holder mock 随 C4 退役。
jest.mock('@/lib/container', () => ({
    Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));

const mockShowToast = jest.fn();
jest.mock('@/ui/toast/toast-context', () => ({useToast: () => ({showToast: mockShowToast})}));
jest.mock('react-native-safe-area-context', () => ({...jest.requireActual('react-native-safe-area-context'), useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));

const TOKENS = {background: '#fff', surface: '#f8f8f8', surfaceElevated: '#fff', text: '#111', textSecondary: '#666', textTertiary: '#999', border: '#ddd', borderLight: '#eee', primary: '#007aff', danger: '#f00', alwaysWhite: '#fff', radiusFull: 999, menuCornerRadius: 12, tabBarBackground: '#fff', scrimMenu: '#000', surfaceVariant: '#eee', fieldCornerRadius: 10};
jest.mock('@/ui/theme/ThemeContext', () => ({useTheme: () => ({tokens: TOKENS})}));

const mockNavigate = jest.fn();
const mockGoBack = jest.fn();
const mockSetOptions = jest.fn();
const mockNav = {navigate: mockNavigate, goBack: mockGoBack, setOptions: mockSetOptions};
let mockRouteParams: {rootPath: string; originDir: string; blockedPaths: string[]; rootLabel: string} = {rootPath: '/', originDir: '/', blockedPaths: [], rootLabel: '润色'};

jest.mock('@react-navigation/native', () => {
    const mockReact = require('react');
    return {
        useNavigation: () => mockNav,
        useIsFocused: () => true,
        useRoute: () => ({params: mockRouteParams}),
        useFocusEffect: (cb: () => void | (() => void)) => {
            mockReact.useEffect(cb, [cb]);
        },
        // navigation-container-ref（hook 链经它取编程式导航工厂），给个空 ref。
        createNavigationContainerRef: () => ({current: null}),
    };
});

const headerOverrides: Array<Record<string, unknown> | undefined> = [];
jest.mock('@/components/context/HeaderContext', () => ({
    useStackOverrideSetter: () => (override: Record<string, unknown> | undefined) => headerOverrides.push(override),
}));

/** fake Vfs：技能子树两目录一文件；read 按「真实存在性」返回（runBatchMove 不在本页跑，仅浏览）。 */
const ROOT = '/meta/skills/outline';
const listByPath: Record<string, {path: string; kind: 'file' | 'directory'; relativePath?: string}[]> = {
    [ROOT]: [
        {path: `${ROOT}/参考资料`, kind: 'directory', relativePath: '参考资料'},
        {path: `${ROOT}/第一章`, kind: 'directory', relativePath: '第一章'},
        {path: `${ROOT}/SKILL.md`, kind: 'file', relativePath: 'SKILL.md'},
    ],
    [`${ROOT}/参考资料`]: [{path: `${ROOT}/参考资料/notes.md`, kind: 'file', relativePath: 'notes.md'}],
};

const mockFakeVfs = {
    list: jest.fn(async (path: string) => ({ok: true as const, value: listByPath[path] ?? []})),
    relativePath: (path: string, base: string) => Path.relative(base, path),
    read: jest.fn(async (path: string) => (path.endsWith('.md') ? {ok: true as const, value: {path, content: 'x', version: 1, mtimeMs: 0}} : {ok: false as const, error: new AppError('VFS_IS_DIRECTORY', {path})})),
    delete: jest.fn(async () => Result.ok(undefined)),
    renamePath: jest.fn(async () => ({ok: true as const, value: undefined})),
    renamePrefix: jest.fn(async () => ({ok: true as const, value: undefined})),
};

import {VfsMoveTargetScreen} from '@/screens/files/VfsMoveTargetScreen';
import {fakeServices} from '../test-utils/fake-services';
import {VfsListManager} from '@/lib/service/vfs/impl/vfs-list.service';

// skills 行：屏幕经 Container.get('skills').vfs() 现取单树 VFS（与技能详情页同一出口），
// 断言仍落 mockFakeVfs 的调用记录（面包屑与行渲染不变）。
fakeServices('skills', {vfs: () => mockFakeVfs});
// vfsList 行：真类零参构造（对象装配拍板②，依赖经类内取值属性现取）+ 槽给字面量
// 假 deps（spec §10.2）——本页无 workplace，reloadRows 走 vfs.list 权威源分支，行映射
// 与 orphan 排序走真实现；workplace 分支本页不可达，给空壳。workplaceOps / vfsParts
// 随原核心包出口单例退役改走核心常驻行（真行零装配直用）。
fakeServices('vfsRepository', {refreshRuleSnapshot: async () => ({ok: true as const, value: undefined})} as never);
fakeServices('vfsIoRepository', {} as never);
fakeServices('vfsApi', new VfsRepositoryApi());
fakeServices('vfs', (() => mockFakeVfs) as never);
fakeServices('workplace', (() => ({})) as never);
fakeServices('vfsList', new VfsListManager());

function has(root: TestRenderer.ReactTestInstance, testID: string) {
    return root.findAll(n => n.props && n.props.testID === testID).length > 0;
}

/** 胶囊按钮节点（置灰时 onPress 被卸掉，断言走 accessibilityState）。 */
function capsuleButton(root: TestRenderer.ReactTestInstance): TestRenderer.ReactTestInstance {
    const nodes = root.findAll(n => n.props && n.props.testID === 'vfs-move-target-move-here' && n.props.accessibilityState != null);
    expect(nodes.length).toBeGreaterThanOrEqual(1);
    return nodes[0];
}

async function flush() {
    await act(async () => {
        for (let i = 0; i < 6; i++) {
            await Promise.resolve();
        }
    });
}

async function render() {
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
        renderer = TestRenderer.create(<VfsMoveTargetScreen />);
        await Promise.resolve();
        await Promise.resolve();
    });
    await flush();
    return renderer;
}

async function press(root: TestRenderer.ReactTestInstance, testID: string) {
    const node = root.findAll(n => n.props && n.props.testID === testID && typeof n.props.onPress === 'function')[0]!;
    await act(async () => {
        node.props.onPress();
    });
    await flush();
}

beforeEach(() => {
    jest.clearAllMocks();
    headerOverrides.length = 0;
    vfsMoveTargetSlot.take();
    mockRouteParams = {rootPath: ROOT, originDir: ROOT, blockedPaths: [`${ROOT}/第一章`], rootLabel: '润色'};
});

describe('VfsMoveTargetScreen（移动目标目录页，风格稿 3A）', () => {
    it('只列文件夹不显示文件；面包屑与行名不含内部完整路径', async () => {
        const renderer = await render();

        expect(has(renderer.root, 'vfs-row-参考资料')).toBe(true);
        expect(has(renderer.root, 'vfs-row-第一章')).toBe(true);
        expect(has(renderer.root, 'vfs-row-SKILL.md')).toBe(false);
        // 根一级显示宿主给的 rootLabel；整棵树的可见文字里没有任何绝对路径。
        expect(has(renderer.root, 'vfs-path-card-root')).toBe(true);
        expect(treeText(renderer.root)).not.toContain('/meta/skills');
    });

    it('被移动项自身子树的目录置灰不可进；当前位置是原位置时「移到这里」置灰', async () => {
        const renderer = await render();

        // ListCard 组件实例的 props：置灰目录 disabled=true（Pressable 层的 accessibilityState 由行组件自己的断言覆盖）。
        const blocked = renderer.root.findAll(n => n.props && n.props.testID === 'vfs-row-item-第一章')[0]!;
        expect(blocked.props.disabled).toBe(true);
        const allowed = renderer.root.findAll(n => n.props && n.props.testID === 'vfs-row-item-参考资料')[0]!;
        expect(allowed.props.disabled).toBe(false);

        // 原位置：胶囊置灰。
        expect(capsuleButton(renderer.root).props.accessibilityState).toEqual({disabled: true});
    });

    it('进入子目录后胶囊可用；确认走回调槽回宿主并退出本页', async () => {
        const confirm = jest.fn();
        vfsMoveTargetSlot.set(confirm);
        const renderer = await render();

        await press(renderer.root, 'vfs-row-item-参考资料');

        // 面包屑出现相对一级；胶囊解禁。
        expect(has(renderer.root, 'vfs-path-card-crumb-参考资料')).toBe(true);
        expect(capsuleButton(renderer.root).props.accessibilityState).toEqual({disabled: false});

        await act(async () => {
            capsuleButton(renderer.root).props.onPress();
        });
        await flush();

        expect(confirm).toHaveBeenCalledWith(`${ROOT}/参考资料`);
        expect(mockGoBack).toHaveBeenCalled();
    });

    it('头部返回键在子目录时逐级上翻，根目录才退出', async () => {
        const renderer = await render();

        // 顶栏由 useVfsBackNavigation 写：标题「移动到」+ 返回键上翻。
        expect(headerOverrides.at(-1)?.title).toBe(coreT({key: 'ui.vfs.move_title'}));
        expect(typeof headerOverrides.at(-1)?.onBack).toBe('function');

        await press(renderer.root, 'vfs-row-item-参考资料');
        await act(async () => {
            (headerOverrides.at(-1)!.onBack as () => void)();
        });
        await flush();

        // 上翻回根：面包屑只剩根一级、胶囊回到置灰。
        expect(has(renderer.root, 'vfs-path-card-crumb-参考资料')).toBe(false);
        expect(capsuleButton(renderer.root).props.accessibilityState).toEqual({disabled: true});
    });

    it('确认回调槽空（进程被回收后的路由恢复）直接退回', async () => {
        const renderer = await render();

        await flush();
        expect(mockGoBack).toHaveBeenCalled();
    });
});
