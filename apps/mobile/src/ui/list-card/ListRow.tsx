/**
 * 列表行：图标块 + 标题 / 小字 + 右侧徽标或值文字 + 尾部插槽 + 箭头，一行 60 高（风格稿的 .row）。
 * batchMode 为真时图标块换成勾选框：点它只切换选中，不冒泡到行。
 * LineIcon 的 color 是 props（非样式），经 useUnistyles 取主题值。
 */
import React from 'react';
import {Pressable, Text, View} from 'react-native';
import {useUnistyles} from 'react-native-unistyles';
import {Badge, type BadgeTone} from '@/ui/badge/Badge';
import {IconTile} from '@/ui/icon-tile/IconTile';
import {LineIcon, type LineIconName} from '@/ui/icons/line-icons';
import {listRowStyles as styles} from '@/styles/ui/list-card/ListRow.styles';

type Props = {
    testID: string;
    /** 整行朗读文案。 */
    accessibilityLabel: string;
    onPress: () => void;
    /** 长按（分组卡内技能行进多选）；不传不响应。 */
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
    const {theme} = useUnistyles();

    let leading: React.ReactNode = null;
    if (batchMode) {
        leading = (
            <Pressable testID={`${testID}-check`} role="checkbox" accessibilityLabel={accessibilityLabel} accessibilityState={{checked: selected, disabled}} onPress={disabled || onToggleSelect == null ? undefined : onToggleSelect} hitSlop={12} style={styles.check(selected)}>
                {selected ? <LineIcon name="check" color={theme.alwaysWhite} size={14} /> : null}
            </Pressable>
        );
    } else if (line != null) {
        leading = <IconTile line={line} tintByName={tintByName} />;
    }

    const content = (
        <>
            {leading}
            <View style={styles.main}>
                <Text numberOfLines={1} style={styles.title}>
                    {title}
                </Text>
                {help ? (
                    <Text numberOfLines={2} style={styles.help}>
                        {help}
                    </Text>
                ) : null}
            </View>
            {badge ? (
                <Badge tone={badgeTone} variant="soft">
                    {badge}
                </Badge>
            ) : null}
            {value ? <Text numberOfLines={1} style={styles.valueText}>{value}</Text> : null}
            {trailing}
            {trailing == null ? (
                <View style={styles.chevronBox}>
                    <LineIcon name="chevron" size={18} color={theme.textTertiary} />
                </View>
            ) : null}
        </>
    );

    return (
        <Pressable testID={testID} role="button" accessibilityLabel={accessibilityLabel} accessibilityState={{disabled}} onPress={disabled ? undefined : onPress} onLongPress={disabled ? undefined : onLongPress} style={({pressed}) => [styles.row, disabled && styles.rowDisabled, pressed && !disabled ? styles.rowPressed() : null]}>
            {content}
        </Pressable>
    );
}
