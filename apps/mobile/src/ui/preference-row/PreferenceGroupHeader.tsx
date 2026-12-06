/**
 * 分组卡片头：卡内第一行，左侧组名（15 号 600）、右侧小字状态（12 号）。
 * 配 PreferenceGroup（不传 title/hint）作第一个子节点使用，头与首行之间的分隔线由组画；
 * 状态色四档：tertiary 灰（说明性状态）、primary 强调（已自定义）、success 绿（已连接类）、warning 警示（已关闭类）。
 * 设置页里「组名是卡内第一行」的分组一律用它（服务商配置、采样配置）。
 */
import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {useTheme} from '@/ui/theme/ThemeContext';
import {PreferenceTrailingIcon} from './PreferenceRow';
import type {LineIconName} from '@/ui/icons/line-icons';

export type PreferenceGroupHeaderTone = 'tertiary' | 'primary' | 'success' | 'warning';

/** 状态色档 → token 键；用查表代替链式三元。 */
const STATUS_TOKEN_KEY: Record<PreferenceGroupHeaderTone, 'textTertiary' | 'primary' | 'success' | 'warning'> = {tertiary: 'textTertiary', primary: 'primary', success: 'success', warning: 'warning'};

type Props = {
    title: string;
    /** 组名右侧的状态小字；不传只渲染组名。 */
    status?: string;
    statusTone?: PreferenceGroupHeaderTone;
    /** 行尾图标（与行的 trailingIcon 同一个槽）；不传是空白占位，状态小字因此与各行右对齐的值对齐。 */
    trailingIcon?: LineIconName;
    testID?: string;
};

export function PreferenceGroupHeader({title, status, statusTone = 'tertiary', trailingIcon, testID}: Props) {
    const {tokens} = useTheme();
    return (
        <View style={styles.header} testID={testID}>
            <Text style={[styles.title, {color: tokens.text}]} accessibilityRole="header">
                {title}
            </Text>
            {status ? <Text style={[styles.status, {color: tokens[STATUS_TOKEN_KEY[statusTone]]}]}>{status}</Text> : null}
            {/* 卡头的行尾图标表达的是一项内容（如当前认证方式），用主题色；和行的箭头（灰、表示可点）不是一回事。 */}
            <PreferenceTrailingIcon name={trailingIcon} color={tokens.primary} />
        </View>
    );
}

const styles = StyleSheet.create({
    // 组名撑满剩余宽度，状态小字被推到右侧、紧贴行尾图标槽；间距与左右内边距都和 PreferenceRow.row 一致，状态小字才和各行的值右对齐。
    header: {flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44, paddingLeft: 16, paddingRight: 18},
    title: {flex: 1, fontSize: 15, fontWeight: '600'},
    status: {fontSize: 12},
});
