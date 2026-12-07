/**
 * 提示词工具组卡样式（exp/unistyles 迁入 src/styles）。
 * 视觉对齐智能体配置 blockCard 体系：1px 边 + 左 3px primary 粗条；子卡沉一档
 * （bgSecondary），格子白底浮起（「灰→白→灰→白」明度交替最末一档）。
 * 状态点三色：ok 绿 / error 红 / 其余（lost 等）中性，运行时按状态派生。
 */
import {StyleSheet} from 'react-native-unistyles';

export const promptToolGroupCardStyles = StyleSheet.create(theme => ({
    // blockCard 形态（智能体配置 PersistBlocksCard 同款）：1px 边 + 左 3px 粗条；
    // 组头收窄（minHeight 28：只是一个函数名，不需要 40 高的块头）。
    card: {
        borderWidth: 1,
        borderLeftWidth: 3,
        borderRadius: 10,
        padding: 10,
        gap: theme.spaceSm,
        backgroundColor: theme.bgSecondary,
        borderColor: theme.border,
        borderLeftColor: theme.primary,
    },
    head: {flexDirection: 'row', alignItems: 'center', gap: theme.spaceSm, minHeight: 28},
    headLeft: {flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1},
    dot: (status: 'ok' | 'error' | 'lost') => ({width: 8, height: 8, borderRadius: 4, backgroundColor: {ok: theme.success, error: theme.danger, lost: theme.textTertiary}[status]}),
    name: {fontSize: theme.fontLg, fontWeight: '600', flexShrink: 1, color: theme.text},
    parallel: {
        fontSize: 10,
        borderWidth: StyleSheet.hairlineWidth,
        borderStyle: 'dashed',
        borderRadius: 4,
        paddingHorizontal: theme.spaceXs,
        color: theme.textTertiary,
        borderColor: theme.borderLight,
    },
    // 状态文案用主题正文色：语义色浅底对比 1.86~2.54:1 低于 3:1 门槛，仅用于装饰性状态点。
    statusLabel: {fontSize: theme.fontXs, color: theme.text},
    chevron: {fontSize: theme.fontLg, marginLeft: 'auto', color: theme.textTertiary},
    cells: {gap: 10},
    // 格子：第三层，白底浮起 + 细一号左条与圆角。
    cell: {
        borderWidth: StyleSheet.hairlineWidth,
        borderLeftWidth: 3,
        borderRadius: theme.radiusSm,
        paddingHorizontal: 10,
        paddingVertical: theme.spaceSm,
        gap: 6,
        backgroundColor: theme.surface,
        borderColor: theme.borderLight,
        borderLeftColor: theme.primary,
    },
    // 格头标签 pill（badge 形态）：描边款，色随 textSecondary。
    cellLabel: {
        fontSize: 10,
        fontWeight: '600',
        borderWidth: StyleSheet.hairlineWidth,
        borderRadius: 6,
        paddingVertical: 1,
        paddingHorizontal: 6,
        alignSelf: 'flex-start',
        overflow: 'hidden',
        color: theme.textSecondary,
        borderColor: theme.borderLight,
    },
    // code(lost)：悬挂 use 的占位正文灰显。
    code: (lost: boolean) => ({fontFamily: 'monospace', fontSize: theme.fontXs, lineHeight: theme.lineHeightXs, color: lost ? theme.textTertiary : theme.text}),
}));
