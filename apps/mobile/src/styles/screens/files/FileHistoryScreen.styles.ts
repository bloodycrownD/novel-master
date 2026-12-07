/**
 * 文件历史页样式：布局 + 颜色统一走 unistyles 主题（ThemeProvider 喂值）；
 * 行尾徽标按 deleted / current 两态分叉用动态函数实参。
 */
import {StyleSheet} from 'react-native-unistyles';
import {screenFill, centerFill} from '@/styles/shared/layout.styles';
import {caption} from '@/styles/shared/text.styles';

export const fileHistoryStyles = StyleSheet.create(theme => ({
    root: {...screenFill(theme)},
    pathHeader: {fontSize: theme.fontSm, paddingHorizontal: theme.spaceLg, paddingVertical: theme.spaceSm, color: theme.textSecondary},
    center: {...centerFill(theme)},
    listContent: {paddingHorizontal: theme.spaceLg, paddingBottom: theme.spaceXxl},
    row: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: theme.spaceSm,
        paddingVertical: theme.spaceMd,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: theme.border,
    },
    rowMain: {flex: 1, gap: 2},
    rowVersion: {fontSize: theme.fontLg, fontWeight: '600', color: theme.text},
    rowMeta: {...caption(theme)},
    restoreText: {fontSize: theme.fontMd, color: theme.primary},
    rowTail: {flexDirection: 'row', alignItems: 'center', gap: 6},
    // nm-style: keep-local — unistyles 动态函数必须注册在 StyleSheet.create 里（主题依赖
    // 追踪靠它），内联进渲染会失去主题响应。
    tag: (kind: 'deleted' | 'current') => ({
        fontSize: theme.fontXs,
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
        borderRadius: theme.radiusSm,
        paddingHorizontal: 10,
        paddingVertical: theme.spaceXs,
        borderColor: theme.border,
    },
}));
