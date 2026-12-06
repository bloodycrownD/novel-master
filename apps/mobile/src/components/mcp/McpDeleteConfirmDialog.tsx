/**
 * MCP 服务器删除确认弹窗（列表多选删除与详情页顶栏删除共用）：正文列出待删的服务器 ID，
 * 确认后配置与 SKSP 密钥（bearer / headers / oauth）一并清除，不可撤销。
 */
import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {Button} from '@/ui/button/Button';
import {ModalShell} from '@/ui/dialog/ModalShell';
import {useTheme} from '@/ui/theme/ThemeContext';
import {settingsTranslator} from '@/i18n/settings';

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
    const {tokens} = useTheme();
    return (
        <ModalShell visible={ids.length > 0} onClose={onCancel} variant="center" animationType="fade" panelStyle={styles.panel}>
            <Text style={[styles.title, {color: tokens.text}]}>{settingsTranslator({key: 'settings.mcp.delete_title'})}</Text>
            {ids.map(id => (
                <Text key={id} style={[styles.body, {color: tokens.textSecondary}]}>
                    {settingsTranslator({key: 'settings.mcp.delete_notice', params: {id}})}
                </Text>
            ))}
            <View style={styles.actions}>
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

const styles = StyleSheet.create({
    panel: {
        borderRadius: 16,
        width: '100%',
        paddingHorizontal: 20,
        paddingTop: 20,
        paddingBottom: 8,
    },
    title: {fontSize: 17, fontWeight: '600', marginBottom: 14},
    body: {fontSize: 14, lineHeight: 21, marginBottom: 8},
    actions: {flexDirection: 'row', justifyContent: 'flex-end', gap: 4},
});
