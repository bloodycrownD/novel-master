/**
 * 网站站点删除确认弹窗（列表多选删除与详情页顶栏删除共用）：正文列出待删站点，
 * 确认后模板配置、API Key 与 OAuth 授权一并清除，不可撤销。
 */
import React from 'react';
import {Text, View} from 'react-native';
import {Button} from '@/ui/button/Button';
import {ModalShell} from '@/ui/dialog/ModalShell';
import {websiteDeleteConfirmDialogStyles} from '@/styles/components/website/website-delete-confirm-dialog.styles';
import {settingsTranslator} from '@/lib/utils/i18n/settings';

interface Props {
    /** 待删除的站点（空数组 = 收起）。 */
    readonly items: ReadonlyArray<{readonly id: string; readonly name: string}>;
    /** 删除写库进行中。 */
    readonly deleting: boolean;
    readonly onCancel: () => void;
    readonly onConfirm: () => void;
    readonly testIDPrefix: string;
}

export function WebsiteDeleteConfirmDialog({items, deleting, onCancel, onConfirm, testIDPrefix}: Props) {
    return (
        <ModalShell visible={items.length > 0} onClose={onCancel} variant="center" animationType="fade" panelStyle={websiteDeleteConfirmDialogStyles.panel}>
            <Text style={websiteDeleteConfirmDialogStyles.title}>{settingsTranslator({key: 'settings.website.detail.delete_title'})}</Text>
            {items.map(item => (
                <Text key={item.id} style={websiteDeleteConfirmDialogStyles.body}>
                    {settingsTranslator({key: 'settings.website.detail.delete_notice.mobile', params: {name: item.name}})}
                </Text>
            ))}
            <View style={websiteDeleteConfirmDialogStyles.actions}>
                <Button mode="text" tone="neutral" onPress={onCancel} disabled={deleting} testID={`${testIDPrefix}-cancel`}>
                    {settingsTranslator({key: 'settings.website.list.cancel.mobile'})}
                </Button>
                <Button mode="text" tone="danger" loading={deleting} onPress={onConfirm} testID={`${testIDPrefix}-confirm`}>
                    {settingsTranslator({key: 'settings.website.list.menu.delete'})}
                </Button>
            </View>
        </ModalShell>
    );
}
