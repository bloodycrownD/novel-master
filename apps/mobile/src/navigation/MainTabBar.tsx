/**
 * 底部主导航：「对话 / 我的」两段的通栏胶囊（ui Tabs 的 dock 档），选中段主题色实底白字，
 * 与页内的分段开关同一种选中态。下方接系统手势条的安全区；对话态由宿主写入
 * tabBarStyle（display none）整条隐藏。
 */
import React from 'react';
import {StyleSheet, View, type StyleProp, type ViewStyle} from 'react-native';
import type {BottomTabBarProps} from '@react-navigation/bottom-tabs';
import {coreT} from '@/i18n/core';
import {ChatTabIcon, ProfileTabIcon} from '../components/icons/TabIcons';
import {Tabs} from '@/ui/tabs/Tabs';
import {useTheme} from '@/ui/theme/ThemeContext';

const MIN_BOTTOM_PADDING = 8;

export function MainTabBar({state, descriptors, navigation, insets}: BottomTabBarProps) {
    const {tokens} = useTheme();
    const current = state.routes[state.index];
    // 文案在渲染期取：模块加载期 i18n 还没就绪。
    const options = [
        {value: 'Chat', label: coreT({key: "ui.nav.tab_chat"})},
        {value: 'Profile', label: coreT({key: "ui.nav.tab_profile"})},
    ];
    const hostStyle = descriptors[current.key].options.tabBarStyle as StyleProp<ViewStyle> | undefined;
    return (
        <View testID="main-tab-bar" style={[styles.wrap, {paddingBottom: Math.max(MIN_BOTTOM_PADDING, insets.bottom)}, hostStyle]}>
            <Tabs
                testIDPrefix="main-tab"
                variant="dock"
                options={options}
                value={current.name}
                onChange={name => {
                    const focused = state.routes[state.index].name === name;
                    if (!focused) {
                        navigation.navigate(name as never);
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
        paddingTop: 10,
    },
});
