/** 列表行样式：60 高行、勾选圈选中态（主题 primary）、按压淡染与箭头位。 */
import {StyleSheet} from 'react-native-unistyles';
import {Scheme} from '@/ui/theme/scheme';

export const listRowStyles = StyleSheet.create(theme => ({
    row: {flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, paddingLeft: 16, paddingRight: 8, paddingVertical: 10},
    rowDisabled: {opacity: 0.45},
    // 按压淡染（text 3% alpha）；注册成动态函数才能随主题重算。
    // nm-style: keep-local — unistyles 动态函数必须注册在 StyleSheet.create 里（主题依赖追踪靠它）。
    rowPressed: () => ({backgroundColor: Scheme.withAlpha(theme.text, 0.03)}),
    main: {flex: 1, minWidth: 0},
    title: {fontSize: 15, fontWeight: '600', color: theme.text},
    help: {fontSize: 12, lineHeight: 18, marginTop: 2, color: theme.textTertiary},
    valueText: {fontSize: 14, color: theme.textSecondary},
    chevronBox: {flexShrink: 0, width: 24, height: 24, alignItems: 'center', justifyContent: 'center'},
    // 勾选圈：选中实底主题 primary，未选 surface 底描边 border。
    // nm-style: keep-local — 同上。
    check: (selected: boolean) => ({flexShrink: 0, width: 18, height: 18, borderWidth: 1.5, borderRadius: 4, alignItems: 'center', justifyContent: 'center', backgroundColor: selected ? theme.primary : theme.surface, borderColor: selected ? theme.primary : theme.border}),
}));
