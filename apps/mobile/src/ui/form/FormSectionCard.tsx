/**
 * Elevated card wrapping a form section (aligned with list cards / prototype).
 * 卡片外壳样式来自 styles/ui/card/card.styles（cardStyles），标题/提示色取 unistyles 主题。
 */
import React, {type ReactNode} from 'react';
import {Text, View} from 'react-native';
import {cardStyles} from '@/styles/ui/card/card.styles';
import {formSectionCardStyles as styles} from '@/styles/ui/form/FormSectionCard.styles';

type Props = {
    title?: string;
    rightAction?: ReactNode;
    hint?: string;
    children?: ReactNode;
};

export function FormSectionCard({
    title,
    rightAction,
    hint,
    children,
}: Props) {
    return (
        <View style={[cardStyles.card, cardStyles.cardSurface]}>
            {title != null || rightAction != null ? (
                <View style={styles.header}>
                    {title != null ? (
                        <Text style={styles.title}>{title}</Text>
                    ) : (
                        <View style={styles.flex} />
                    )}
                    {rightAction ?? null}
                </View>
            ) : null}
            {hint != null ? (
                <Text style={styles.hint}>{hint}</Text>
            ) : null}
            {children != null ? <View style={styles.body}>{children}</View> : null}
        </View>
    );
}
