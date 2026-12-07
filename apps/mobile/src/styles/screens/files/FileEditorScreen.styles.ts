/**
 * 文件编辑页样式：布局 + 颜色统一走 unistyles 主题（ThemeProvider 喂值）。
 */
import {StyleSheet} from 'react-native-unistyles';

export const fileEditorStyles = StyleSheet.create(theme => ({
    center: {flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: theme.background},
    statsRow: {
        paddingHorizontal: 16,
        paddingVertical: 6,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: theme.border,
    },
    statsText: {fontSize: 12, color: theme.textSecondary},
    previewLoading: {flex: 1, justifyContent: 'center', alignItems: 'center'},
    editor: {flex: 1, minHeight: 0},
}));
