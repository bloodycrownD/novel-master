/** 批量头部组合件样式：计数吃掉剩余宽度，把全选开关推到行尾（原新建按钮的位置）。 */
import {StyleSheet} from 'react-native-unistyles';

export const batchHeaderStyles = StyleSheet.create(theme => ({
    row: {flex: 1, flexDirection: 'row', alignItems: 'center', minWidth: 0},
    count: {flex: 1, marginLeft: theme.spaceMd, fontSize: theme.fontXl, fontWeight: '600', color: theme.text},
}));
