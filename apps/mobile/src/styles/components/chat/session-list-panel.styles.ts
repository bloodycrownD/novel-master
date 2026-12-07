/**
 * 会话列表面板样式（exp/unistyles 迁入 src/styles）。
 */
import {StyleSheet} from 'react-native-unistyles';

export const sessionListPanelStyles = StyleSheet.create(theme => ({
    fill: {flex: 1, minHeight: 0},
    hidden: {display: 'none'},
    list: {flex: 1},
    listContent: {paddingHorizontal: 16, paddingTop: 8},
    empty: {textAlign: 'center', marginTop: 32, color: theme.textSecondary},
}));
