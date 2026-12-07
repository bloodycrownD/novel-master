/**
 * 图标块样式：40×40 块（底色与圆角经动态函数——强调色随 danger / tintByName
 * 运行时变化，18% alpha 由组件现算传入）与 24×24 bare 盒子。圆角取主题 menuCornerRadius。
 */
import {StyleSheet} from 'react-native-unistyles';

export const iconTileStyles = StyleSheet.create(theme => ({
    // nm-style: keep-local — unistyles 动态函数必须注册在 StyleSheet.create 里（主题依赖追踪靠它）。
    tile: (background: string) => ({flexShrink: 0, width: 40, height: 40, alignItems: 'center', justifyContent: 'center', backgroundColor: background, borderRadius: theme.menuCornerRadius}),
    bare: {flexShrink: 0, width: 24, height: 24, alignItems: 'center', justifyContent: 'center'},
    icon: {margin: 0},
}));
