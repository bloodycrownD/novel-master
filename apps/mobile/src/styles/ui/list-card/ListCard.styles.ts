/** 列表卡片基座样式：白底圆角卡 + 选中描边（主题 primary）/常态浅描边两档、禁用降透明。 */
import {StyleSheet} from 'react-native-unistyles';
import {disabledOpacity} from '@/styles/shared/control.styles';

// cardDisabled 与共享预设 disabledOpacity 逐项一致 → 工厂体内展开预设函数
// （函数形态随主题重算，形态约定见 shared/control.styles 头注）。
export const listCardStyles = StyleSheet.create(theme => ({
    card: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: theme.spaceMd,
        borderRadius: theme.radiusLg,
        borderWidth: 1,
        paddingHorizontal: 14,
        paddingVertical: 10,
        minHeight: 70,
        marginBottom: theme.spaceSm,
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
    // paper 的 Menu 会给锚点按钮上下各垫 6；限高 40，行高才和多选态的勾选框一致。
    slot: {height: 40, justifyContent: 'center', gap: theme.spaceMd},
    main: {flex: 1, minWidth: 0},
    title: {fontSize: theme.fontXl, fontWeight: '400', color: theme.text},
    subRow: {flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2},
    sub: {fontSize: theme.fontMd, flexShrink: 1, color: theme.textTertiary},
    cardDisabled: {...disabledOpacity(theme)},
}));
