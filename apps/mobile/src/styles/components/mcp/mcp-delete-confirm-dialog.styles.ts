/**
 * MCP 服务器删除确认弹窗样式（exp/unistyles 迁入 src/styles）。
 */
import {StyleSheet} from 'react-native-unistyles';

export const mcpDeleteConfirmDialogStyles = StyleSheet.create(theme => ({
    panel: {
        borderRadius: 16,
        width: '100%',
        paddingHorizontal: 20,
        paddingTop: 20,
        paddingBottom: 8,
    },
    title: {fontSize: 17, fontWeight: '600', marginBottom: 14, color: theme.text},
    body: {fontSize: 14, lineHeight: 21, marginBottom: 8, color: theme.textSecondary},
    actions: {flexDirection: 'row', justifyContent: 'flex-end', gap: 4},
}));
