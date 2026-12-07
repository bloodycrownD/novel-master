/**
 * 取色面板样式（exp/unistyles 迁入 src/styles）。
 */
import {StyleSheet} from 'react-native-unistyles';

export const seedColorPanelStyles = StyleSheet.create(theme => ({
    picker: {width: '100%', gap: 16},
    // 圆角 12 / 20：ThemeTokens 无对应语义 token，保留字面量（值不变）。
    panel: {height: 220, borderRadius: 12},
    hue: {height: 40, borderRadius: 20},
}));
