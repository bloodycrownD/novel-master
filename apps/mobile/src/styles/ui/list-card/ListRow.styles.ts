/** 列表行样式：60 高行、勾选圈选中态（主题 primary）、按压淡染与箭头位。 */
import {StyleSheet} from 'react-native-unistyles';
import {Scheme} from '@/ui/theme/scheme';
import {rowTitle, rowHint} from '@/styles/shared/text.styles';
import {disabledOpacity} from '@/styles/shared/control.styles';

// title / help / rowDisabled 与共享预设 rowTitle / rowHint / disabledOpacity 逐项一致 →
// 工厂体内展开预设函数（函数形态随主题重算，形态约定见 shared/text.styles 头注）。
export const listRowStyles = StyleSheet.create(theme => ({
    row: {flexDirection: 'row', alignItems: 'center', gap: theme.spaceMd, minHeight: 60, paddingLeft: theme.spaceLg, paddingRight: theme.spaceSm, paddingVertical: 10},
    // 按压淡染（text 3% alpha）；注册成动态函数才能随主题重算。
    // nm-style: keep-local — unistyles 动态函数必须注册在 StyleSheet.create 里（主题依赖追踪靠它）。
    rowPressed: () => ({backgroundColor: Scheme.withAlpha(theme.text, 0.03)}),
    main: {flex: 1, minWidth: 0},
    valueText: {fontSize: theme.fontLg, color: theme.textSecondary},
    chevronBox: {flexShrink: 0, width: 24, height: 24, alignItems: 'center', justifyContent: 'center'},
    // 勾选圈：选中实底主题 primary，未选 surface 底描边 border。
    // nm-style: keep-local — 同上。
    check: (selected: boolean) => ({flexShrink: 0, width: 18, height: 18, borderWidth: 1.5, borderRadius: 4, alignItems: 'center', justifyContent: 'center', backgroundColor: selected ? theme.primary : theme.surface, borderColor: selected ? theme.primary : theme.border}),
    title: {...rowTitle(theme)},
    help: {...rowHint(theme)},
    rowDisabled: {...disabledOpacity(theme)},
}));
