/**
 * T-M4（Step 9）：VfsRow 卡片行渲染——图标块（目录 folder / 文件
 * file-document-outline）、标题、副标题、徽标；徽标与副标题文案经 VfsRowMapper
 * 映射后与改前一致（目录 开启/关闭 + 文件数，文件 隐藏/展示/跟随 + 纳入·展示）。
 */
import {afterEach, describe, expect, it, jest} from '@jest/globals';
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {type WorkplaceDirEntry} from '@novel-master/core/workplace';
import {VfsRowMapper, type MappedVfsRow} from '@/lib/vfs/vfs-row-mapper';
import {VfsRow} from '@/ui/vfs-file-manager/VfsRow';
import type {ThemeTokens} from '@/ui/theme/tokens';

jest.mock('@/ui/theme/ThemeContext', () => ({
    useTheme: () => ({tokens: (jest.requireActual('@/ui/theme/tokens') as {lightTheme: ThemeTokens}).lightTheme}),
}));

// paper 的 Menu 靠原生量测与动画时序挂载内容且依赖 safe-area；换成「visible 即渲染
// children」的替身（同 session-row.test.tsx），菜单项以 Menu.Item 的 title 断言。
jest.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0}),
    SafeAreaProvider: ({children}: {children: React.ReactNode}) => children,
}));
jest.mock('react-native-paper', () => {
    const actual = jest.requireActual('react-native-paper') as {Menu: {Item: unknown}} & Record<string, unknown>;
    const {View} = require('react-native') as typeof import('react-native');
    const Menu = (props: {visible: boolean; anchor?: React.ReactNode; children?: React.ReactNode; testID?: string}) => (
        <View testID={props.testID}>
            {props.anchor}
            {props.visible ? props.children : null}
        </View>
    );
    Menu.Item = actual.Menu.Item;
    return {...actual, Menu};
});

/** 本文件挂过的 renderer；统一在 afterEach 里于 act 内卸载。 */
const mounted: TestRenderer.ReactTestRenderer[] = [];

afterEach(async () => {
    await act(async () => {
        for (const renderer of mounted.splice(0)) {
            renderer.unmount();
        }
    });
});

const dirRule = (ruleEnabled: boolean) => ({scopeKey: 'project:p1', logicalPath: '/sub', ruleEnabled, sortField: 'name' as const, sortOrder: 'asc' as const, headCount: 0, tailCount: 1000, fillPolicy: 'header' as const});

const dirEntryOn: WorkplaceDirEntry = {kind: 'dir', path: '/sub', mtimeMs: 0, rule: dirRule(true), fileCount: 3};
const dirEntryOffEmpty: WorkplaceDirEntry = {kind: 'dir', path: '/sub', mtimeMs: 0, rule: dirRule(false), fileCount: 0};
const fileEntryShow: WorkplaceDirEntry = {kind: 'file', path: '/note.md', mtimeMs: 0, inclusionMode: 'show', displayState: 'full'};
const fileEntryHide: WorkplaceDirEntry = {kind: 'file', path: '/secret.md', mtimeMs: 0, inclusionMode: 'hide', displayState: 'hidden'};
const fileEntryFollow: WorkplaceDirEntry = {kind: 'file', path: '/draft.md', mtimeMs: 0, inclusionMode: 'auto', displayState: 'full'};

function renderRow(row: MappedVfsRow, overrides: {batchActive?: boolean; onMenu?: () => void; menuOpen?: boolean; menuItems?: readonly {label: string; action: string}[]} = {}) {
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
        renderer = TestRenderer.create(<VfsRow row={row} batchActive={overrides.batchActive ?? false} selected={false} onPress={() => undefined} onMenu={overrides.onMenu} menuOpen={overrides.menuOpen} menuItems={overrides.menuItems} />);
    });
    mounted.push(renderer);
    return renderer;
}

/** 文案断言：渲染树里 children 为该串的 Text 节点数。 */
function textCount(renderer: TestRenderer.ReactTestRenderer, value: string): number {
    return renderer.root.findAll(node => node.props.children === value && node.type === 'Text').length;
}

describe('VfsRow 卡片行（T-M4）', () => {
    it('目录行：folder 图标块、标题、文件数副标题、「开启」徽标', () => {
        const renderer = renderRow(VfsRowMapper.mapDirEntry(dirEntryOn));
        expect(renderer.root.findAllByProps({icon: 'folder'}).length).toBeGreaterThan(0);
        expect(textCount(renderer, 'sub')).toBeGreaterThan(0);
        expect(textCount(renderer, '3个文件')).toBeGreaterThan(0);
        expect(textCount(renderer, '开启')).toBeGreaterThan(0);
    });

    it('无规则目录：「关闭」徽标；fileCount 为 0 时不渲染副标题行', () => {
        const renderer = renderRow(VfsRowMapper.mapDirEntry(dirEntryOffEmpty));
        expect(textCount(renderer, '关闭')).toBeGreaterThan(0);
        expect(renderer.root.findAll(node => node.props.children === '' && node.type === 'Text')).toEqual([]);
    });

    it('文件行：file-document-outline 图标块、纳入·展示副标题、徽标按纳入方式三态', () => {
        const show = renderRow(VfsRowMapper.mapDirEntry(fileEntryShow));
        expect(show.root.findAllByProps({icon: 'file-document-outline'}).length).toBeGreaterThan(0);
        expect(textCount(show, '展示·全内容')).toBeGreaterThan(0);
        expect(textCount(show, '展示')).toBeGreaterThan(0);

        const hidden = renderRow(VfsRowMapper.mapDirEntry(fileEntryHide));
        expect(textCount(hidden, '隐藏·不展示')).toBeGreaterThan(0);
        expect(textCount(hidden, '隐藏')).toBeGreaterThan(0);

        const follow = renderRow(VfsRowMapper.mapDirEntry(fileEntryFollow));
        expect(textCount(follow, '跟随·全内容')).toBeGreaterThan(0);
        expect(textCount(follow, '跟随')).toBeGreaterThan(0);
    });

    it('行尾槽：常态 ⋯ 浮层菜单由 onMenu 决定渲染（菜单项是 Menu.Item），批量态换成勾选框；卡片与 e2e 锚 testID 各就各位', () => {
        const row = VfsRowMapper.mapDirEntry(fileEntryShow);
        const withMenu = renderRow(row, {onMenu: () => undefined});
        // paper IconButton 会把 testID 透传给多个内部节点，断言到「可点击的那一个」为止。
        expect(withMenu.root.findAll(node => node.props.testID === 'vfs-row-menu-note.md' && node.props.onPress != null).length).toBeGreaterThan(0);
        // 菜单开着时菜单项以 Menu.Item（title=文案）渲染在锚点旁；收起时不渲染。
        const opened = renderRow(row, {onMenu: () => undefined, menuOpen: true, menuItems: [{label: '重命名', action: 'rename'}]});
        const anchor = opened.root.findByProps({testID: 'vfs-row-menu-note.md'});
        expect(anchor.parent!.findAll(node => node.props.title === '重命名').length).toBeGreaterThan(0);
        expect(opened.root.findAll(node => node.props.title === '删除')).toEqual([]);
        const withoutMenu = renderRow(row);
        expect(withoutMenu.root.findAllByProps({testID: 'vfs-row-menu-note.md'})).toEqual([]);
        const batch = renderRow(row, {batchActive: true});
        expect(batch.root.findAllByProps({accessibilityRole: 'checkbox'}).length).toBeGreaterThan(0);
        expect(batch.root.findAllByProps({testID: 'vfs-row-menu-note.md'})).toEqual([]);

        expect(renderRow(row).root.findAllByProps({testID: 'vfs-row-item-note.md'}).length).toBeGreaterThan(0);
        expect(renderRow(row).root.findAllByProps({testID: 'vfs-row-note.md'}).length).toBeGreaterThan(0);
    });
});
