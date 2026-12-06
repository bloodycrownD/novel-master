/**
 * 列表卡片基座（会话行 / 文件行 / 项目行共用）——白底 + 1 浅描边的圆角卡片（不投影），左侧 40×40 accent-soft
 * 图标块、标题 + 副标题、徽标组、行尾槽（勾选框 / 行菜单）；选中态只换描边色。
 */
import React from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import {IconTile} from '@/ui/icon-tile/IconTile';
import type {LineIconName} from '@/ui/icons/line-icons';
import {useTheme} from '@/ui/theme/ThemeContext';

type Props = {
    testID: string;
    /** 图标块是装饰不朗读，行的朗读文案由这里给。 */
    accessibilityLabel: string;
    onPress: () => void;
    onLongPress?: () => void;
    /** 置灰（不可用行）：降透明度、不响应点按。 */
    disabled?: boolean;
    selected?: boolean;
    /** 单线图标名（新界面优先给这个，自动染强调色）；与 icon 至少给一个。 */
    line?: LineIconName;
    /** 图标块内容：paper 图标名（Material Community Icons，自动染主题色）或自定义节点（如 emoji）。 */
    icon?: string | React.ReactNode;
    /** 传了就把图标块染色改为「按这个名称稳定取色」（会话 / 项目行用），不传仍是主题色。 */
    tintByName?: string;
    /** 标题（body 自定义内容时不需要）。 */
    title?: string;
    /** 副标题（相对时间 / 文件数 / 纳入·展示状态）；空串不渲染，不留空行占高。 */
    subtitle?: string;
    /** 标题右侧徽标组（Badge 列表），由调用方拼好。 */
    badges?: React.ReactNode;
    /**
     * 徽标改放到副标题那一行的行首（与副标题文字并排）。行尾已有开关 + 行菜单这类较宽的控件时用它：
     * 徽标留在标题行会把标题列挤到只剩七八十个 dp，标题和副标题都截得只剩几个字。
     */
    badgesOnSubtitle?: boolean;
    /** 行尾槽：批量勾选框 / 行菜单等，固定 40 高居中，进出批量态行高不跳。 */
    trailing?: React.ReactNode;
    /**
     * 整卡自定义内容：给了就替换「图标块 + 标题/副标题 + 徽标 + 行尾槽」整套布局，
     * 卡壳（描边、选中态、圆角、按压缩放）仍是本组件的。键值列表这类一卡多行、
     * 行内各自可点的卡片用它，行节点的手势自己管（含批量态的长按）。
     */
    body?: React.ReactNode;
};

export function ListCard({testID, accessibilityLabel, onPress, onLongPress, disabled = false, selected = false, line, icon, tintByName, title, subtitle, badges, badgesOnSubtitle = false, trailing, body}: Props) {
    const {tokens} = useTheme();

    return (
        <Pressable
            testID={testID}
            role="button"
            accessibilityLabel={accessibilityLabel}
            accessibilityState={{disabled}}
            disabled={disabled}
            onPress={onPress}
            onLongPress={onLongPress}
            style={[styles.card, disabled ? styles.cardDisabled : null, selected ? styles.cardSelected : null, {borderColor: selected ? tokens.primary : tokens.borderLight, backgroundColor: tokens.surface}]}
        >
            {body != null ? body : (
                <>
                    <IconTile line={line} icon={icon} tintByName={tintByName} />
                    <View style={styles.main}>
                        <Text style={[styles.title, {color: tokens.text}]} numberOfLines={1}>
                            {title}
                        </Text>
                        {badgesOnSubtitle && badges ? (
                            // 徽标自己撑起这一行：没有副标题时文字为空，行高留给徽标。
                            <View style={styles.subRow}>
                                {badges}
                                <Text style={[styles.sub, {color: tokens.textTertiary}]} numberOfLines={1}>
                                    {subtitle}
                                </Text>
                            </View>
                        ) : null}
                        {!(badgesOnSubtitle && badges) && subtitle ? (
                            <Text style={[styles.sub, {color: tokens.textTertiary}]} numberOfLines={1}>
                                {subtitle}
                            </Text>
                        ) : null}
                    </View>
                    {badgesOnSubtitle ? null : badges}
                    <View style={styles.slot}>{trailing}</View>
                </>
            )}
        </Pressable>
    );
}

const styles = StyleSheet.create({
    card: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        borderRadius: 16,
        borderWidth: 1,
        paddingHorizontal: 14,
        paddingVertical: 10,
        minHeight: 70,
        marginBottom: 8,
    },
    // 选中态描边加粗到 2：内边距各减 1，行高不变。
    cardSelected: {borderWidth: 2, paddingHorizontal: 13, paddingVertical: 9},
    cardDisabled: {opacity: 0.45},
    // paper 的 Menu 会给锚点按钮上下各垫 6；限高 40，行高才和多选态的勾选框一致。
    slot: {height: 40, justifyContent: 'center', gap: 12},
    main: {flex: 1, minWidth: 0},
    title: {fontSize: 15, fontWeight: '400'},
    subRow: {flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2},
    sub: {fontSize: 13, flexShrink: 1},
});
