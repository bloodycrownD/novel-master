/**
 * 图标块：40×40、圆角 menuCornerRadius、强调色 18% 不透明度的浅底，单线图标（line）居中并染同一强调色。
 * bare 是无底色的小图标盒子（24×24），给底部弹层菜单项等不套图标块的场合用；设置页一律传 line。
 */
import React from 'react';
import {StyleSheet, View} from 'react-native';
import {IconButton} from 'react-native-paper';
import {LineIcon, type LineIconName} from '@/ui/icons/line-icons';
import {Scheme} from '@/ui/theme/scheme';
import {useTheme} from '@/ui/theme/ThemeContext';
import {NameTint} from '@/lib/logic/icon-tile/name-tint';

type Props = {
    /** 存量 paper 图标名或自定义图标节点，给还没迁到单线图标的列表行（ListCard）用；新界面优先给 line。 */
    icon?: string | React.ReactNode;
    /** 单线图标（染强调色）；与 icon 至少给一个。 */
    line?: LineIconName;
    /** 传了按名称取强调色（代表实体的行）；不传是主题色（固定设置入口）。 */
    tintByName?: string;
    /** 强调色改 danger，优先于 tintByName。 */
    danger?: boolean;
    /** 无底色小图标：24 盒子、不设 backgroundColor。 */
    bare?: boolean;
};

export function IconTile({icon, line, tintByName, danger = false, bare = false}: Props) {
    const {tokens} = useTheme();
    // 浅底用 withAlpha 约 18% 不透明度，不用 primaryContainer：种子色饱和时容器色过重。
    let accent = tokens.primary;
    if (danger) {
        accent = tokens.danger;
    } else if (tintByName != null) {
        accent = NameTint.accent(tokens.primary, tintByName);
    }

    let content: React.ReactNode = icon;
    if (line != null) {
        content = <LineIcon name={line} color={accent} size={bare ? 22 : 20} />;
    } else if (typeof icon === 'string') {
        content = <IconButton icon={icon} iconColor={accent} size={bare ? 22 : 20} style={styles.icon} />;
    }

    return (
        <View style={[bare ? styles.bare : styles.tile, bare ? null : {backgroundColor: Scheme.withAlpha(accent, 0.18), borderRadius: tokens.menuCornerRadius}]}>
            {content}
        </View>
    );
}

const styles = StyleSheet.create({
    tile: {flexShrink: 0, width: 40, height: 40, alignItems: 'center', justifyContent: 'center'},
    bare: {flexShrink: 0, width: 24, height: 24, alignItems: 'center', justifyContent: 'center'},
    icon: {margin: 0},
});
