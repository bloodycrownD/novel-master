/**
 * 键值列表页（服务商请求头 / 自定义参数共用本体）样式（exp/unistyles 迁入 src/styles）。
 * 行值三态：normal 正文 / danger 标红 / muted 灰（未设置或多选态未选中）；
 * 按压底色 = 正文色 3% alpha（Scheme.withAlpha 原口径）。
 */
import {StyleSheet} from 'react-native-unistyles';
import {Scheme} from '@/ui/theme/scheme';

export const keyValueListScreenStyles = StyleSheet.create(theme => ({
    rows: {flex: 1},
    row: {flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 40, paddingVertical: 6},
    rowLabel: (dimmed: boolean) => ({width: 52, fontSize: theme.fontLg, color: dimmed ? theme.textTertiary : theme.text}),
    rowValue: (tone: 'normal' | 'danger' | 'muted') => ({flex: 1, fontFamily: 'monospace', fontSize: theme.fontMd, color: {normal: theme.text, danger: theme.danger, muted: theme.textTertiary}[tone]}),
    rowPressed: {backgroundColor: Scheme.withAlpha(theme.text, 0.03)},
}));
