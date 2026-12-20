/**
 * MCP 服务器详情页样式：布局 + 颜色统一走 unistyles 主题（ThemeProvider 喂值）。
 */
import {StyleSheet} from 'react-native-unistyles';

export const mcpServerDetailStyles = StyleSheet.create(theme => ({
    centered: {flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.background},
    hintLine: {fontSize: theme.fontLg, lineHeight: theme.lineHeightMd, paddingHorizontal: theme.spaceLg, paddingVertical: theme.spaceSm, color: theme.textSecondary},
}));
