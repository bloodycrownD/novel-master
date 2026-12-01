/**
 * 徽标（chip）：胶囊底的文字标签，色面只由 tone × variant 决定，颜色全部来自主题 token。
 */
import React from 'react';
import {StyleSheet, Text} from 'react-native';
import {useTheme} from '@/ui/theme/ThemeContext';
import type {ThemeTokens} from '@/ui/theme/tokens';

export type BadgeTone = 'primary' | 'neutral' | 'warning' | 'error';
export type BadgeVariant = 'soft' | 'solid';

type Props = {
    children: string;
    tone: BadgeTone;
    variant: BadgeVariant;
    testID?: string;
};

// nm-style: keep-local — tone×variant→主题 token 的完整色对映射，内联会淹没组件主体
function colorsFor(tokens: ThemeTokens, tone: BadgeTone, variant: BadgeVariant): {backgroundColor: string; color: string} {
    if (variant === 'solid') {
        // 实心取各 tone 的主色做底：neutral / warning / error 主色没有 on 色 token，字色取在该底上可读的中性 token（warning 深色白字与 iOS 徽标惯例一致）。
        if (tone === 'primary') {
            return {backgroundColor: tokens.primary, color: tokens.onPrimary};
        }
        if (tone === 'neutral') {
            return {backgroundColor: tokens.text, color: tokens.surface};
        }
        if (tone === 'warning') {
            return {backgroundColor: tokens.warning, color: tokens.text};
        }
        return {backgroundColor: tokens.danger, color: tokens.surface};
    }
    // soft 取各 tone 的容器色对。
    if (tone === 'primary') {
        return {backgroundColor: tokens.primaryContainer, color: tokens.onPrimaryContainer};
    }
    if (tone === 'neutral') {
        return {backgroundColor: tokens.surfaceVariant, color: tokens.onSurfaceVariant};
    }
    if (tone === 'warning') {
        return {backgroundColor: tokens.warningContainer, color: tokens.onWarningContainer};
    }
    return {backgroundColor: tokens.errorContainer, color: tokens.onErrorContainer};
}

export function Badge({children, tone, variant, testID}: Props) {
    const {tokens} = useTheme();
    const colors = colorsFor(tokens, tone, variant);
    return <Text testID={testID} style={[styles.chip, {borderRadius: tokens.radiusFull}, colors]}>{children}</Text>;
}

const styles = StyleSheet.create({
    chip: {
        alignSelf: 'center',
        paddingHorizontal: 10,
        paddingVertical: 4,
        fontSize: 12,
        lineHeight: 16,
        overflow: 'hidden',
    },
});
