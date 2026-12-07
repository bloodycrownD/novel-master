/**
 * 模板同步工具栏按钮（纯组件）：pull / push 共用，图标与朗读文案由调用点给
 * （确认弹窗与动作归控制器 hook useVfsFileManager），这里只收 busy 与 onPress。
 * ActivityIndicator 的 color 是 props（非样式），经 useUnistyles 取主题值。
 */
import React from 'react';
import {ActivityIndicator, Pressable} from 'react-native';
import {useUnistyles} from 'react-native-unistyles';
import {templateSyncButtonStyles as styles} from '@/styles/ui/vfs-file-manager/TemplateSyncButton.styles';

type Props = {
    /** 按钮图标（SyncPullIcon / SyncPushIcon）。 */
    icon: React.ReactNode;
    /** 无障碍朗读标签（ui.vfs.sync_menu_title / ui.vfs.push_project_title）。 */
    label: string;
    /** 同步进行中：转圈并禁点。 */
    busy: boolean;
    /** 确认与执行（含确认弹窗 / toast / core 调用）由 hook 提供。 */
    onPress: () => void;
};

export function TemplateSyncButton({icon, label, busy, onPress}: Props) {
    const {theme} = useUnistyles();
    return (
        <Pressable accessibilityLabel={label} style={styles.iconBtn} disabled={busy} onPress={onPress}>
            {busy ? <ActivityIndicator size="small" color={theme.primary} /> : icon}
        </Pressable>
    );
}
