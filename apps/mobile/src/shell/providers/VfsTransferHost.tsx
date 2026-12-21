/**
 * 全局导入导出加载条宿主：挂在 App 根（与 ToastHost 平级），跨页面显示进行中的
 * 文件树 / 技能 ZIP 导入导出。任务由核心事件驱动、与发起处解耦，发起处不必等
 * promise；切页面、退出文件浏览器时任务在后台继续，加载条照常显示。
 * 容器 pointerEvents="none" 不挡导航与点击；位置在安全区下方，配色取主题。
 */
import React from 'react';
import {ActivityIndicator, Text, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {useUnistyles} from 'react-native-unistyles';
import {coreT} from '@/lib/utils/i18n/core';
import {useVfsTransferActivity} from '@/lib/hooks/vfs/useVfsTransferActivity';
import {vfsTransferHostStyles as styles} from '@/styles/shell/providers/VfsTransferHost.styles';

export function VfsTransferHost() {
    const {active} = useVfsTransferActivity();
    const {theme} = useUnistyles();
    const insets = useSafeAreaInsets();
    if (active > 0) {
        const label = coreT({key: 'ui.common.processing'});
        return (
            <View pointerEvents="none" accessibilityLabel={label} testID="vfs-transfer-global-bar" style={[styles.host, {top: insets.top}]}>
                <View style={styles.bar}>
                    <ActivityIndicator size="small" color={theme.primary} />
                    <Text style={styles.label} maxFontSizeMultiplier={1.3}>
                        {label}
                    </Text>
                </View>
            </View>
        );
    }
    return null;
}
