/**
 * 图标块：40×40、圆角 12、强调色 18% 不透明度的浅底，图标居中并染同一强调色。
 * bare 是无底色的小图标盒子（24×24），给底部弹层菜单项等不套图标块的场合用。
 */
import React from 'react';
import {StyleSheet, View} from 'react-native';
import {IconButton} from 'react-native-paper';
import {Scheme} from '@/ui/theme/scheme';
import {useTheme} from '@/ui/theme/ThemeContext';
import {NameTint} from './name-tint';

type Props = {
    /** paper 图标名（自动染强调色）或自定义节点（由使用方自己取色）；沿用表情图标的入口传 `<EmojiIcon glyph="⚡" />`。 */
    icon: string | React.ReactNode;
    /** 传了按名称取强调色（代表实体的行）；不传是主题色（固定设置入口）。 */
    tintByName?: string;
    /** 强调色改 danger，优先于 tintByName。 */
    danger?: boolean;
    /** 无底色小图标：24 盒子、不设 backgroundColor。 */
    bare?: boolean;
};

export function IconTile({icon, tintByName, danger = false, bare = false}: Props) {
    const {tokens} = useTheme();
    // 浅底用 withAlpha 约 18% 不透明度，不用 primaryContainer：种子色饱和时容器色过重。
    let accent = tokens.primary;
    if (danger) {
        accent = tokens.danger;
    } else if (tintByName != null) {
        accent = NameTint.accent(tokens.primary, tintByName);
    }

    return (
        <View style={[bare ? styles.bare : styles.tile, bare ? null : {backgroundColor: Scheme.withAlpha(accent, 0.18)}]}>
            {typeof icon === 'string' ? <IconButton icon={icon} iconColor={accent} size={bare ? 22 : 20} style={styles.icon} /> : icon}
        </View>
    );
}

const styles = StyleSheet.create({
    tile: {flexShrink: 0, width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center'},
    bare: {flexShrink: 0, width: 24, height: 24, alignItems: 'center', justifyContent: 'center'},
    icon: {margin: 0},
});
