/**
 * 取色面板样式（exp/unistyles 迁入 src/styles）。
 */
import {StyleSheet} from 'react-native-unistyles';

export const seedColorPanelStyles = StyleSheet.create(theme => ({
    picker: {width: '100%', gap: theme.spaceLg},
    // 圆角 20 无对应档位（档位只有 8/12/16），保留字面量；12 走通用圆角中档 radiusMd。
    panel: {height: 220, borderRadius: theme.radiusMd},
    hue: {height: 40, borderRadius: 20},
}));
