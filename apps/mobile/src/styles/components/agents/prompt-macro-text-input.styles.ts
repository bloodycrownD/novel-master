/**
 * 动态区宏链输入壳样式（exp/unistyles 迁入 src/styles）。
 * 表单外壳复刻 main 版 FormTextInput 外观（内边距由 web 按 metrics 施加）；
 * chip 底/描边是 primary 加 alpha 派生（原 `${tokens.primary}14`/`33` 口径不变）。
 */
import {StyleSheet} from 'react-native-unistyles';

export const promptMacroTextInputStyles = StyleSheet.create(theme => ({
    root: {gap: theme.spaceSm},
    shell: {
        borderWidth: StyleSheet.hairlineWidth,
        borderRadius: theme.fieldCornerRadius,
        overflow: 'hidden',
        backgroundColor: theme.bgSecondary,
        borderColor: theme.borderLight,
    },
    chipRow: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: theme.spaceSm,
    },
    chipLabel: {fontSize: theme.fontSm, fontWeight: '600', color: theme.textSecondary},
    chip: {
        borderWidth: StyleSheet.hairlineWidth,
        borderRadius: theme.radiusFull,
        paddingHorizontal: 10,
        paddingVertical: 5,
        backgroundColor: `${theme.primary}14`,
        borderColor: `${theme.primary}33`,
    },
    chipDisabled: {opacity: 0.55},
    chipText: {fontSize: theme.fontMd, fontWeight: '600', color: theme.primary},
}));
