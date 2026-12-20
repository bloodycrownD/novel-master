/**
 * 网站站点详情页样式：布局 + 颜色统一走 unistyles 主题（ThemeProvider 喂值）。
 */
import {StyleSheet} from 'react-native-unistyles';

// nm-style: keep-tmp-rule — 样式表文件名沿用 <屏幕>.styles.ts 约定，导出名去掉 Screen 段只保留功能前缀。
export const websiteSiteDetailStyles = StyleSheet.create(theme => ({
    centered: {flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.background},
}));
