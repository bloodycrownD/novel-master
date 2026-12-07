/**
 * 智能体列表页样式（exp/unistyles 迁入 src/styles）。
 */
import {StyleSheet} from 'react-native-unistyles';

export const agentListStyles = StyleSheet.create(theme => ({
    // 卡片之间的间距由 ListCard 自带（底部 8）；这里只给列表与页签、两侧的留白。
    list: {paddingTop: theme.spaceSm},
}));
