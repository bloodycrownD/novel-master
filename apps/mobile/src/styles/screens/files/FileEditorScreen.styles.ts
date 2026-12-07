/**
 * 文件编辑页样式：布局 + 颜色统一走 unistyles 主题（ThemeProvider 喂值）。
 */
import {StyleSheet} from 'react-native-unistyles';
import {fill, fillMinHeight, centerFill} from '@/styles/shared/layout.styles';
import {caption} from '@/styles/shared/text.styles';

export const fileEditorStyles = StyleSheet.create(theme => ({
    center: {flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: theme.background},
    statsRow: {
        paddingHorizontal: theme.spaceLg,
        paddingVertical: 6,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: theme.border,
    },
    statsText: {...caption(theme)},
    previewLoading: {...centerFill(theme)},
    editor: {...fillMinHeight(theme)},
}));
