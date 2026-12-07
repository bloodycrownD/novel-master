/**
 * 页内分段标签样式：胶囊槽（inline 浅槽 / card·dock 悬浮卡两档底色与描边）、
 * 主题色滑块与标签文字（选中恒白、未选中淡灰）。
 */
import {Platform} from 'react-native';
import {StyleSheet} from 'react-native-unistyles';

export const tabsStyles = StyleSheet.create(theme => ({
    rowDisabled: {opacity: 0.5},
    rowFloating: {
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.borderLight,
        ...Platform.select({
            android: {elevation: 2},
            ios: {shadowColor: theme.shadowColor, shadowOffset: {width: 0, height: 4}, shadowOpacity: 0.06, shadowRadius: 12},
        }),
    },
    rowDock: {
        alignSelf: 'stretch',
        height: 48,
        marginHorizontal: theme.spaceLg,
    },
    // 槽底色随档位（floating 卡片取 tabBarBackground、inline 取 surfaceVariant）。
    // nm-style: keep-local — unistyles 动态函数必须注册在 StyleSheet.create 里（主题依赖追踪靠它）。
    row: (floating: boolean) => ({
        alignSelf: 'flex-start',
        flexDirection: 'row',
        alignItems: 'center',
        height: 40,
        padding: theme.spaceXs,
        backgroundColor: floating ? theme.tabBarBackground : theme.surfaceVariant,
        borderRadius: theme.radiusFull,
    }),
    thumb: {
        position: 'absolute',
        top: theme.spaceXs,
        bottom: theme.spaceXs,
        backgroundColor: theme.primary,
        borderRadius: theme.radiusFull,
    },
    tab: {
        height: 32,
        justifyContent: 'center',
        paddingHorizontal: 14,
    },
    tabDock: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        gap: theme.spaceSm,
    },
    tabCompact: {paddingHorizontal: 10},
    // nm-style: keep-local — 同上。
    label: (selected: boolean) => ({fontSize: theme.fontLg, color: selected ? theme.alwaysWhite : theme.textSecondary}),
    labelCompact: {fontSize: theme.fontMd},
}));
