/**
 * 文件历史页样式：布局 + 颜色统一走 unistyles 主题（ThemeProvider 喂值）；
 * 行尾徽标按 deleted / current 两态分叉用动态函数实参。
 */
import {StyleSheet} from 'react-native-unistyles';

export const fileHistoryStyles = StyleSheet.create(theme => ({
    root: {flex: 1, backgroundColor: theme.background},
    pathHeader: {fontSize: 12, paddingHorizontal: 16, paddingVertical: 8, color: theme.textSecondary},
    center: {flex: 1, justifyContent: 'center', alignItems: 'center'},
    listContent: {paddingHorizontal: 16, paddingBottom: 24},
    row: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingVertical: 12,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: theme.border,
    },
    rowMain: {flex: 1, gap: 2},
    rowVersion: {fontSize: 14, fontWeight: '600', color: theme.text},
    rowMeta: {fontSize: 12, color: theme.textSecondary},
    restoreText: {fontSize: 13, color: theme.primary},
    rowTail: {flexDirection: 'row', alignItems: 'center', gap: 6},
    // nm-style: keep-local — unistyles 动态函数必须注册在 StyleSheet.create 里（主题依赖
    // 追踪靠它），内联进渲染会失去主题响应。
    tag: (kind: 'deleted' | 'current') => ({
        fontSize: 11,
        borderWidth: StyleSheet.hairlineWidth,
        borderRadius: 4,
        paddingHorizontal: 5,
        paddingVertical: 1,
        overflow: 'hidden',
        color: kind === 'deleted' ? theme.danger : theme.primary,
        borderColor: kind === 'deleted' ? theme.danger : theme.primary,
    }),
    restoreBtn: {
        borderWidth: StyleSheet.hairlineWidth,
        borderRadius: 8,
        paddingHorizontal: 10,
        paddingVertical: 4,
        borderColor: theme.border,
    },
}));
