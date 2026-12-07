/**
 * 长文本盒行样式（风格稿 skill-forms 的 .lrow）。文本区值文字一律淡灰（负责人
 * 2026-12-07 拍板：有值 textSecondary、无值占位 textTertiary——文本区永远只读展示，
 * 观感与禁用输入框一致，不再有「可编辑时用 text」的分支）。
 */
import {StyleSheet} from 'react-native-unistyles';
import {rowTitle, rowHint} from '@/styles/shared/text.styles';
import {disabledOpacity} from '@/styles/shared/control.styles';

// title / help / rowDisabled 与共享预设 rowTitle / rowHint / disabledOpacity 逐项一致 →
// 工厂体内展开预设函数（函数形态随主题重算，形态约定见 shared/text.styles 头注）。
export const preferenceLongTextBoxRowStyles = StyleSheet.create(theme => ({
    // 左右内边距与 PreferenceRow 对齐（同一张卡里边缘才齐）；标题行到文本区的间距照风格稿 .lbox 的 margin-top 6。
    row: {paddingLeft: theme.spaceLg, paddingRight: 18, paddingVertical: 10, gap: 6},
    head: {flexDirection: 'row', alignItems: 'center', gap: theme.spaceMd, minHeight: 30},
    main: {flex: 1, minWidth: 0},
    // 铅笔的槽与 DialogField 的行尾按钮同规格（28 高 + hitSlop 6），触控热区不小于行内其它元素。
    editBox: {width: 28, height: 28, alignItems: 'center', justifyContent: 'center'},
    // 文本区照风格稿 .lbox：输入框同款填充底色与圆角，10/12 内边距，42 最小高，文字完整换行不截断。
    box: {minHeight: 42, paddingVertical: 10, paddingHorizontal: theme.spaceMd, backgroundColor: theme.surfaceVariant, borderRadius: theme.fieldCornerRadius},
    // 有值 textSecondary、无值（占位/未填）textTertiary；不分禁用与否（见文件头裁定）。
    // nm-style: keep-local — unistyles 动态函数必须注册在 StyleSheet.create 里（主题依赖追踪靠它）。
    boxText: (hasValue: boolean) => ({fontSize: theme.fontLg, lineHeight: 21, color: hasValue ? theme.textSecondary : theme.textTertiary}),
    title: {...rowTitle(theme)},
    help: {...rowHint(theme)},
    rowDisabled: {...disabledOpacity(theme)},
}));
