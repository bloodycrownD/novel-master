/**
 * 分组卡片头：卡内第一行，左侧组名（15 号 600）、右侧小字状态（12 号）。
 * 配 PreferenceGroup（不传 title/hint）作第一个子节点使用，头与首行之间的分隔线由组画；
 * 状态色三档：tertiary 灰（说明性状态）、primary 强调（已自定义）、success 绿（已连接类）。
 * 设置页里「组名是卡内第一行」的分组一律用它（服务商配置、采样配置）。
 */
import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {useTheme} from '@/ui/theme/ThemeContext';

export type PreferenceGroupHeaderTone = 'tertiary' | 'primary' | 'success';

/** 状态色档 → token 键；用查表代替链式三元。 */
const STATUS_TOKEN_KEY: Record<PreferenceGroupHeaderTone, 'textTertiary' | 'primary' | 'success'> = {tertiary: 'textTertiary', primary: 'primary', success: 'success'};

type Props = {
    title: string;
    /** 组名右侧的状态小字；不传只渲染组名。 */
    status?: string;
    statusTone?: PreferenceGroupHeaderTone;
    testID?: string;
};

export function PreferenceGroupHeader({title, status, statusTone = 'tertiary', testID}: Props) {
    const {tokens} = useTheme();
    return (
        <View style={styles.header} testID={testID}>
            <Text style={[styles.title, {color: tokens.text}]} accessibilityRole="header">
                {title}
            </Text>
            {status ? <Text style={[styles.status, {color: tokens[STATUS_TOKEN_KEY[statusTone]]}]}>{status}</Text> : null}
        </View>
    );
}

const styles = StyleSheet.create({
    header: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 44, paddingLeft: 16, paddingRight: 18},
    title: {fontSize: 15, fontWeight: '600'},
    status: {fontSize: 12},
});
