/**
 * 偏好行基座：左图标块 + 标题 / 小字 + 右侧值文字 / 徽标 / 内联控件 / 箭头，一行 60 高。
 * 传 onPress 是可点行（Pressable），不传是静态行（View）。分隔线由 PreferenceGroup 画，行自己不管。
 */
import React from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import {IconTile} from '@/ui/icon-tile/IconTile';
import {Badge, type BadgeTone} from '@/ui/badge/Badge';
import {LineIcon, type LineIconName} from '@/ui/icons/line-icons';
import {Scheme} from '@/ui/theme/scheme';
import {useTheme} from '@/ui/theme/ThemeContext';

/** 行首图标：单线图标名（图标块自动染强调色）或自定义节点。节点写 ReactElement 而不是 ReactNode：ReactNode 含 string，会把图标名联合整个吞掉。 */
export type PreferenceIcon = LineIconName | React.ReactElement;

export type PreferenceRowProps = {
    testID: string;
    /** 整行朗读文案。 */
    accessibilityLabel: string;
    /** 图标块内容；不传不渲染图标块。 */
    icon?: PreferenceIcon;
    /** 传了图标块按这个名称取色。 */
    tintByName?: string;
    title: string;
    /** 标题下小字；空串不渲染。 */
    help?: string;
    /** 右侧值文字；空串不渲染。 */
    value?: string;
    /** 值文字换行（缺省单行截断）：行值带状态后缀可能超宽时给（如「{label}（已关闭）」）。 */
    wrapValue?: boolean;
    valueEmpty?: boolean;
    badge?: string;
    badgeTone?: BadgeTone;
    /** 右侧内联控件；传了它行尾就归控件，不再画行尾图标。 */
    control?: React.ReactNode;
    /**
     * 行尾图标（单线图标名）。不传画一个同宽的空白占位——同一张卡里各行的值因此右对齐；
     * 传 'chevron' 就是可点行右侧的箭头。占位与箭头同宽，行宽不随图标有无变化。
     */
    trailingIcon?: LineIconName;
    onPress?: () => void;
    /** 标题与图标块染 danger。 */
    danger?: boolean;
    disabled?: boolean;
};

export function PreferenceRow({testID, accessibilityLabel, icon, tintByName, title, help, value, wrapValue = false, valueEmpty = false, badge, badgeTone = 'primary', control, trailingIcon, onPress, danger = false, disabled = false}: PreferenceRowProps) {
    const {tokens} = useTheme();
    const line = typeof icon === 'string' ? icon : undefined;

    const content = (
        <>
            {icon != null ? <IconTile line={line} icon={line ? undefined : icon} tintByName={tintByName} danger={danger} /> : null}
            <View style={styles.main}>
                <Text numberOfLines={1} style={[styles.val, {color: danger ? tokens.danger : tokens.text}]}>
                    {title}
                </Text>
                {help ? (
                    <Text numberOfLines={2} style={[styles.help, {color: tokens.textTertiary}]}>
                        {help}
                    </Text>
                ) : null}
            </View>
            {value ? <Text numberOfLines={wrapValue ? undefined : 1} style={[styles.valueText, {color: valueEmpty ? tokens.textTertiary : tokens.textSecondary}]}>{value}</Text> : null}
            {badge ? (
                <Badge tone={badgeTone} variant="soft">
                    {badge}
                </Badge>
            ) : null}
            {control ?? <PreferenceTrailingIcon name={trailingIcon} />}
        </>
    );

    if (onPress == null) {
        return (
            <View testID={testID} accessibilityLabel={accessibilityLabel} style={[styles.row, disabled && styles.rowDisabled]}>
                {content}
            </View>
        );
    }

    return (
        <Pressable testID={testID} role="button" accessibilityLabel={accessibilityLabel} accessibilityState={{disabled}} onPress={disabled ? undefined : onPress} style={({pressed}) => [styles.row, disabled && styles.rowDisabled, pressed && !disabled ? {backgroundColor: Scheme.withAlpha(tokens.text, 0.03)} : null]}>
            {content}
        </Pressable>
    );
}

const styles = StyleSheet.create({
    row: {flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, paddingLeft: 16, paddingRight: 18, paddingVertical: 10},
    rowDisabled: {opacity: 0.45},
    main: {flex: 1, minWidth: 0},
    val: {fontSize: 15, fontWeight: '600'},
    help: {fontSize: 12, lineHeight: 18, marginTop: 2},
    // 值文字必须可收缩且有上限：否则长值（接口地址）在收缩阶段会占满整行，flex:1 的标题被挤成 0 宽、整个消失。
    valueText: {fontSize: 14, flexShrink: 1, maxWidth: '62%'},
    // 槽与图标同宽（18），贴着值放（抵掉行 gap 12 里多出来的 6）：风格稿里值到箭头是 6、箭头到卡边是 18。
    chevronBox: {flexShrink: 0, width: 18, height: 24, marginLeft: -6, alignItems: 'center', justifyContent: 'center'},
});

/** 行尾图标槽：与 PreferenceRow 同一行末尾、同一个 24 宽的格子，画指定图标或空白占位。分组头与行共用，右边缘才对得齐。color 缺省是箭头那种灰，带语义的图标（认证方式）由调用方给主题色。 */
export function PreferenceTrailingIcon({name, color}: {name?: LineIconName; color?: string}) {
    const {tokens} = useTheme();
    return <View style={styles.chevronBox}>{name ? <LineIcon name={name} size={18} color={color ?? tokens.textTertiary} /> : null}</View>;
}
