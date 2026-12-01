/**
 * 列表卡片基座：会话行与文件行共用——白底圆角卡片、左侧 40×40 accent-soft
 * 图标块、标题 + 副标题、徽标组、行尾槽（勾选框 / 行菜单）；选中态只换描边色。
 */
import React from 'react';
import {Platform, Pressable, StyleSheet, Text, View} from 'react-native';
import {IconButton} from 'react-native-paper';
import {Scheme} from '@/ui/theme/scheme';
import {useTheme} from '@/ui/theme/ThemeContext';

type Props = {
    testID: string;
    /** 图标块是装饰不朗读，行的朗读文案由这里给。 */
    accessibilityLabel: string;
    onPress: () => void;
    onLongPress?: () => void;
    selected?: boolean;
    /** 图标块用的 paper 图标名（Material Community Icons）。 */
    icon: string;
    title: string;
    /** 副标题（相对时间 / 文件数 / 纳入·展示状态）；空串不渲染，不留空行占高。 */
    subtitle?: string;
    /** 标题右侧徽标组（Badge 列表），由调用方拼好。 */
    badges?: React.ReactNode;
    /** 行尾槽：批量勾选框 / 行菜单等，固定 40 高居中，进出批量态行高不跳。 */
    trailing?: React.ReactNode;
};

export function ListCard({testID, accessibilityLabel, onPress, onLongPress, selected = false, icon, title, subtitle, badges, trailing}: Props) {
    const {tokens} = useTheme();
    // 图标块是主色的浅底（withAlpha 约 18% 不透明度），不用 primaryContainer：种子色饱和时容器色过重。
    const accentSoft = Scheme.withAlpha(tokens.primary, 0.18);

    return (
        <Pressable
            testID={testID}
            role="button"
            accessibilityLabel={accessibilityLabel}
            onPress={onPress}
            onLongPress={onLongPress}
            style={[styles.card, selected ? {borderColor: tokens.primary} : null, {backgroundColor: tokens.surface, shadowColor: tokens.text}]}
        >
            <View style={[styles.tile, {backgroundColor: accentSoft}]}>
                <IconButton icon={icon} iconColor={tokens.primary} size={20} style={styles.tileIcon} />
            </View>
            <View style={styles.main}>
                <Text style={[styles.title, {color: tokens.text}]} numberOfLines={1}>
                    {title}
                </Text>
                {subtitle ? (
                    <Text style={[styles.sub, {color: tokens.textSecondary}]} numberOfLines={1}>
                        {subtitle}
                    </Text>
                ) : null}
            </View>
            {badges}
            <View style={styles.slot}>{trailing}</View>
        </Pressable>
    );
}

const styles = StyleSheet.create({
    card: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        borderRadius: 14,
        borderWidth: 2,
        borderColor: 'transparent',
        paddingHorizontal: 14,
        paddingVertical: 13,
        marginBottom: 10,
        ...Platform.select({
            android: {elevation: 1},
            ios: {shadowOffset: {width: 0, height: 1}, shadowOpacity: 0.08, shadowRadius: 3},
        }),
    },
    tile: {
        width: 40,
        height: 40,
        borderRadius: 12,
        alignItems: 'center',
        justifyContent: 'center',
    },
    tileIcon: {margin: 0},
    // paper 的 Menu 会给锚点按钮上下各垫 6；限高 40，行高才和多选态的勾选框一致。
    slot: {height: 40, justifyContent: 'center', gap: 12},
    main: {flex: 1, minWidth: 0, gap: 2},
    title: {fontSize: 15, fontWeight: '600'},
    sub: {fontSize: 13},
});
