/**
 * 全屏提示词编辑页样式：布局 + 颜色统一走 unistyles 主题（ThemeProvider 喂值）；
 * composer 变体底排 @/$ 圆钮的布局继续复用 components/chat/composer-toolbar-style
 * 的共享样式（别片导出），本文件只补随主题变的颜色。
 */
import {StyleSheet} from 'react-native-unistyles';

export const promptEditorStyles = StyleSheet.create(theme => ({
    composerWrap: {flex: 1, minHeight: 0},
    actionRow: {
        flexDirection: 'row',
        justifyContent: 'flex-end',
        alignItems: 'center',
        gap: 8,
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: theme.border,
    },
    composerToolBtn: {borderColor: theme.border},
    composerToolBtnText: {color: theme.textSecondary, fontSize: 16},
}));
