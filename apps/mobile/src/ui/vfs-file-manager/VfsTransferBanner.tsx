/**
 * 「正在导入… / 正在导出…」横幅（纯组件）：进行中的传输任务由控制器 hook 给，
 * 只收 task 一个 prop。列表上方常驻一条，不挡导航与滚动（进行中允许返回上级、
 * 切标签，任务继续）。ActivityIndicator 的 color 是 props（非样式），经 useUnistyles 取主题值。
 */
import React from 'react';
import {ActivityIndicator, Text, View} from 'react-native';
import {useUnistyles} from 'react-native-unistyles';
import {coreT} from '@/lib/utils/i18n/core';
import {vfsTransferBannerStyles as styles} from '@/styles/ui/vfs-file-manager/VfsTransferBanner.styles';
import {type VfsTransferTask} from '@/lib/model/vfs/vfs-file-manager';

export function VfsTransferBanner({task}: {task: VfsTransferTask}) {
    const {theme} = useUnistyles();
    const label = task.kind === 'import' ? coreT({key: "ui.vfs.transfer_importing"}) : coreT({key: "ui.vfs.transfer_exporting"});
    return (
        <View style={styles.banner} accessibilityLabel={label} testID="vfs-transfer-banner">
            <ActivityIndicator size="small" color={theme.primary} />
            <Text style={styles.label} maxFontSizeMultiplier={1.3}>
                {label}
            </Text>
        </View>
    );
}
