/**
 * 目录收录规则表单样式（exp/unistyles 迁入 src/styles）。
 */
import {StyleSheet} from 'react-native-unistyles';
import {roundIconButton} from '@/styles/shared/control.styles';

export const directoryRuleSheetStyles = StyleSheet.create(theme => ({
    sheet: {
        // maxHeight（设计稿 92%）由本样式给；无键盘输入，不再走 adaptive 收缩
        borderTopLeftRadius: 26,
        borderTopRightRadius: 26,
        maxHeight: '92%',
        overflow: 'hidden',
    },
    grab: {width: 36, height: 4, borderRadius: 2, marginTop: 10, alignSelf: 'center', backgroundColor: theme.border},
    header: {flexDirection: 'row', alignItems: 'center', paddingLeft: theme.spaceLg, paddingRight: 6, paddingTop: 6, paddingBottom: theme.spaceSm},
    headerText: {flex: 1, minWidth: 0},
    title: {fontSize: theme.fontTitle, fontWeight: '600', color: theme.text},
    subtitle: {flexDirection: 'row', alignItems: 'center', gap: theme.spaceXs, marginTop: 2},
    subtitleText: {fontSize: theme.fontSm, flexShrink: 1, color: theme.textSecondary},
    // 帮助圆钮与 composer dock sendBtn 同款（shared 预设 roundIconButton）。
    helpBtn: {...roundIconButton(theme)},
    helpCircle: {width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.surfaceVariant},
    helpMark: {fontSize: theme.fontLg, fontWeight: '700', color: theme.textSecondary},
    // maxHeight 收缩契约保留：小屏/大字号下内容向内收缩，底部按钮行不被裁（C-2）
    form: {maxHeight: 360, flexShrink: 1},
    cards: {gap: 10, paddingHorizontal: theme.spaceLg, paddingTop: theme.spaceXs},
    card: {borderWidth: 1, borderRadius: 18, backgroundColor: theme.surface, borderColor: theme.border},
    row: {
        flexDirection: 'row',
        alignItems: 'center',
        minHeight: 60,
        paddingLeft: 18,
        paddingRight: 14,
        gap: theme.spaceMd,
    },
    rowLine: {position: 'absolute', top: 0, left: 18, right: 0, height: StyleSheet.hairlineWidth, backgroundColor: theme.border},
    rowLabel: {flex: 1, fontSize: theme.fontXl, fontWeight: '500', color: theme.text},
    rowControl: {flexDirection: 'row', alignItems: 'center'},
    helpCard: {padding: 14},
    helpScroll: {flexShrink: 1, paddingBottom: theme.spaceXs},
    helpTitle: {fontSize: theme.fontTitle, fontWeight: '600', paddingHorizontal: theme.spaceLg, marginTop: theme.spaceSm, marginBottom: theme.spaceSm, color: theme.text},
    helpCardTop: {flexDirection: 'row', alignItems: 'center', gap: theme.spaceSm, marginBottom: 6},
    helpCardTitle: {fontSize: theme.fontXl, fontWeight: '600', flex: 1, color: theme.text},
    helpCardBody: {fontSize: theme.fontSm, lineHeight: theme.lineHeightSm, color: theme.textSecondary},
    actions: {
        flexDirection: 'row',
        gap: 10,
        paddingHorizontal: theme.spaceLg,
        paddingTop: 10,
        paddingBottom: 14,
        marginTop: theme.spaceSm,
    },
    cancelBtn: {flexBasis: 96, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center'},
    saveBtn: {flex: 1, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.primary},
    actionTextMuted: {fontSize: theme.fontXl, fontWeight: '600', color: theme.textSecondary},
    actionTextOnPrimary: {fontSize: theme.fontXl, fontWeight: '600', color: theme.alwaysWhite},
}));
