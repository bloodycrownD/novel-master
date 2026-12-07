/**
 * 目录收录规则表单样式（exp/unistyles 迁入 src/styles）。
 */
import {StyleSheet} from 'react-native-unistyles';

export const directoryRuleSheetStyles = StyleSheet.create(theme => ({
    sheet: {
        // maxHeight（设计稿 92%）由本样式给；无键盘输入，不再走 adaptive 收缩
        borderTopLeftRadius: 26,
        borderTopRightRadius: 26,
        maxHeight: '92%',
        overflow: 'hidden',
    },
    grab: {width: 36, height: 4, borderRadius: 2, marginTop: 10, alignSelf: 'center', backgroundColor: theme.border},
    header: {flexDirection: 'row', alignItems: 'center', paddingLeft: 16, paddingRight: 6, paddingTop: 6, paddingBottom: 8},
    headerText: {flex: 1, minWidth: 0},
    title: {fontSize: 18, fontWeight: '600', color: theme.text},
    subtitle: {flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2},
    subtitleText: {fontSize: 12, flexShrink: 1, color: theme.textSecondary},
    helpBtn: {width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center'},
    helpCircle: {width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.surfaceVariant},
    helpMark: {fontSize: 14, fontWeight: '700', color: theme.textSecondary},
    // maxHeight 收缩契约保留：小屏/大字号下内容向内收缩，底部按钮行不被裁（C-2）
    form: {maxHeight: 360, flexShrink: 1},
    cards: {gap: 10, paddingHorizontal: 16, paddingTop: 4},
    card: {borderWidth: 1, borderRadius: 18, backgroundColor: theme.surface, borderColor: theme.border},
    row: {
        flexDirection: 'row',
        alignItems: 'center',
        minHeight: 60,
        paddingLeft: 18,
        paddingRight: 14,
        gap: 12,
    },
    rowLine: {position: 'absolute', top: 0, left: 18, right: 0, height: StyleSheet.hairlineWidth, backgroundColor: theme.border},
    rowLabel: {flex: 1, fontSize: 15, fontWeight: '500', color: theme.text},
    rowControl: {flexDirection: 'row', alignItems: 'center'},
    helpCard: {padding: 14},
    helpScroll: {flexShrink: 1, paddingBottom: 4},
    helpTitle: {fontSize: 18, fontWeight: '600', paddingHorizontal: 16, marginTop: 8, marginBottom: 8, color: theme.text},
    helpCardTop: {flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6},
    helpCardTitle: {fontSize: 15, fontWeight: '600', flex: 1, color: theme.text},
    helpCardBody: {fontSize: 12, lineHeight: 18, color: theme.textSecondary},
    actions: {
        flexDirection: 'row',
        gap: 10,
        paddingHorizontal: 16,
        paddingTop: 10,
        paddingBottom: 14,
        marginTop: 8,
    },
    cancelBtn: {flexBasis: 96, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center'},
    saveBtn: {flex: 1, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.primary},
    actionTextMuted: {fontSize: 15, fontWeight: '600', color: theme.textSecondary},
    actionTextOnPrimary: {fontSize: 15, fontWeight: '600', color: theme.alwaysWhite},
}));
