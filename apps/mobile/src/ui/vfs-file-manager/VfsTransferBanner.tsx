/**
 * 「正在导入… / 正在导出…」横幅（纯组件）：进行中的传输任务由控制器 hook 给，
 * 只收 task 一个 prop。列表上方常驻一条，不挡导航与滚动（进行中允许返回上级、
 * 切标签，任务继续）。
 */
import React from 'react';
import {ActivityIndicator, StyleSheet, Text, View} from 'react-native';
import {coreT} from '@/i18n/core';
import {useTheme} from '@/ui/theme/ThemeContext';
import {type VfsTransferTask} from '@/lib/vfs-file-manager/types';

export function VfsTransferBanner({task}: {task: VfsTransferTask}) {
    const {tokens} = useTheme();
    const label = task.kind === 'import' ? coreT({key: "ui.vfs.transfer_importing"}) : coreT({key: "ui.vfs.transfer_exporting"});
    return (
        <View style={[styles.banner, {backgroundColor: tokens.surfaceElevated}]} accessibilityLabel={label} testID="vfs-transfer-banner">
            <ActivityIndicator size="small" color={tokens.primary} />
            <Text style={[styles.label, {color: tokens.primary}]} maxFontSizeMultiplier={1.3}>
                {label}
            </Text>
        </View>
    );
}

const styles = StyleSheet.create({
    banner: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        marginHorizontal: 16,
        marginTop: 8,
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderRadius: 10,
    },
    label: {fontSize: 13},
});
