/**
 * 帮助弹窗的一段说明：小标题 + 正文（网站站点配置 / 智能排序规则共用）。
 * 颜色走 unistyles 主题（styles/ui/help-section/HelpSection.styles）。
 */
import React from 'react';
import {Text, View} from 'react-native';
import {helpSectionStyles as styles} from '@/styles/ui/help-section/HelpSection.styles';

type Props = {
    title: string;
    body: string;
};

export function HelpSection({title, body}: Props) {
    return (
        <View style={styles.section}>
            <Text style={styles.title}>{title}</Text>
            <Text style={styles.body}>{body}</Text>
        </View>
    );
}
