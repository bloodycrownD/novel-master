/**
 * 文件浏览器（独立形态宿主）样式（exp/unistyles 迁入 src/styles）。
 * 与会话列表同款卡片的左右留白与上下留白。
 */
import {StyleSheet} from 'react-native-unistyles';
import {squareIconButton} from '@/styles/shared/control.styles';
import {emptyHint} from '@/styles/shared/text.styles';

export const vfsFileManagerStyles = StyleSheet.create(theme => ({
    root: {flex: 1, backgroundColor: theme.background},
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: theme.spaceSm,
        paddingVertical: theme.spaceSm,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: theme.border,
    },
    navGroup: {flex: 1, flexDirection: 'row', alignItems: 'center', gap: theme.spaceSm},
    iconBtn: {...squareIconButton(theme)},
    iconBtnDisabled: {opacity: 0.4},
    path: {flex: 1, fontFamily: 'monospace', fontSize: theme.fontMd, color: theme.text},
    toolbarActions: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 2,
    },
    moreGlyph: {fontSize: 20, lineHeight: 22, color: theme.text},
    listContent: {paddingHorizontal: theme.spaceLg, paddingTop: theme.spaceSm, paddingBottom: theme.spaceLg},
    // 空态提示与 session-list-panel / project-drawer 同款（shared 预设 emptyHint）。
    empty: {...emptyHint(theme)},
}));
