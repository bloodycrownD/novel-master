/**
 * Material Design Icons 字体名的存在性校验：glyphmap 直接取自字体包，名字与字体逐一对应。
 * IconButton 的「名字写错时兜底」共用这一份，不各处各引。
 *
 * @module icons/material-icons
 */
import glyphMapJson from '@react-native-vector-icons/material-design-icons/glyphmaps/MaterialDesignIcons.json';

const glyphMap = glyphMapJson as Record<string, number>;

export const MaterialIcons = {
    /** 名字在字体里真实存在；不在的名字渲染出来是问号，调用前先在这里拦。 */
    exists: (name: string): boolean => name in glyphMap,
} as const;
