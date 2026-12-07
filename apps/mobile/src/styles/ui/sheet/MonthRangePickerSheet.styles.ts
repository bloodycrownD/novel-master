/** 月历区间选择 sheet 样式：月历格三态（edge 主题 primary / inRange selection 柔和 tint / idle 透明）。 */
import {StyleSheet} from 'react-native-unistyles';

export const monthRangePickerSheetStyles = StyleSheet.create(theme => ({
    sheet: {
        // 底部 sheet 顶部圆角走通用中档 12（radiusMd；菜单语义档 menuCornerRadius 只归锚定菜单，不借）。
        borderTopLeftRadius: theme.radiusMd,
        borderTopRightRadius: theme.radiusMd,
        paddingTop: theme.spaceLg,
        paddingHorizontal: theme.spaceLg,
        paddingBottom: theme.spaceXxl,
        gap: 10,
    },
    title: {
        fontSize: theme.fontTitle,
        fontWeight: '600',
        textAlign: 'center',
        color: theme.text,
    },
    monthNav: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
    },
    monthBtn: {
        paddingVertical: 6,
        paddingHorizontal: 14,
    },
    monthNavArrow: {color: theme.primary},
    monthTitle: {
        fontSize: theme.fontXxl,
        fontWeight: '600',
        color: theme.text,
    },
    weekRow: {
        flexDirection: 'row',
    },
    weekLabel: {
        flex: 1,
        textAlign: 'center',
        fontSize: theme.fontSm,
        color: theme.textSecondary,
    },
    grid: {
        flexDirection: 'row',
        flexWrap: 'wrap',
    },
    // nm-style: keep-local — unistyles 动态函数必须注册在 StyleSheet.create 里（主题依赖追踪靠它）。
    dayCell: (state: 'idle' | 'edge' | 'inRange') => {
        let backgroundColor = 'transparent';
        if (state === 'edge') {
            backgroundColor = theme.primary;
        } else if (state === 'inRange') {
            backgroundColor = theme.selection;
        }
        return {width: '14.2857%', aspectRatio: 1, alignItems: 'center', justifyContent: 'center', borderRadius: theme.radiusSm, backgroundColor};
    },
    // 区间端点反白、普通日正文色。
    // nm-style: keep-local — 同上。
    dayText: (edge: boolean) => ({fontSize: theme.fontLg, color: edge ? theme.onPrimary : theme.text}),
    hint: {
        fontSize: theme.fontMd,
        textAlign: 'center',
        color: theme.textSecondary,
    },
    actionRow: {
        flexDirection: 'row',
        gap: 10,
        marginTop: theme.spaceXs,
    },
    actionBtn: {
        flex: 1,
        alignItems: 'center',
        paddingVertical: theme.spaceMd,
        borderRadius: 10,
        backgroundColor: theme.bgSecondary,
    },
    confirmBtn: {backgroundColor: theme.primary},
    actionText: {color: theme.textSecondary},
    confirmText: {
        fontWeight: '600',
        color: theme.onPrimary,
    },
}));
