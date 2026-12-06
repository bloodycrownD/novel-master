/**
 * 徽标（chip）：胶囊底的文字标签，色面只由 tone × variant 决定（unistyles variants +
 * compoundVariants：soft 的色对挂在 tone 上，solid 各 tone 的色对经 compoundVariants 覆盖），
 * 颜色全部来自 Unistyles 主题 token。
 */
import React from 'react';
import {Text} from 'react-native';
import {StyleSheet} from 'react-native-unistyles';

export type BadgeTone = 'primary' | 'neutral' | 'warning' | 'error';
export type BadgeVariant = 'soft' | 'solid';

type Props = {
    children: string;
    tone: BadgeTone;
    variant: BadgeVariant;
    testID?: string;
};

const styles = StyleSheet.create(theme => ({
    chip: {
        alignSelf: 'center',
        paddingHorizontal: 8,
        paddingVertical: 3,
        fontSize: 11,
        lineHeight: 16,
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

export function Badge({children, tone, variant, testID}: Props) {
    const variantStyles = styles.useVariants({tone, variant});
    return <Text testID={testID} style={variantStyles.chip}>{children}</Text>;
}
