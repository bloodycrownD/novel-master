/**
 * 文件浏览器（独立形态宿主）样式（exp/unistyles 迁入 src/styles）。
 * 与会话列表同款卡片的左右留白与上下留白。
 */
import {StyleSheet} from 'react-native-unistyles';

export const vfsFileManagerStyles = StyleSheet.create(theme => ({
    root: {flex: 1, backgroundColor: theme.background},
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 8,
        paddingVertical: 8,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: theme.border,
    },
    navGroup: {flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8},
    iconBtn: {
        width: 40,
        height: 40,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 10,
    },
    iconBtnDisabled: {opacity: 0.4},
    path: {flex: 1, fontFamily: 'monospace', fontSize: 13, color: theme.text},
    toolbarActions: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 2,
    },
    moreGlyph: {fontSize: 20, lineHeight: 22, color: theme.text},
    listContent: {paddingHorizontal: 16, paddingTop: 8, paddingBottom: 16},
    empty: {textAlign: 'center', marginTop: 32, color: theme.textSecondary},
}));
