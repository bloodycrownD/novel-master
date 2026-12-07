/**
 * 只读的状态卡：指标行优先；没有指标但给了 message 出提示行；再往下是可选的 notice 条。
 */
import React from 'react';
import {Text, View} from 'react-native';
import {preferenceMetricCardStyles as styles} from '@/styles/ui/preference-row/PreferenceMetricCard.styles';
import {SettingsCard} from './SettingsCard';

type Metric = {label: string; value: string; tone?: 'default' | 'warning' | 'success'};

type Props = {
    title: string;
    hint?: string;
    message?: string;
    metrics?: Metric[];
    notice?: string;
    noticeTone?: 'warning' | 'muted';
    testID?: string;
};

export function PreferenceMetricCard({title, hint, message, metrics, notice, noticeTone = 'muted', testID}: Props) {
    // 指标行优先；无指标但给了 message 出提示行；两者皆无不渲染
    let statusNode: React.ReactNode = null;
    if (metrics != null && metrics.length > 0) {
        statusNode = (
            <View style={styles.metricRow}>
                {metrics.map(metric => (
                    <View key={metric.label} style={styles.metric}>
                        <Text style={styles.metricLabel}>{metric.label}</Text>
                        <Text style={styles.metricValue(metric.tone ?? 'default')} numberOfLines={1}>
                            {metric.value}
                        </Text>
                    </View>
                ))}
            </View>
        );
    } else if (message) {
        statusNode = <Text style={styles.message}>{message}</Text>;
    }

    const variantStyles = styles.useVariants({tone: noticeTone});
    return (
        <SettingsCard title={title} hint={hint} testID={testID}>
            {statusNode}
            {notice ? <Text style={variantStyles.notice}>{notice}</Text> : null}
        </SettingsCard>
    );
}
