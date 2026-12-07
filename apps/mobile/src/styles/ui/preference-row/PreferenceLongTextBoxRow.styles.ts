/**
 * 长文本盒行样式（风格稿 skill-forms 的 .lrow）。文本区值文字一律淡灰（负责人
 * 2026-12-07 拍板：有值 textSecondary、无值占位 textTertiary——文本区永远只读展示，
 * 观感与禁用输入框一致，不再有「可编辑时用 text」的分支）。
 */
import {StyleSheet} from 'react-native-unistyles';

export const preferenceLongTextBoxRowStyles = StyleSheet.create(theme => ({
    // 左右内边距与 PreferenceRow 对齐（同一张卡里边缘才齐）；标题行到文本区的间距照风格稿 .lbox 的 margin-top 6。
    row: {paddingLeft: 16, paddingRight: 18, paddingVertical: 10, gap: 6},
    rowDisabled: {opacity: 0.45},
    head: {flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 30},
    main: {flex: 1, minWidth: 0},
    title: {fontSize: 15, fontWeight: '600', color: theme.text},
    help: {fontSize: 12, lineHeight: 18, marginTop: 2, color: theme.textTertiary},
    // 铅笔的槽与 DialogField 的行尾按钮同规格（28 高 + hitSlop 6），触控热区不小于行内其它元素。
    editBox: {width: 28, height: 28, alignItems: 'center', justifyContent: 'center'},
    // 文本区照风格稿 .lbox：输入框同款填充底色与圆角，10/12 内边距，42 最小高，文字完整换行不截断。
    box: {minHeight: 42, paddingVertical: 10, paddingHorizontal: 12, backgroundColor: theme.surfaceVariant, borderRadius: theme.fieldCornerRadius},
    // 有值 textSecondary、无值（占位/未填）textTertiary；不分禁用与否（见文件头裁定）。
    // nm-style: keep-local — unistyles 动态函数必须注册在 StyleSheet.create 里（主题依赖追踪靠它）。
    boxText: (hasValue: boolean) => ({fontSize: 14, lineHeight: 21, color: hasValue ? theme.textSecondary : theme.textTertiary}),
}));
