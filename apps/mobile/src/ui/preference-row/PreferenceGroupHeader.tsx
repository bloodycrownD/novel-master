/**
 * 分组卡片头：卡内第一行，左侧组名（15 号 600）、右侧小字状态（12 号）。
 * 配 PreferenceGroup（不传 title/hint）作第一个子节点使用，头与首行之间的分隔线由组画；
 * 状态色四档：tertiary 灰（说明性状态）、primary 强调（已自定义）、success 绿（已连接类）、warning 警示（已关闭类）。
 * 设置页里「组名是卡内第一行」的分组一律用它（服务商配置、采样配置）。
 * 行尾图标色是 props（非样式），经 useUnistyles 取主题值。
 */
import React from 'react';
import {Text, View} from 'react-native';
import {useUnistyles} from 'react-native-unistyles';
import {preferenceGroupHeaderStyles as styles} from '@/styles/ui/preference-row/PreferenceGroupHeader.styles';
import {PreferenceTrailingIcon} from './PreferenceRow';
import type {LineIconName} from '@/ui/icons/line-icons';

export type PreferenceGroupHeaderTone = 'tertiary' | 'primary' | 'success' | 'warning';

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
    const {theme} = useUnistyles();
    const variantStyles = styles.useVariants({tone: statusTone});
    return (
        <View style={styles.header} testID={testID}>
            <Text style={styles.title} accessibilityRole="header">
                {title}
            </Text>
            {status ? <Text style={variantStyles.status}>{status}</Text> : null}
            {/* 卡头的行尾图标表达的是一项内容（如当前认证方式），用主题色；和行的箭头（灰、表示可点）不是一回事。 */}
            <PreferenceTrailingIcon name={trailingIcon} color={theme.primary} />
        </View>
    );
}
