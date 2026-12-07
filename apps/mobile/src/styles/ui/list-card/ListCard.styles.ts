/** 列表卡片基座样式：白底圆角卡 + 选中描边（主题 primary）/常态浅描边两档、禁用降透明。 */
import {StyleSheet} from 'react-native-unistyles';

export const listCardStyles = StyleSheet.create(theme => ({
    card: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        borderRadius: 16,
        borderWidth: 1,
        paddingHorizontal: 14,
        paddingVertical: 10,
        minHeight: 70,
        marginBottom: 8,
        backgroundColor: theme.surface,
        variants: {
            state: {
                normal: {borderColor: theme.borderLight},
                selected: {borderColor: theme.primary},
            },
        },
    },
    // 选中态描边加粗到 2：内边距各减 1，行高不变。
    cardSelected: {borderWidth: 2, paddingHorizontal: 13, paddingVertical: 9},
    cardDisabled: {opacity: 0.45},
    // paper 的 Menu 会给锚点按钮上下各垫 6；限高 40，行高才和多选态的勾选框一致。
    slot: {height: 40, justifyContent: 'center', gap: 12},
    main: {flex: 1, minWidth: 0},
    title: {fontSize: 15, fontWeight: '400', color: theme.text},
    subRow: {flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2},
    sub: {fontSize: 13, flexShrink: 1, color: theme.textTertiary},
}));
