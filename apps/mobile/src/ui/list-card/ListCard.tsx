/**
 * 列表卡片基座（会话行 / 文件行 / 项目行共用）——白底 + 1 浅描边的圆角卡片（不投影），左侧 40×40 accent-soft
 * 图标块、标题 + 副标题、徽标组、行尾槽（勾选框 / 行菜单）；选中态只换描边色。
 */
import React from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import {IconButton} from 'react-native-paper';
import {Scheme} from '@/ui/theme/scheme';
import {Hct, argbFromHex, hexFromArgb} from '@material/material-color-utilities';
import {useTheme} from '@/ui/theme/ThemeContext';
import type {ThemeTokens} from '@/ui/theme/tokens';

/** 名称取色的色相偏移（度）：0 是主题色本身；正向偏暖、负向偏冷，180 是补色。 */
const NAME_HUE_OFFSETS = [0, 40, -40, 105, -105, 180, 70, -70] as const;

/** 名称取色的最低饱和度：种子色太灰时邻色会糊成一片灰，抬到这个值才分得开。 */
const NAME_MIN_CHROMA = 40;

const nameTintCache = new Map<string, string>();

type Props = {
    testID: string;
    /** 图标块是装饰不朗读，行的朗读文案由这里给。 */
    accessibilityLabel: string;
    onPress: () => void;
    onLongPress?: () => void;
    selected?: boolean;
    /** 图标块内容：paper 图标名（Material Community Icons，自动染主题色）或自定义节点（如 emoji）。 */
    icon: string | React.ReactNode;
    /** 传了就把图标块染色改为「按这个名称稳定取色」（会话 / 项目行用），不传仍是主题色。 */
    tintByName?: string;
    title: string;
    /** 副标题（相对时间 / 文件数 / 纳入·展示状态）；空串不渲染，不留空行占高。 */
    subtitle?: string;
    /** 标题右侧徽标组（Badge 列表），由调用方拼好。 */
    badges?: React.ReactNode;
    /** 行尾槽：批量勾选框 / 行菜单等，固定 40 高居中，进出批量态行高不跳。 */
    trailing?: React.ReactNode;
};

export function ListCard({testID, accessibilityLabel, onPress, onLongPress, selected = false, icon, tintByName, title, subtitle, badges, trailing}: Props) {
    const {tokens} = useTheme();
    // 图标块是主色的浅底（withAlpha 约 18% 不透明度），不用 primaryContainer：种子色饱和时容器色过重。
    let accent = tokens.primary;
    if (tintByName != null) {
        // 按名称稳定取色（同一个名字永远同一个颜色）：FNV-1a 哈希到色相偏移表，以主题色为 0° 绕色环取邻色；
        // 色板不写死，换主题色整列跟着变、深浅随明暗模式走。
        let hash = 0x811c9dc5;
        for (let i = 0; i < tintByName.length; i++) {
            hash ^= tintByName.charCodeAt(i);
            hash = Math.imul(hash, 0x01000193) >>> 0;
        }
        const offset = NAME_HUE_OFFSETS[hash % NAME_HUE_OFFSETS.length];
        const key = `${tokens.primary}|${offset}`;
        const hit = nameTintCache.get(key);
        if (hit) {
            accent = hit;
        } else {
            const base = Hct.fromInt(argbFromHex(tokens.primary));
            accent = hexFromArgb(Hct.from((base.hue + offset + 360) % 360, Math.max(base.chroma, NAME_MIN_CHROMA), base.tone).toInt());
            if (nameTintCache.size > 256) {
                nameTintCache.clear();
            }
            nameTintCache.set(key, accent);
        }
    }
    const accentSoft = Scheme.withAlpha(accent, 0.18);

    return (
        <Pressable
            testID={testID}
            role="button"
            accessibilityLabel={accessibilityLabel}
            onPress={onPress}
            onLongPress={onLongPress}
            style={[styles.card, selected ? styles.cardSelected : null, {borderColor: selected ? tokens.primary : tokens.borderLight, backgroundColor: tokens.surface}]}
        >
            <View style={[styles.tile, {backgroundColor: accentSoft}]}>
                {typeof icon === 'string' ? <IconButton icon={icon} iconColor={accent} size={20} style={styles.tileIcon} /> : icon}
            </View>
            <View style={styles.main}>
                <Text style={[styles.title, {color: tokens.text}]} numberOfLines={1}>
                    {title}
                </Text>
                {subtitle ? (
                    <Text style={[styles.sub, {color: tokens.textTertiary}]} numberOfLines={1}>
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
        borderRadius: 16,
        borderWidth: 1,
        paddingHorizontal: 14,
        paddingVertical: 10,
        minHeight: 70,
        marginBottom: 8,
    },
    // 选中态描边加粗到 2：内边距各减 1，行高不变。
    cardSelected: {borderWidth: 2, paddingHorizontal: 13, paddingVertical: 9},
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
    title: {fontSize: 15, fontWeight: '400'},
    sub: {fontSize: 13},
});
