/**
 * 设置卡片：可选的小标题 + 小字 + 圆角卡片，卡片内整体留 14 的边距、不画分隔线。
 * 偏好行组成的分组用 PreferenceGroup，这一种放表格、图表、输入区等整块内容。
 */
import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {useTheme} from '@/ui/theme/ThemeContext';
import {GROUP_CARD_STYLE} from './group-card-style';

type Props = {
    title?: string;
    /** 标题下的说明小字，空串不渲染。 */
    hint?: string;
    children: React.ReactNode;
    testID?: string;
};

export function SettingsCard({title, hint, children, testID}: Props) {
    const {tokens} = useTheme();

    return (
        <View style={styles.group} testID={testID}>
            {title ? (
                <Text style={[styles.title, {color: tokens.textSecondary}]}>
                    {title}
                </Text>
            ) : null}
            {hint ? (
                <Text style={[styles.hint, {color: tokens.textTertiary}]}>
                    {hint}
                </Text>
            ) : null}
            <View style={[GROUP_CARD_STYLE, styles.card, {backgroundColor: tokens.surface, shadowColor: tokens.text}]} testID={testID ? `${testID}-card` : undefined}>
                {children}
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    group: {gap: 10},
    title: {fontSize: 12, fontWeight: '600', letterSpacing: 0.2, paddingHorizontal: 6},
    hint: {fontSize: 12, lineHeight: 18, paddingHorizontal: 6},
    card: {padding: 14},
});
