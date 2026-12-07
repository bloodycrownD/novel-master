/**
 * 指标条用量详情底部 sheet 样式（exp/unistyles 迁入 src/styles）。
 */
import {StyleSheet} from 'react-native-unistyles';

export const metricDetailSheetStyles = StyleSheet.create(theme => ({
    sheet: {
        borderTopLeftRadius: theme.menuCornerRadius,
        borderTopRightRadius: theme.menuCornerRadius,
        paddingHorizontal: 16,
        paddingTop: 16,
        paddingBottom: 20,
        maxHeight: '70%',
    },
    heading: {fontSize: 18, fontWeight: '600', color: theme.text},
    hint: (tone: 'muted' | 'danger') => ({fontSize: 13, paddingVertical: 12, color: tone === 'danger' ? theme.danger : theme.textSecondary}),
    body: {marginTop: 4},
    row: {
        flexDirection: 'row',
        alignItems: 'baseline',
        justifyContent: 'space-between',
        gap: 12,
        paddingVertical: 5,
    },
    sectionLabel: {color: theme.textSecondary, fontSize: 12, fontWeight: '600', marginTop: 12, marginBottom: 4},
    rowLabel: {color: theme.textSecondary, fontSize: 13},
    rowValue: {color: theme.text, fontSize: 13, fontWeight: '500'},
    emptyRow: {color: theme.textSecondary, fontSize: 13, paddingVertical: 6},
}));
