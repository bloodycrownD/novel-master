/** 选项弹窗行样式：行高 / 图标槽 / 标签（选中态文字取主题 primary，经动态函数）。 */
import {StyleSheet} from 'react-native-unistyles';

export const choiceDialogStyles = StyleSheet.create(theme => ({
    item: {height: 50, flexDirection: 'row', alignItems: 'center', gap: theme.spaceMd},
    iconSlot: {width: 20, alignItems: 'center'},
    // nm-style: keep-local — unistyles 动态函数必须注册在 StyleSheet.create 里（主题依赖追踪靠它）。
    label: (selected: boolean) => ({flex: 1, fontSize: theme.fontXl, color: selected ? theme.primary : theme.text}),
}));
