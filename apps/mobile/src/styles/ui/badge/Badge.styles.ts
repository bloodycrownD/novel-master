/**
 * 徽标（chip）样式：胶囊底的文字标签，色面只由 tone × variant 决定（unistyles variants +
 * compoundVariants：soft 的色对挂在 tone 上，solid 各 tone 的色对经 compoundVariants 覆盖），
 * 颜色全部来自 Unistyles 主题 token。
 */
import {StyleSheet} from 'react-native-unistyles';

export const badgeStyles = StyleSheet.create(theme => ({
    chip: {
        alignSelf: 'center',
        paddingHorizontal: theme.spaceSm,
        paddingVertical: 3,
        fontSize: theme.fontXs,
        lineHeight: theme.lineHeightXs,
        overflow: 'hidden',
        borderRadius: theme.radiusFull,
        variants: {
            tone: {
                primary: {backgroundColor: theme.primaryContainer, color: theme.onPrimaryContainer},
                neutral: {backgroundColor: theme.surfaceVariant, color: theme.onSurfaceVariant},
                warning: {backgroundColor: theme.warningContainer, color: theme.onWarningContainer},
                error: {backgroundColor: theme.errorContainer, color: theme.onErrorContainer},
            },
            variant: {
                soft: {},
                solid: {},
            },
        },
        compoundVariants: [
            {tone: 'primary', variant: 'solid', styles: {backgroundColor: theme.primary, color: theme.onPrimary}},
            {tone: 'neutral', variant: 'solid', styles: {backgroundColor: theme.text, color: theme.surface}},
            {tone: 'warning', variant: 'solid', styles: {backgroundColor: theme.warning, color: theme.text}},
            {tone: 'error', variant: 'solid', styles: {backgroundColor: theme.danger, color: theme.surface}},
        ],
    },
}));
