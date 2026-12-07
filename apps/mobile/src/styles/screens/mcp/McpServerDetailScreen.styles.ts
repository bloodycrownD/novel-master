/**
 * MCP 服务器详情页样式：布局 + 颜色统一走 unistyles 主题（ThemeProvider 喂值）；
 * server 状态行按状态档（success / secondary / danger）取色用动态函数实参。
 */
import {StyleSheet} from 'react-native-unistyles';

/** server 状态行的取色档（页面按连接状态归档，样式侧映射 token）。 */
export type McpStatusTone = 'success' | 'secondary' | 'danger';

export const mcpServerDetailStyles = StyleSheet.create(theme => ({
    centered: {flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.background},
    // nm-style: keep-local — unistyles 动态函数必须注册在 StyleSheet.create 里（主题依赖
    // 追踪靠它），内联进渲染会失去主题响应。
    statusLine: (tone: McpStatusTone) => {
        const colors = {success: theme.success, secondary: theme.textSecondary, danger: theme.danger} as const;
        return {fontSize: theme.fontLg, lineHeight: theme.lineHeightMd, paddingHorizontal: theme.spaceLg, paddingVertical: theme.spaceSm, color: colors[tone]};
    },
}));
