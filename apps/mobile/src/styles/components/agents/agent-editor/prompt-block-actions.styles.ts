/**
 * prompt 块卡头部的上移/下移/删除操作行样式（comp-rest/C-3；exp/unistyles 迁入 src/styles）。
 */
import {StyleSheet} from 'react-native-unistyles';

export const promptBlockActionsStyles = StyleSheet.create(theme => ({
    actions: {flexDirection: 'row', gap: theme.spaceXs},
}));
