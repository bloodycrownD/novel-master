/** 分段开关样式：胶囊行（白底 hairline 底线）与选中段（主题 primary 实底 + 浅投影）。 */
import {StyleSheet} from 'react-native-unistyles';

export const segmentedControlStyles = StyleSheet.create(theme => ({
    row: {
        flexDirection: 'row',
        gap: theme.spaceSm,
        paddingHorizontal: theme.spaceMd,
        paddingVertical: theme.spaceSm,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: theme.borderLight,
        backgroundColor: theme.surfaceElevated,
    },
    segment: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        paddingVertical: theme.spaceSm,
        paddingHorizontal: 6,
        borderRadius: 10,
        backgroundColor: 'transparent',
    },
    // 选中段：主题 primary 实底；阴影色取主题 shadowColor（档位收口，见 scale.md），投影参数保留字面量。
    // nm-style: keep-local — unistyles 动态函数必须注册在 StyleSheet.create 里（主题依赖追踪靠它）。
    segmentActive: () => ({
        backgroundColor: theme.primary,
        shadowColor: theme.shadowColor,
        shadowOffset: {width: 0, height: 1},
        shadowOpacity: 0.08,
        shadowRadius: 3,
        elevation: 2,
    }),
    // nm-style: keep-local — 同上。
    label: (active: boolean) => ({fontSize: theme.fontMd, fontWeight: '600', color: active ? theme.onPrimary : theme.textSecondary}),
}));
