/**
 * MCP 服务器删除确认弹窗样式（exp/unistyles 迁入 src/styles）。
 */
import {StyleSheet} from 'react-native-unistyles';

export const mcpDeleteConfirmDialogStyles = StyleSheet.create(theme => ({
    panel: {
        borderRadius: theme.radiusLg,
        width: '100%',
        paddingHorizontal: theme.spaceXl,
        paddingTop: theme.spaceXl,
        paddingBottom: theme.spaceSm,
    },
    title: {fontSize: 17, fontWeight: '600', marginBottom: 14, color: theme.text},
    body: {fontSize: theme.fontLg, lineHeight: 21, marginBottom: theme.spaceSm, color: theme.textSecondary},
    actions: {flexDirection: 'row', justifyContent: 'flex-end', gap: theme.spaceXs},
}));
