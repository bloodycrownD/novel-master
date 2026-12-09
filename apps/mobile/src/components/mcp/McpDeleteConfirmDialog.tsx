/**
 * MCP 服务器删除确认弹窗（列表多选删除与详情页顶栏删除共用）：正文列出待删的服务器 ID，
 * 确认后配置与 SKSP 密钥（bearer / headers / oauth）一并清除，不可撤销。
 */
import React from 'react';
import {Text, View} from 'react-native';
import {Button} from '@/ui/button/Button';
import {ModalShell} from '@/ui/dialog/ModalShell';
import {mcpDeleteConfirmDialogStyles} from '@/styles/components/mcp/mcp-delete-confirm-dialog.styles';
import {settingsTranslator} from '@/lib/utils/i18n/settings';

interface Props {
    /** 待删除的服务器 ID（空数组 = 收起）。 */
    readonly ids: readonly string[];
    /** 删除写库进行中。 */
    readonly deleting: boolean;
    readonly onCancel: () => void;
    readonly onConfirm: () => void;
    readonly testIDPrefix: string;
}

export function McpDeleteConfirmDialog({ids, deleting, onCancel, onConfirm, testIDPrefix}: Props) {
    return (
        <ModalShell visible={ids.length > 0} onClose={onCancel} variant="center" animationType="fade" panelStyle={mcpDeleteConfirmDialogStyles.panel}>
            <Text style={mcpDeleteConfirmDialogStyles.title}>{settingsTranslator({key: 'settings.mcp.delete_title'})}</Text>
            {ids.map(id => (
                <Text key={id} style={mcpDeleteConfirmDialogStyles.body}>
                    {settingsTranslator({key: 'settings.mcp.delete_notice', params: {id}})}
                </Text>
            ))}
            <View style={mcpDeleteConfirmDialogStyles.actions}>
                <Button mode="text" tone="neutral" onPress={onCancel} disabled={deleting} testID={`${testIDPrefix}-cancel`}>
                    {settingsTranslator({key: 'settings.mcp.list.cancel'})}
                </Button>
                <Button mode="text" tone="danger" loading={deleting} onPress={onConfirm} testID={`${testIDPrefix}-confirm`}>
                    {settingsTranslator({key: 'settings.mcp.list.menu.delete'})}
                </Button>
            </View>
        </ModalShell>
    );
}

