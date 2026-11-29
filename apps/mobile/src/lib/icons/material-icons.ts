/**
 * Material Design Icons 名称的真源：glyphmap 直接取自字体包，名字与字体逐一对应。
 * 选择网格的数据源、IconButton 的存在性兜底共用这一份，不各处各引。
 *
 * @module icons/material-icons
 */
import glyphMapJson from '@react-native-vector-icons/material-design-icons/glyphmaps/MaterialDesignIcons.json';
import type {MaterialDesignIconsIconName} from '@react-native-vector-icons/material-design-icons';

const glyphMap = glyphMapJson as Record<string, number>;

export const MaterialIcons = {
    /** 全部图标名（排序，给选择网格与搜索用）。 */
    names: Object.keys(glyphMap).sort(),
    /** 名字在字体里真实存在；不在的名字渲染出来是问号，调用前先在这里拦。 */
    exists: (name: string): boolean => name in glyphMap,
    /** 存储里的名字一定来自 glyphmap，渲染点的 string 收窄在这里统一做。 */
    asIconName: (name: string): MaterialDesignIconsIconName => name as MaterialDesignIconsIconName,
} as const;
