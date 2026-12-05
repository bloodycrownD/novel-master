/**
 * 列表行：图标块 + 标题 / 小字 + 右侧徽标或值文字 + 尾部插槽 + 箭头，一行 60 高（风格稿的 .row）。
 * batchMode 为真时图标块换成勾选框：点它只切换选中，不冒泡到行。
 */
import React from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import {Badge, type BadgeTone} from '@/ui/badge/Badge';
import {IconTile} from '@/ui/icon-tile/IconTile';
import {LineIcon, type LineIconName} from '@/ui/icons/line-icons';
import {Scheme} from '@/ui/theme/scheme';
import {useTheme} from '@/ui/theme/ThemeContext';

type Props = {
    testID: string;
    /** 整行朗读文案。 */
    accessibilityLabel: string;
    onPress: () => void;
    /**
     * 长按（调用方传「进入多选并勾上这一行」，自己判断多选态不响应）。
     * 多选态下不能把它改成 undefined：长按触发后按松手时，手势实例发现长按回调没了会退回触发点击，把刚勾上的这行又点掉。
     */
    onLongPress?: () => void;
    line?: LineIconName;
    /** 传了图标块按这个名称取色。 */
    tintByName?: string;
    title: string;
    /** 标题下小字；空串不渲染。 */
    help?: string;
    badge?: string;
    badgeTone?: BadgeTone;
    /** 右侧值文字；空串不渲染。 */
    value?: string;
    /** 尾部内联控件；传了不再画箭头。 */
    trailing?: React.ReactNode;
    batchMode?: boolean;
    selected?: boolean;
    onToggleSelect?: () => void;
    disabled?: boolean;
};

export function ListRow({testID, accessibilityLabel, onPress, onLongPress, line, tintByName, title, help, badge, badgeTone = 'neutral', value, trailing, batchMode = false, selected = false, onToggleSelect, disabled = false}: Props) {
    const {tokens} = useTheme();

    let leading: React.ReactNode = null;
    if (batchMode) {
        leading = (
            <Pressable testID={`${testID}-check`} role="checkbox" accessibilityLabel={accessibilityLabel} accessibilityState={{checked: selected, disabled}} onPress={disabled || onToggleSelect == null ? undefined : onToggleSelect} hitSlop={12} style={[styles.check, {backgroundColor: selected ? tokens.primary : tokens.surface, borderColor: selected ? tokens.primary : tokens.border}]}>
                {selected ? <LineIcon name="check" color={tokens.alwaysWhite} size={14} /> : null}
            </Pressable>
        );
    } else if (line != null) {
        leading = <IconTile line={line} tintByName={tintByName} />;
    }

    const content = (
        <>
            {leading}
            <View style={styles.main}>
                <Text numberOfLines={1} style={[styles.title, {color: tokens.text}]}>
                    {title}
                </Text>
                {help ? (
                    <Text numberOfLines={2} style={[styles.help, {color: tokens.textTertiary}]}>
                        {help}
                    </Text>
                ) : null}
            </View>
            {badge ? (
                <Badge tone={badgeTone} variant="soft">
                    {badge}
                </Badge>
            ) : null}
            {value ? <Text numberOfLines={1} style={[styles.valueText, {color: tokens.textSecondary}]}>{value}</Text> : null}
            {trailing}
            {trailing == null ? (
                <View style={styles.chevronBox}>
                    <LineIcon name="chevron" size={18} color={tokens.textTertiary} />
                </View>
            ) : null}
        </>
    );

    return (
        <Pressable testID={testID} role="button" accessibilityLabel={accessibilityLabel} accessibilityState={{disabled}} onPress={disabled ? undefined : onPress} onLongPress={disabled ? undefined : onLongPress} style={({pressed}) => [styles.row, disabled && styles.rowDisabled, pressed && !disabled ? {backgroundColor: Scheme.withAlpha(tokens.text, 0.03)} : null]}>
            {content}
        </Pressable>
    );
}

const styles = StyleSheet.create({
    row: {flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, paddingLeft: 16, paddingRight: 8, paddingVertical: 10},
    rowDisabled: {opacity: 0.45},
    main: {flex: 1, minWidth: 0},
    title: {fontSize: 15, fontWeight: '600'},
    help: {fontSize: 12, lineHeight: 18, marginTop: 2},
    valueText: {fontSize: 14},
    chevronBox: {flexShrink: 0, width: 24, height: 24, alignItems: 'center', justifyContent: 'center'},
    check: {flexShrink: 0, width: 18, height: 18, borderWidth: 1.5, borderRadius: 4, alignItems: 'center', justifyContent: 'center'},
});
