/** 偏好行基座样式：60 高行、danger 标题、空值淡灰、按压淡染与行尾图标槽。 */
import {StyleSheet} from 'react-native-unistyles';
import {Scheme} from '@/ui/theme/scheme';
import {rowHint} from '@/styles/shared/text.styles';
import {disabledOpacity} from '@/styles/shared/control.styles';

// help / rowDisabled 与共享预设 rowHint / disabledOpacity 逐项一致 → 工厂体内展开预设函数
// （函数形态随主题重算，形态约定见 shared/control.styles 头注）。
export const preferenceRowStyles = StyleSheet.create(theme => ({
    row: {flexDirection: 'row', alignItems: 'center', gap: theme.spaceMd, minHeight: 60, paddingLeft: theme.spaceLg, paddingRight: 18, paddingVertical: 10},
    // 按压淡染（text 3% alpha）；注册成动态函数才能随主题重算。
    // nm-style: keep-local — unistyles 动态函数必须注册在 StyleSheet.create 里（主题依赖追踪靠它）。
    rowPressed: () => ({backgroundColor: Scheme.withAlpha(theme.text, 0.03)}),
    main: {flex: 1, minWidth: 0},
    // 标题 danger 行染 danger（与图标块一致）。
    // nm-style: keep-local — 同上。
    title: (danger: boolean) => ({fontSize: theme.fontXl, fontWeight: '600', color: danger ? theme.danger : theme.text}),
    // 值文字必须可收缩且有上限：否则长值（接口地址）在收缩阶段会占满整行，flex:1 的标题被挤成 0 宽、整个消失。
    // 空值占位取 textTertiary（与 help 同档），实值 textSecondary。
    // nm-style: keep-local — 同上。
    valueText: (empty: boolean) => ({fontSize: theme.fontLg, flexShrink: 1, maxWidth: '62%', color: empty ? theme.textTertiary : theme.textSecondary}),
    // 槽与图标同宽（18），贴着值放（抵掉行 gap 12 里多出来的 6）：风格稿里值到箭头是 6、箭头到卡边是 18。
    chevronBox: {flexShrink: 0, width: 18, height: 24, marginLeft: -6, alignItems: 'center', justifyContent: 'center'},
    help: {...rowHint(theme)},
    rowDisabled: {...disabledOpacity(theme)},
}));
