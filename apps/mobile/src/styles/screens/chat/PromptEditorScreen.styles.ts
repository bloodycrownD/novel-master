/**
 * 全屏提示词编辑页样式：布局 + 颜色统一走 unistyles 主题（ThemeProvider 喂值）；
 * composer 变体底排 @/$ 圆钮的布局继续复用 components/chat/composer-toolbar-style
 * 的共享样式（别片导出），本文件只补随主题变的颜色。
 */
import {StyleSheet} from 'react-native-unistyles';
import {fill, fillMinHeight} from '@/styles/shared/layout.styles';

export const promptEditorStyles = StyleSheet.create(theme => ({
    composerWrap: {...fillMinHeight(theme)},
    actionRow: {
        flexDirection: 'row',
        justifyContent: 'flex-end',
        alignItems: 'center',
        gap: theme.spaceSm,
        paddingHorizontal: theme.spaceMd,
        paddingVertical: 6,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: theme.border,
    },
    composerToolBtn: {borderColor: theme.border},
    composerToolBtnText: {color: theme.textSecondary, fontSize: theme.fontXxl},
}));
