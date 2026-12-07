/**
 * 提示词 workplace 文件列表卡样式（exp/unistyles 迁入 src/styles）。
 * blockCard 形态（与叶子/工具组卡同层的列表壳，无组头）：1px 边 + 左 3px primary 粗条；
 * 预览卡是第三层白底浮起 + 细左条。
 */
import {StyleSheet} from 'react-native-unistyles';

export const promptWorkplaceCardStyles = StyleSheet.create(theme => ({
    card: {
        borderWidth: 1,
        borderLeftWidth: 3,
        borderRadius: 10,
        padding: 10,
        backgroundColor: theme.bgSecondary,
        borderColor: theme.border,
        borderLeftColor: theme.primary,
    },
    list: {gap: 2},
    fileBlock: {gap: 6},
    // 文件列表行：单行紧凑（路径 + 展示档 + chevron），底部 hairline 分隔。
    fileRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: theme.spaceSm,
        minHeight: 34,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: theme.borderLight,
        paddingVertical: 2,
    },
    path: {
        fontFamily: 'monospace',
        fontSize: theme.fontSm,
        flexShrink: 1,
        flexGrow: 1,
        color: theme.text,
    },
    // 展示档 pill（badge 形态描边款）。
    display: {
        fontSize: 10,
        fontWeight: '600',
        borderWidth: StyleSheet.hairlineWidth,
        borderRadius: 6,
        paddingVertical: 1,
        paddingHorizontal: 6,
        overflow: 'hidden',
        color: theme.textSecondary,
        borderColor: theme.borderLight,
    },
    fileChevron: {fontSize: theme.fontMd, color: theme.textTertiary},
    // 预览卡：列表行下方展开（第三层白底浮起 + 细左条）。
    preview: {
        borderWidth: StyleSheet.hairlineWidth,
        borderLeftWidth: 3,
        borderRadius: theme.radiusSm,
        paddingHorizontal: 10,
        paddingVertical: theme.spaceSm,
        backgroundColor: theme.surface,
        borderColor: theme.borderLight,
        borderLeftColor: theme.primary,
    },
    code: {fontFamily: 'monospace', fontSize: theme.fontXs, lineHeight: theme.lineHeightXs, color: theme.text},
}));
