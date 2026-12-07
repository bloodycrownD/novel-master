/**
 * prompt 布局卡内区块的小标题行样式（comp-rest/C-3；exp/unistyles 迁入 src/styles）：
 * 左侧区名 + 右侧「添加」，persist 与 dynamic 两个区块共用。
 */
import {StyleSheet} from 'react-native-unistyles';

export const promptSectionHeadStyles = StyleSheet.create(theme => ({
    head: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 40},
    label: {fontSize: theme.fontSm, fontWeight: '700', color: theme.text},
}));
