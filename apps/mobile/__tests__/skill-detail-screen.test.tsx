/**
 * 技能详情页 header 标题测试（变更点 38 · 展示名贯通的「详情」一环）：
 * 标题显示 displayName、缺省回落 name，两个域同理。
 * 标题经 useVfsBackNavigation 写 header stackOverride——用真实 hook + mock 的
 * useStackOverrideSetter 咬完整条链；文件浏览器（hook/组件）mock 掉，聚焦标题逻辑。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import type {SkillListItem} from '@novel-master/core/skills';

const mockListSkills = jest.fn();

/** listSkills 返回的是 Outcome（不是 Result）：成功分支带 kind: 'completed'。 */
const completed = <T,>(value: T) => ({kind: 'completed' as const, value});

jest.mock('@/lib/service/services', () => ({
    Services: {get: () => ({skills: {vfs: () => ({}), service: () => ({listSkills: (...args: unknown[]) => mockListSkills(...args)})}})},
}));

const TOKENS = {background: '#fff'};
jest.mock('@/ui/theme/ThemeContext', () => ({useTheme: () => ({tokens: TOKENS})}));
jest.mock('@/ui/theme/ThemeContext', () => ({useTheme: () => ({tokens: TOKENS})}));

const mockShowToast = jest.fn();
jest.mock('@/ui/toast/toast-context', () => ({useToast: () => ({showToast: mockShowToast})}));

const mockGoBack = jest.fn();
let mockRouteParams: {domain: 'global' | 'project'; name: string; projectId?: string} = {domain: 'global', name: 'skill-8f3a2c'};
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({navigate: jest.fn(), goBack: mockGoBack, isFocused: () => true, setOptions: jest.fn()}),
    useRoute: () => ({params: mockRouteParams}),
    // 页面靠 useFocusEffect 触发首次 reload；用 useEffect 语义避免每次渲染重触发
    useFocusEffect: (cb: () => void) =>
        require('react').useEffect(() => {
            cb();
        }, []),
}));

// 标题断言载体：useVfsBackNavigation 是本屏唯一的 header override 写入方。
const mockSetStackOverride = jest.fn();
jest.mock('@/lib/hooks/common/HeaderContext', () => ({useStackOverrideSetter: () => mockSetStackOverride}));

jest.mock('@/ui/list-card/ListStateView', () => ({ListStateView: () => null}));
// VfsFileManager 的 props 全量捕获：断言技能页带 hideMoreButton（顶栏只开新建、浏览器内「⋯」退位）。
const vfsManagerProps: Array<Record<string, unknown>> = [];
jest.mock('@/lib/components/vfs/VfsFileManager', () => ({
    VfsFileManager: (props: Record<string, unknown>) => {
        vfsManagerProps.push(props);
        return null;
    },
}));
jest.mock('@/lib/hooks/vfs/useVfsFileManager', () => ({
    useVfsFileManager: () => ({handle: {canGoUp: () => false, toolbar: {moreMenu: null}}}),
}));

import {SkillDetailScreen} from '@/lib/screens/skills/SkillDetailScreen';

const skillItem = (patch: Partial<SkillListItem> = {}) => ({name: 'skill-8f3a2c', description: '', valid: true, files: [], ...patch}) as unknown as SkillListItem;

/** 最后一次写入的 header override（cleanup 写 undefined 的忽略掉）。 */
function lastOverride(): Record<string, unknown> | undefined {
    const writes = mockSetStackOverride.mock.calls.map(call => call[0] as Record<string, unknown> | undefined).filter(value => value != null);
    return writes[writes.length - 1];
}

function lastTitle(): string | undefined {
    return lastOverride()?.title as string | undefined;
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
        renderer = TestRenderer.create(<SkillDetailScreen />);
        await Promise.resolve();
        await Promise.resolve();
    });
    await flush();
    return renderer;
}

beforeEach(() => {
    jest.clearAllMocks();
    vfsManagerProps.length = 0;
    mockRouteParams = {domain: 'global', name: 'skill-8f3a2c'};
    mockListSkills.mockResolvedValue(completed([]));
});

describe('SkillDetailScreen header 标题（变更点 38 展示名贯通）', () => {
    it('标题显示 displayName（迁移后 name 是随机编号，详情与管理页心智一致）', async () => {
        mockListSkills.mockResolvedValue(completed([skillItem({displayName: '润色大师'})]));
        const renderer = await render();

        expect(lastTitle()).toBe('润色大师');
        expect(renderer.root).toBeTruthy();
    });

    it('displayName 缺省回落 name', async () => {
        mockListSkills.mockResolvedValue(completed([skillItem({displayName: null})]));
        const renderer = await render();

        expect(lastTitle()).toBe('skill-8f3a2c');
        expect(renderer.root).toBeTruthy();
    });

    it('project 域同样显示 displayName，且按项目域拉清单', async () => {
        mockRouteParams = {domain: 'project', name: 'skill-8f3a2c', projectId: 'p1'};
        mockListSkills.mockResolvedValue(completed([skillItem({displayName: '润色大师'})]));
        const renderer = await render();

        expect(mockListSkills).toHaveBeenCalledWith({projectId: 'p1'});
        expect(lastTitle()).toBe('润色大师');
        expect(renderer.root).toBeTruthy();
    });
});

describe('SkillDetailScreen 顶栏只开新建（2026-12-06 拍板：普通态不设「更多」）', () => {
    it('顶栏动作位是「新建」按钮；浏览器带 hideMoreButton（「⋯ 更多」退位，多选沿用 BatchBar）', async () => {
        mockListSkills.mockResolvedValue(completed([skillItem()]));
        const renderer = await render();

        // 顶栏动作位是 PopoverMenu 包着的新建按钮：菜单卡片 testID skill-detail-create-menu，
        // 锚点（children）是 plus-square 的 IconButton（testID skill-detail-create）。
        const action = lastOverride()?.action as {props?: Record<string, unknown>} | undefined;
        expect(action?.props).toMatchObject({testID: 'skill-detail-create-menu'});
        expect(action?.props?.children).toMatchObject({props: {testID: 'skill-detail-create', line: 'plus-square'}});
        // 文件浏览器以「隐藏更多按钮」的配置运行（新建入口移到顶栏动作位）。
        expect(vfsManagerProps.length).toBeGreaterThan(0);
        expect(vfsManagerProps.every(props => props.hideMoreButton === true)).toBe(true);
        expect(renderer.root).toBeTruthy();
    });
});
