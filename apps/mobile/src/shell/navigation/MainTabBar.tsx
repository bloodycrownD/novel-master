/**
 * 底部主导航：「对话 / 我的」两段的通栏胶囊（ui Tabs 的 dock 档），选中段主题色实底白字，
 * 与页内的分段开关同一种选中态。胶囊悬浮在页面内容之上（宿主把 tabBarStyle.height 报成 0，
 * 页面内容铺到屏幕底边，从胶囊两侧和下方透出）；下方接系统手势条的安全区；对话态由宿主
 * 写入 tabBarStyle（display none）整条隐藏。
 */
import React from 'react';
import {StyleSheet, View, type ViewStyle} from 'react-native';
import type {BottomTabBarProps} from '@react-navigation/bottom-tabs';
import {coreT} from '@/i18n/core';
import {useBottomCapsuleOccupied} from '@/lib/hooks/common/use-bottom-capsule-occupancy';
import {ChatTabIcon, ProfileTabIcon} from '@/ui/icons/TabIcons';
import {Tabs, type TabOption} from '@/ui/tabs/Tabs';
import type {MainTabParamList} from '@/lib/hooks/common/types';
import {MainTabBarMetrics} from '@/lib/logic/main-tab-bar/main-tab-bar-metrics';
import {useTheme} from '@/ui/theme/ThemeContext';

export function MainTabBar({state, descriptors, navigation, insets}: BottomTabBarProps) {
    const {tokens} = useTheme();
    const current = state.routes[state.index];
    // 文案在渲染期取：模块加载期 i18n 还没就绪。
    const options: ReadonlyArray<TabOption<keyof MainTabParamList>> = [
        {value: 'Chat', label: coreT({key: "ui.nav.tab_chat"})},
        {value: 'Profile', label: coreT({key: "ui.nav.tab_profile"})},
    ];
    // 宿主用 tabBarStyle 控制显隐（对话态 display none），批量操作胶囊占用时整条让位；
    // 其中的 height: 0 是报给导航库的，不能落到本容器上。
    const occupied = useBottomCapsuleOccupied();
    const hidden = (StyleSheet.flatten(descriptors[current.key].options.tabBarStyle) as ViewStyle | undefined)?.display === 'none' || occupied;
    return (
        <View testID="main-tab-bar" style={[styles.wrap, {height: MainTabBarMetrics.barHeight(insets.bottom), paddingBottom: Math.max(MainTabBarMetrics.MIN_BOTTOM_PADDING, insets.bottom)}, hidden && styles.hidden]}>
            <Tabs
                testIDPrefix="main-tab"
                variant="dock"
                options={options}
                value={current.name as keyof MainTabParamList}
                onChange={name => {
                    const focused = state.routes[state.index].name === name;
                    if (!focused) {
                        navigation.navigate(name);
                    }
                }}
                renderIcon={(name, selected) => {
                    const color = selected ? tokens.alwaysWhite : tokens.textSecondary;
                    return name === 'Chat' ? <ChatTabIcon color={color} size={20} /> : <ProfileTabIcon color={color} size={20} />;
                }}
            />
        </View>
    );
}

const styles = StyleSheet.create({
    wrap: {
        position: 'absolute',
        left: 0,
        right: 0,
        bottom: 0,
        paddingTop: MainTabBarMetrics.TOP_PADDING,
    },
    hidden: {display: 'none'},
});
