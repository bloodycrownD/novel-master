/**
 * 会话列表面板样式（exp/unistyles 迁入 src/styles）。
 */
import {StyleSheet} from 'react-native-unistyles';
import {fill, fillMinHeight} from '@/styles/shared/layout.styles';
import {emptyHint} from '@/styles/shared/text.styles';

export const sessionListPanelStyles = StyleSheet.create(theme => ({
    fill: {...fillMinHeight(theme)},
    hidden: {display: 'none'},
    list: {...fill(theme)},
    listContent: {paddingHorizontal: theme.spaceLg, paddingTop: theme.spaceSm},
    empty: {...emptyHint(theme)},
}));
