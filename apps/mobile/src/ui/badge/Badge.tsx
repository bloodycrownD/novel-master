/**
 * 徽标（chip）：胶囊底的文字标签，色面只由 tone × variant 决定，颜色全部来自
 * Unistyles 主题 token（色对映射住 styles/ui/badge/Badge.styles）。
 */
import React from 'react';
import {Text} from 'react-native';
import {badgeStyles as styles} from '@/styles/ui/badge/Badge.styles';

export type BadgeTone = 'primary' | 'neutral' | 'warning' | 'error';
export type BadgeVariant = 'soft' | 'solid';

type Props = {
    children: string;
    tone: BadgeTone;
    variant: BadgeVariant;
    testID?: string;
};

export function Badge({children, tone, variant, testID}: Props) {
    const variantStyles = styles.useVariants({tone, variant});
    return <Text testID={testID} style={variantStyles.chip}>{children}</Text>;
}
