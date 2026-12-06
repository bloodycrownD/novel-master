/**
 * App chrome header: back, title, menu (☰).
 */
import React, {useMemo, useState} from 'react';
import type {ReactNode} from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {BackIcon} from '@/ui/icons/TabIcons';
import {LineIcon} from '@/ui/icons/line-icons';
import {PAGE_HEADER_CONFIG} from '@/lib/hooks/common/header-config';
import {useHeaderContext} from '@/components/context/HeaderContext';
import {useChatTabNavigationOptional} from '@/components/context/ChatTabNavContext';
import {useTheme} from '@/ui/theme/ThemeContext';
import {coreT} from '@/i18n/core';

/** 顶栏内容区高度：48 minHeight + 10 paddingBottom */
export const APP_HEADER_CONTENT_HEIGHT = 58;

/** 保留白底顶栏的页面：会话 / 项目工作区两个主页签 + 对话转录类（正文不是卡片，灰底顶栏会突兀）。「我的」页签正文是灰底上的卡片，顶栏与页面同灰底。 */
const HEADER_NOT_BLENDED: ReadonlySet<string> = new Set(['MainTabs', 'chat', 'SessionDetail', 'SubagentSessionView']);

function defaultBlendWithPage(pageKey: string): boolean {
    return !HEADER_NOT_BLENDED.has(pageKey);
}

type Props = {
    pageKey: keyof typeof PAGE_HEADER_CONFIG;
    onBack?: () => void;
    onMenu?: () => void;
    /** 归属屏 route key（StackScreenLayout 传入）：override 仅在归属屏应用。 */
    ownerRouteKey?: string;
    /** 标题行下方的附属行（对话页头部的标签 + 按钮；列表态拆成两行、与标题行对调）；不参与 APP_HEADER_CONTENT_HEIGHT，toast 仍按标题行定位。 */
    subrow?: ReactNode;
    /** 右侧菜单按钮置灰不可点（如列表多选态下不许打开侧边栏）。 */
    menuDisabled?: boolean;
};

export function AppHeader({pageKey, ownerRouteKey, onBack, onMenu, subrow, menuDisabled = false}: Props) {
    const insets = useSafeAreaInsets();
    const {tokens} = useTheme();
    const {stackOverrideFor} = useHeaderContext();
    const chatNav = useChatTabNavigationOptional();

    const resolved = useMemo(() => {
        const base = PAGE_HEADER_CONFIG[pageKey];
        // ownerRouteKey 过滤：转场动画期间两个屏的 header 同时可见，
        // override 只取本屏自己那份，避免「?」/标题闪烁到相邻屏。
        const stackOverride = ownerRouteKey == null ? stackOverrideFor() : stackOverrideFor(ownerRouteKey);
        if (stackOverride != null && pageKey !== 'chat') {
            return {
                title: stackOverride.title ?? base.title,
                blendWithPage: stackOverride.blendWithPage ?? defaultBlendWithPage(pageKey),
                showBack: stackOverride.showBack ?? base.showBack,
                showMenu: stackOverride.showMenu ?? false,
                menuIcon: stackOverride.menuIcon,
                onBack: stackOverride.onBack ?? onBack,
                onMenu: stackOverride.onMenu ?? onMenu,
                action: stackOverride.action,
            };
        }
        if (pageKey === 'chat' && chatNav != null) {
            const {state, actions} = chatNav;
            let title = base.title;
            let showBack = false;
            if (state.chatSubview === 'conversation') {
                title = state.sessionTitle ?? coreT({key: "ui.nav.chat"});
                showBack = true;
            } else {
                // 会话列表与项目工作区两个分段标题都恒为项目名：分段切换已在 subrow 标签行呈现，顶栏不再同名重复。
                title = state.projectName ?? base.title;
            }
            return {
                title,
                blendWithPage: false,
                showBack,
                showMenu: true,
                onBack: actions.backFromConversation ?? onBack,
                onMenu: actions.openDrawer ?? onMenu,
            };
        }
        return {
            title: base.title,
            blendWithPage: defaultBlendWithPage(pageKey),
            showBack: base.showBack,
            showMenu: false,
            menuIcon: undefined,
            onBack,
            onMenu,
            action: undefined,
        };
    }, [pageKey, chatNav, stackOverrideFor, ownerRouteKey, onBack, onMenu]);

    const menuLabel = pageKey === 'chat' && chatNav != null && chatNav.state.chatSubview === 'conversation' ? coreT({key: "ui.nav.session_actions"}) : coreT({key: "ui.nav.project_list_menu"});

    // 列表态（带 subrow 且无返回键）：头部两行对调——subrow 的标签行在上、右侧只剩侧边栏按钮；
    // 标题交给 subrow 的 actions 行（项目工作区时是面包屑路径），顶栏不再自己画标题；图标取主题色。
    const split = subrow != null && !resolved.showBack;
    const sub = subrow as React.ReactElement<Record<string, unknown>>;
    // 侧边栏按钮的颜色：多选态置灰；列表态（标签行在上）取主题色；其余取正文色。
    let menuIconColor = tokens.text;
    if (menuDisabled) {
        menuIconColor = tokens.textTertiary;
    } else if (split) {
        menuIconColor = tokens.primary;
    }
    const menuBtn = resolved.showMenu ? (
        <Pressable
            onPress={resolved.onMenu}
            style={styles.iconBtn}
            accessibilityLabel={menuLabel}
            accessibilityState={{disabled: menuDisabled}}
            disabled={menuDisabled}
            testID="app-header-menu"
        >
            {resolved.menuIcon ?? <LineIcon name="panel-left" color={menuIconColor} size={22} />}
        </Pressable>
    ) : (
        <View style={styles.iconPlaceholder} />
    );
    // 顶栏有动作位（「新建」）且同时有菜单按钮（MCP / 搜索引擎的「?」）时，两者并排成一组；
    // 没有动作位时这一槽就是菜单按钮本身。
    // 动作位里的图标按钮自带 6 的外边距：抵消掉，顶栏这一行有没有动作位高度、宽度都不变
    // （否则切页签时动作位出现 / 消失，标题会上下左右各跳 6）。
    const actionSlot = resolved.action != null ? <View style={styles.actionSlot}>{resolved.action}</View> : null;
    // 右侧是「动作 + 菜单」两个按钮时比左侧的返回键宽，标题会被挤偏；量出这组的宽度，
    // 左侧补上同样的差值，标题回到屏幕正中。
    const [sideGroupWidth, setSideGroupWidth] = useState(0);
    const centeringSpacer = actionSlot != null ? <View testID="app-header-centering-spacer" style={{width: Math.max(0, sideGroupWidth - 40)}} /> : null;

    return (
        <View
            style={[
                styles.bar,
                {
                    paddingTop: insets.top,
                    // 列表态头部与页面同底色：只有列表里的卡片是白的。
                    backgroundColor: split || resolved.blendWithPage ? tokens.background : tokens.headerBackground,
                    borderBottomColor: tokens.border,
                    // 带附属行（对话页的标签行）或与页面同底色时顶栏不画基线，卡片列表直接接在下方。
                    borderBottomWidth: subrow || resolved.blendWithPage ? 0 : StyleSheet.hairlineWidth,
                },
            ]}
        >
            {split ? (
                <>
                    <View style={[styles.row, styles.rowSplit]}>
                        <View style={styles.title}>{React.cloneElement(sub, {slot: 'tabs', title: resolved.title})}</View>
                        {menuBtn}
                    </View>
                    {React.cloneElement(sub, {slot: 'actions', title: resolved.title})}
                </>
            ) : (
                <View style={styles.row}>
                    {resolved.showBack ? (
                        <Pressable onPress={resolved.onBack} style={styles.iconBtn} accessibilityLabel={coreT({key: "ui.common.back"})}>
                            <BackIcon color={tokens.primary} />
                        </Pressable>
                    ) : (
                        <View style={styles.iconPlaceholder} />
                    )}
                    {centeringSpacer}
                    <Text style={[styles.title, {color: tokens.text}]} numberOfLines={1} accessibilityRole="header">
                        {resolved.title}
                    </Text>
                    {/* 没有菜单按钮时右侧是 40 宽的空占位，有动作位就用它顶替占位，标题仍居中；
                        有菜单按钮时动作位与菜单按钮并排（横向组）。 */}
                    {actionSlot != null && resolved.showMenu ? (
                        <View style={styles.actionGroup} onLayout={event => setSideGroupWidth(event.nativeEvent.layout.width)}>
                            {actionSlot}
                            {menuBtn}
                        </View>
                    ) : (actionSlot ?? menuBtn)}
                </View>
            )}
            {split ? null : subrow}
        </View>
    );
}

const styles = StyleSheet.create({
    bar: {},
    row: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 8,
        paddingBottom: 10,
        minHeight: 48,
    },
    // 列表态（标签行 + 标题行）：顶部留 20，标签行落在状态栏与标题行之间的正中，右侧图标跟着标签居中。
    rowSplit: {paddingTop: 20},
    title: {flex: 1, fontSize: 18, fontWeight: '600', textAlign: 'center'},
    iconBtn: {
        width: 40,
        height: 40,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 10,
    },
    iconPlaceholder: {width: 40},
    // 动作位（「新建」）与菜单按钮（「?」）并排时的间距。
    actionGroup: {flexDirection: 'row', alignItems: 'center', gap: 2},
    // 左侧返回键（或占位）本身占 40，只补超出 40 的部分。
    actionSlot: {margin: -6},
});
