import React, {useEffect} from 'react';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {StyleSheet, Text, View} from 'react-native';
import {coreT} from '@/lib/utils/i18n/core';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {AppHeader} from '@/components/chrome/AppHeader';
import {
    HeaderProvider,
    useHeaderContext,
    useStackOverrideSetter,
} from '@/components/context/HeaderContext';
import type {HeaderOverride} from '@/components/context/HeaderContext';
import type {ChatTabNavigationContextValue} from '@/components/context/ChatTabNavContext';

const mockNavState = {
    chatSubview: 'list' as 'list' | 'conversation',
    sessionListPanel: 'sessions' as 'sessions' | 'projects',
    projectName: undefined as string | undefined,
    sessionTitle: undefined as string | undefined,
    sessionDrawerOpen: false,
    projectDrawerOpen: false,
    sessionBatchActive: false,
    workspaceCanGoUp: () => false,
};

const mockChatNav: ChatTabNavigationContextValue = {
    state: mockNavState,
    actions: {
        backFromConversation: jest.fn(),
        showChatPanel: jest.fn(),
        closeSessionDrawer: jest.fn(),
        closeMermaidViewer: jest.fn(),
        closeProjectDrawer: jest.fn(),
        showSessionsPanel: jest.fn(),
        openDrawer: jest.fn(),
        closeMessageMenu: jest.fn(),
        closeMessageEdit: jest.fn(),
        closeModelPicker: jest.fn(),
        closeAgentPicker: jest.fn(),
        closeSessionRename: jest.fn(),
        exitSessionBatch: jest.fn(),
        workspaceGoUp: undefined,
    },
};

// useStackOverrideSetter 经 useRoute 读取当前屏 route key（G-1 断言数据源）。
let mockRouteKey = 'route-A';

jest.mock('@react-navigation/native', () => ({
    useRoute: () => ({key: mockRouteKey}),
}));

jest.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0}),
}));

jest.mock('@/ui/theme/ThemeContext', () => ({
    useTheme: () => ({
        tokens: {
            headerBackground: '#fff',
            border: '#eee',
            text: '#111',
            primary: '#007',
        },
        manualMode: 'light',
        setMode: jest.fn(),
    }),
}))

jest.mock('@/ui/theme/ThemeContext', () => ({
    useTheme: () => ({
        tokens: {
            headerBackground: '#fff',
            border: '#eee',
            text: '#111',
            primary: '#007',
        },
        manualMode: 'light',
        setMode: jest.fn(),
    }),
}));

jest.mock('@/components/context/ChatTabNavContext', () => ({
    useChatTabNavigationOptional: () => mockChatNav,
}));

jest.mock('@/ui/icons/TabIcons', () => {
    const mockReact = require('react');
    const Icon = () => mockReact.createElement('Icon');
    return {
        BackIcon: Icon,
    };
});

function headerTitle(root: TestRenderer.ReactTestInstance): string {
    const texts = root.findAll(node => String(node.type) === 'Text');
    const title = texts.find(node => node.props.accessibilityRole === 'header');
    return String(title?.props.children ?? '');
}

/** 非 chat 页的菜单按钮（「?」帮助/☰）是否渲染：label 会传播多层，按存在性判定
 *  （RN 0.85 的 Pressable 不在实例 props 上外露 onPress，不能按可按压层过滤）。 */
function menuButtonPresent(root: TestRenderer.ReactTestInstance): boolean {
    return root.findAllByProps({accessibilityLabel: '项目列表'}).length > 0;
}

/** 测试侧安装 override 的探针：直接调真实 context 的 setStackOverride。 */
function OverrideSetter({override}: {override: HeaderOverride | undefined}) {
    const {setStackOverride} = useHeaderContext();
    useEffect(() => {
        setStackOverride(override);
    }, [setStackOverride, override]);
    return null;
}

function renderHeader({
    pageKey,
    ownerRouteKey,
    override,
    subrow,
}: {
    pageKey: 'chat' | 'SmartSortRuleEditor';
    ownerRouteKey?: string;
    override?: HeaderOverride;
    subrow?: React.ReactNode;
}) {
    let tree!: TestRenderer.ReactTestRenderer;
    act(() => {
        tree = TestRenderer.create(
            <HeaderProvider>
                <OverrideSetter override={override} />
                <AppHeader pageKey={pageKey} ownerRouteKey={ownerRouteKey} subrow={subrow} />
            </HeaderProvider>,
        );
    });
    return tree!;
}

describe('AppHeader', () => {
    beforeEach(() => {
        mockNavState.chatSubview = 'list';
        mockNavState.sessionListPanel = 'sessions';
        mockNavState.projectName = undefined;
        mockNavState.sessionTitle = undefined;
        mockRouteKey = 'route-A';
    });

    it('会话列表态显示当前项目名称', () => {
        mockNavState.projectName = '我的小说';
        const tree = renderHeader({pageKey: 'chat'});
        expect(headerTitle(tree.root)).toBe('我的小说');
    });

    it('会话列表态无项目时回退为「会话」', () => {
        const tree = renderHeader({pageKey: 'chat'});
        expect(headerTitle(tree.root)).toBe('会话');
    });

    it('项目工作区分段同样显示项目名', () => {
        mockNavState.projectName = '我的小说';
        mockNavState.sessionListPanel = 'projects';
        const tree = renderHeader({pageKey: 'chat'});
        expect(headerTitle(tree.root)).toBe('我的小说');
    });

    it('项目工作区分段无项目时回退「会话」，不再显示固定标题', () => {
        mockNavState.sessionListPanel = 'projects';
        const tree = renderHeader({pageKey: 'chat'});
        expect(headerTitle(tree.root)).toBe('会话');
    });

    it('对话态仍显示会话标题', () => {
        mockNavState.chatSubview = 'conversation';
        mockNavState.sessionTitle = '第一章讨论';
        const tree = renderHeader({pageKey: 'chat'});
        expect(headerTitle(tree.root)).toBe('第一章讨论');
    });

    it('顶栏不再有主题切换按钮（明暗入口已迁到聊天配置页）', () => {
        const tree = renderHeader({pageKey: 'chat'});
        expect(tree.root.findAllByProps({accessibilityLabel: coreT({key: 'ui.nav.toggle_theme'})})).toHaveLength(0);
    });

    it('「我的」页签的顶栏与页面同灰底：白底名单里没有 profile（会话 / 工作区主页签与对话转录类才保留白底）', () => {
        const source = readFileSync(join(__dirname, '../src/components/chrome/AppHeader.tsx'), 'utf8');
        const whitelist = /HEADER_NOT_BLENDED[^=]*=\s*new Set\(\[([^\]]*)\]/.exec(source)?.[1] ?? '';
        expect(whitelist).toContain("'MainTabs'");
        expect(whitelist).toContain("'chat'");
        expect(whitelist).not.toContain("'profile'");
    });

    it('override 同时给 showMenu 与 action：右侧比返回键宽出的部分在左侧补齐，标题居中', () => {
        const tree = renderHeader({
            pageKey: 'SmartSortRuleEditor',
            ownerRouteKey: 'route-A',
            override: {title: 'MCP 服务器', showMenu: true, ownerRouteKey: 'route-A', action: <View testID="header-action-probe" />},
        });
        // 右侧「动作 + 菜单」组的宽度由布局量出（真机上 36 + 2 + 40）；测试里手动报一个宽度。
        const probe = tree.root.findByProps({testID: 'header-action-probe'});
        const group = probe.parent!.parent!;
        const measurable = tree.root.findAll(node => node.props.testID == null && typeof node.props.onLayout === 'function' && StyleSheet.flatten(node.props.style)?.flexDirection === 'row')[0];
        const spacerWidth = () => StyleSheet.flatten(tree.root.findByProps({testID: 'app-header-centering-spacer'}).props.style).width;
        expect(spacerWidth()).toBe(0);
        // 组节点在 slot 之上再包一层带 onLayout 的 View（RN 0.85 的 View 把 onLayout 收在实例上）。
        expect(measurable).toBeDefined();
        act(() => {
            measurable.props.onLayout({nativeEvent: {layout: {width: 78, height: 40}}});
        });
        expect(spacerWidth()).toBe(38);
    });

    it('override 同时给 showMenu 与 action：右侧「新建」与菜单按钮并排成横向一组', () => {
        const tree = renderHeader({
            pageKey: 'SmartSortRuleEditor',
            ownerRouteKey: 'route-A',
            override: {
                title: 'MCP 服务器',
                showMenu: true,
                ownerRouteKey: 'route-A',
                action: <View testID="header-action-probe" />,
            },
        });
        expect(menuButtonPresent(tree.root)).toBe(true);
        // 动作位先包一层抵消外边距的槽（动作按钮自带 6 的外边距，不抵消的话顶栏有没有动作位高度会差 6），
        // 再与菜单按钮并排成横向组，菜单按钮在同一个组内。
        const probe = tree.root.findByProps({testID: 'header-action-probe'});
        const slot = probe.parent!;
        expect(StyleSheet.flatten(slot.props.style)).toEqual(expect.objectContaining({margin: -6}));
        const group = slot.parent!.parent!;
        expect(group.props.style).toEqual(expect.objectContaining({flexDirection: 'row'}));
        expect(group.findAll(node => node.props?.accessibilityLabel === '项目列表').length).toBeGreaterThan(0);
    });

    describe('T-U2 subrow 插槽', () => {
        function titleInstance(renderer: TestRenderer.ReactTestRenderer): TestRenderer.ReactTestInstance {
            return renderer.root.find(node => node.props.accessibilityRole === 'header');
        }

        it('列表态传 subrow：subrow 被拆成两处渲染（slot=tabs 在第一行、slot=actions 在第二行），侧边栏按钮夹在中间，顶栏不再自己画标题', () => {
            function Probe(props: {slot?: string; title?: string}) {
                return (
                    <View>
                        <Text testID={`subrow-probe-${props.slot}`}>{`${props.slot}:${props.title}`}</Text>
                    </View>
                );
            }
            mockNavState.projectName = '我的小说';
            const tree = renderHeader({pageKey: 'chat', subrow: <Probe />});
            const nodes = tree.root.findAll(() => true);
            const tabsIdx = nodes.indexOf(tree.root.findByProps({testID: 'subrow-probe-tabs'}));
            const actionsIdx = nodes.indexOf(tree.root.findByProps({testID: 'subrow-probe-actions'}));
            const menuIdx = nodes.indexOf(tree.root.findByProps({accessibilityLabel: coreT({key: 'ui.nav.project_list_menu'})}));
            expect(tabsIdx).toBeGreaterThan(-1);
            expect(menuIdx).toBeGreaterThan(tabsIdx);
            expect(actionsIdx).toBeGreaterThan(menuIdx);
            // 两处都拿到解析后的标题（actions 行用它当标题位文案）。
            expect(tree.root.findByProps({testID: 'subrow-probe-actions'}).props.children).toBe('actions:我的小说');
        });

        it('对话态（带返回键）传 subrow 时仍是单行标题 + 其后的 subrow', () => {
            mockNavState.chatSubview = 'conversation';
            mockNavState.sessionTitle = '第一章讨论';
            const tree = renderHeader({pageKey: 'chat', subrow: <View testID="subrow-probe" />});
            const nodes = tree.root.findAll(() => true);
            const titleIdx = nodes.indexOf(titleInstance(tree));
            const probeIdx = nodes.indexOf(tree.root.findByProps({testID: 'subrow-probe'}));
            expect(titleIdx).toBeGreaterThan(-1);
            expect(probeIdx).toBeGreaterThan(titleIdx);
        });

        it('不传 subrow 时顶栏容器只有标题行一个子节点', () => {
            const tree = renderHeader({pageKey: 'chat'});
            const title = titleInstance(tree);
            const bar = title.parent!.parent!;
            expect(bar.children).toHaveLength(1);
            expect((bar.children[0] as TestRenderer.ReactTestInstance).children).toContain(title);
        });
    });

    describe('ownerRouteKey 归属过滤（core/mobile-G-1）', () => {
        it('override 的 owner 匹配当前屏 route key 时应用（标题与「?」按钮）', () => {
            const tree = renderHeader({
                pageKey: 'SmartSortRuleEditor',
                ownerRouteKey: 'route-A',
                override: {
                    title: '编辑：章节规则',
                    showMenu: true,
                    ownerRouteKey: 'route-A',
                },
            });
            expect(headerTitle(tree.root)).toBe('编辑：章节规则');
            expect(menuButtonPresent(tree.root)).toBe(true);
        });

        it('override 的 owner 不匹配当前屏时回退 base 标题且不渲染菜单按钮', () => {
            const tree = renderHeader({
                pageKey: 'SmartSortRuleEditor',
                ownerRouteKey: 'route-A',
                // 转场期间相邻屏（route-B 设置的 override）不该泄漏到本屏 header。
                override: {
                    title: '编辑：章节规则',
                    showMenu: true,
                    ownerRouteKey: 'route-B',
                },
            });
            expect(headerTitle(tree.root)).toBe('规则详情');
            expect(menuButtonPresent(tree.root)).toBe(false);
        });

        it('override 无 ownerRouteKey 时维持旧全局兼容语义（照常应用）', () => {
            const tree = renderHeader({
                pageKey: 'SmartSortRuleEditor',
                ownerRouteKey: 'route-A',
                override: {title: '编辑：章节规则'},
            });
            expect(headerTitle(tree.root)).toBe('编辑：章节规则');
        });
    });

    describe('useStackOverrideSetter 附加 ownerRouteKey（core/mobile-G-1）', () => {
        let latestOverride: HeaderOverride | undefined;

        function SetterProbe({value}: {value: HeaderOverride | undefined}) {
            const setOverride = useStackOverrideSetter();
            const {stackOverride} = useHeaderContext();
            useEffect(() => {
                setOverride(value);
            }, [setOverride, value]);
            latestOverride = stackOverride;
            return null;
        }

        it('setter 自动把当前屏 route key 附加为 ownerRouteKey，清空时不带 owner', () => {
            let tree!: TestRenderer.ReactTestRenderer;
            act(() => {
                tree = TestRenderer.create(
                    <HeaderProvider>
                        <SetterProbe value={{title: '编辑规则', showMenu: true}} />
                    </HeaderProvider>,
                );
            });
            expect(latestOverride).toEqual({
                title: '编辑规则',
                showMenu: true,
                ownerRouteKey: 'route-A',
            });

            // 转场到另一屏（route key 变化）后再次设置：owner 跟随新的 route key。
            mockRouteKey = 'route-B';
            act(() => {
                tree.update(
                    <HeaderProvider>
                        <SetterProbe value={{title: '编辑规则2'}} />
                    </HeaderProvider>,
                );
            });
            expect(latestOverride).toEqual({
                title: '编辑规则2',
                ownerRouteKey: 'route-B',
            });

            // 卸载路径的清空调用：直接置 undefined（不带 owner 残留）。
            act(() => {
                tree.update(
                    <HeaderProvider>
                        <SetterProbe value={undefined} />
                    </HeaderProvider>,
                );
            });
            expect(latestOverride).toBeUndefined();
        });

        it('栈里每屏各存一份：列表屏设了覆盖后进详情屏（详情屏自己设、再卸载清空），列表屏的覆盖还在', () => {
            /** 模拟一屏：挂载时写入自己（owner）的覆盖，卸载时清掉（与屏组件里 useEffect 的写法一致；route key 直接种进覆盖里）。 */
            function Screen({owner, value}: {owner: string; value: HeaderOverride | undefined}) {
                const {setStackOverride} = useHeaderContext();
                useEffect(() => {
                    setStackOverride(value == null ? undefined : {...value, ownerRouteKey: owner});
                    return () => setStackOverride(undefined);
                }, [setStackOverride, owner, value]);
                return null;
            }
            let tree!: TestRenderer.ReactTestRenderer;
            act(() => {
                tree = TestRenderer.create(
                    <HeaderProvider>
                        <Screen owner="route-Providers" value={{title: '服务商配置', blendWithPage: true}} />
                        <AppHeader pageKey="SmartSortRuleEditor" ownerRouteKey="route-Providers" />
                    </HeaderProvider>,
                );
            });
            expect(headerTitle(tree.root)).toBe('服务商配置');

            // 详情屏压栈：它自己写一份标题；两屏的顶栏各取各的。
            act(() => {
                tree.update(
                    <HeaderProvider>
                        <Screen owner="route-Providers" value={{title: '服务商配置', blendWithPage: true}} />
                        <Screen owner="route-ProviderDetail" value={{title: 'OpenAI'}} />
                        <AppHeader pageKey="SmartSortRuleEditor" ownerRouteKey="route-Providers" />
                        <AppHeader pageKey="SmartSortRuleEditor" ownerRouteKey="route-ProviderDetail" />
                    </HeaderProvider>,
                );
            });
            expect(tree.root.findAll(node => String(node.type) === 'Text' && node.props.accessibilityRole === 'header').map(node => String(node.props.children))).toEqual(['服务商配置', 'OpenAI']);

            // 详情屏退栈卸载（它的清空只清自己那份）：列表屏的覆盖不受影响。
            act(() => {
                tree.update(
                    <HeaderProvider>
                        <Screen owner="route-Providers" value={{title: '服务商配置', blendWithPage: true}} />
                        <AppHeader pageKey="SmartSortRuleEditor" ownerRouteKey="route-Providers" />
                    </HeaderProvider>,
                );
            });
            expect(headerTitle(tree.root)).toBe('服务商配置');
        });
    });
});
