/**
 * 文件预览（markdown / 纯文本 / front matter 卡）样式（exp/unistyles 迁入 src/styles）。
 */
import {StyleSheet} from 'react-native-unistyles';

export const fileMarkdownPreviewStyles = StyleSheet.create(theme => ({
    root: {gap: 16},
    fillRoot: {flex: 1, minHeight: 0},
    webBody: {flex: 1, minHeight: 0},
    rnBodyScroll: {flex: 1, minHeight: 0},
    rnBodyContent: {flexGrow: 1},
    empty: {fontSize: 14, color: theme.textSecondary},
    plain: {fontFamily: 'monospace', fontSize: 14, lineHeight: 20, color: theme.text},
    fmCard: {
        borderWidth: StyleSheet.hairlineWidth,
        borderRadius: 10,
        padding: 12,
        gap: 8,
        backgroundColor: theme.bgSecondary,
        borderColor: theme.border,
    },
    fmTitle: {
        fontSize: 12,
        fontWeight: '600',
        textTransform: 'uppercase',
        letterSpacing: 0.5,
        color: theme.textSecondary,
    },
    fmRow: {gap: 2},
    fmKey: {fontSize: 12, fontWeight: '500', color: theme.textSecondary},
    fmValue: {fontSize: 15, lineHeight: 21, color: theme.text},
    mdEmptyBody: {color: theme.textSecondary, fontSize: 14},
    fmEmpty: {color: theme.textSecondary, fontSize: 13},
}));
