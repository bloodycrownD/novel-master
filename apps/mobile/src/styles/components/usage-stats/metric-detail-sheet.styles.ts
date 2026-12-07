/**
 * 指标条用量详情底部 sheet 样式（exp/unistyles 迁入 src/styles）。
 */
import {StyleSheet} from 'react-native-unistyles';

export const metricDetailSheetStyles = StyleSheet.create(theme => ({
    sheet: {
        borderTopLeftRadius: theme.menuCornerRadius,
        borderTopRightRadius: theme.menuCornerRadius,
        paddingHorizontal: theme.spaceLg,
        paddingTop: theme.spaceLg,
        paddingBottom: theme.spaceXl,
        maxHeight: '70%',
    },
    heading: {fontSize: theme.fontTitle, fontWeight: '600', color: theme.text},
    hint: (tone: 'muted' | 'danger') => ({fontSize: theme.fontMd, paddingVertical: theme.spaceMd, color: tone === 'danger' ? theme.danger : theme.textSecondary}),
    body: {marginTop: theme.spaceXs},
    row: {
        flexDirection: 'row',
        alignItems: 'baseline',
        justifyContent: 'space-between',
        gap: theme.spaceMd,
        paddingVertical: 5,
    },
    sectionLabel: {color: theme.textSecondary, fontSize: theme.fontSm, fontWeight: '600', marginTop: theme.spaceMd, marginBottom: theme.spaceXs},
    rowLabel: {color: theme.textSecondary, fontSize: theme.fontMd},
    rowValue: {color: theme.text, fontSize: theme.fontMd, fontWeight: '500'},
    emptyRow: {color: theme.textSecondary, fontSize: theme.fontMd, paddingVertical: 6},
}));
