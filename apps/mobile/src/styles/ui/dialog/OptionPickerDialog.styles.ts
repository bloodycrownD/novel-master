/** 统一选项选择弹窗样式：底部列表 sheet（顶部圆角 24，主题无对应档位）与选项行排版。 */
import {StyleSheet} from 'react-native-unistyles';
import {fill} from '@/styles/shared/layout.styles';

export const optionPickerDialogStyles = StyleSheet.create(theme => ({
    sheet: {borderTopLeftRadius: 24, borderTopRightRadius: 24, maxHeight: '75%'},
    itemMain: {...fill(theme)},
    // nm-style: keep-local — unistyles 动态函数必须注册在 StyleSheet.create 里（主题依赖追踪靠它）。
    itemTitle: (selected: boolean) => ({fontSize: theme.fontXl, color: selected ? theme.primary : theme.text}),
    itemHelp: {fontSize: theme.fontSm, color: theme.textTertiary},
}));
