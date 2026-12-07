/**
 * 设置卡片：可选的小标题 + 小字 + 圆角卡片，卡片内整体留 14 的边距、不画分隔线。
 * 偏好行组成的分组用 PreferenceGroup，这一种放表格、图表、输入区等整块内容。
 */
import React from 'react';
import {Text, View} from 'react-native';
import {groupCardStyles} from '@/styles/ui/preference-row/group-card.styles';
import {settingsCardStyles as styles} from '@/styles/ui/preference-row/SettingsCard.styles';

type Props = {
    title?: string;
    /** 标题下的说明小字，空串不渲染。 */
    hint?: string;
    children: React.ReactNode;
    testID?: string;
};

export function SettingsCard({title, hint, children, testID}: Props) {
    return (
        <View style={styles.group} testID={testID}>
            {title ? (
                <Text style={styles.title}>
                    {title}
                </Text>
            ) : null}
            {hint ? (
                <Text style={styles.hint}>
                    {hint}
                </Text>
            ) : null}
            <View style={[groupCardStyles.card, styles.card]} testID={testID ? `${testID}-card` : undefined}>
                {children}
            </View>
        </View>
    );
}
