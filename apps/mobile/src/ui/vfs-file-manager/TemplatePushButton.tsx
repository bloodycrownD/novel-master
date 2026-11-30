/**
 * 「推送到项目工作区」工具栏按钮（纯组件）：回推动作与确认弹窗归控制器 hook
 * （useVfsFileManager → VfsRepository.pushSessionTemplate），这里只收 busy 与
 * onPress。与 TemplatePullButton 完全镜像。
 */
import React from 'react';
import {ActivityIndicator, Pressable, StyleSheet, Text} from 'react-native';
import type {StyleProp, ViewStyle} from 'react-native';
import {SyncPushIcon} from '@/components/icons/TabIcons';
import {useTheme} from '@/theme/ThemeProvider';
import {coreT} from '@/i18n/core';

type Props = {
    /** 推送进行中：转圈并禁点。 */
    busy: boolean;
    /** 确认与执行（含 Alert / toast / core 调用）由 hook 提供。 */
    onPress: () => void;
    /** Inline toolbar: smaller padding, no border box. */
    compact?: boolean;
    /** Icon-only toolbar button (replaces text label). */
    iconOnly?: boolean;
};

export function TemplatePushButton({busy, onPress, compact = false, iconOnly = false}: Props) {
    const {tokens} = useTheme();

    // 图标态走方形图标钮，紧凑态小钮，普通态带边框标准钮
    let triggerStyle: StyleProp<ViewStyle>;
    if (iconOnly) {
        triggerStyle = styles.iconBtn;
    } else if (compact) {
        triggerStyle = styles.btnCompact;
    } else {
        triggerStyle = [styles.btn, {borderColor: tokens.border}];
    }

    // 推送中转圈；图标态只出图标；文本态按 compact 切字号
    let bodyNode: React.ReactNode;
    if (busy) {
        bodyNode = <ActivityIndicator size="small" color={tokens.primary} />;
    } else if (iconOnly) {
        bodyNode = <SyncPushIcon color={tokens.primary} />;
    } else {
        bodyNode = (
            <Text style={compact ? [styles.labelCompact, {color: tokens.primary}] : [styles.label, {color: tokens.primary}]}>
                {coreT({key: "ui.vfs.push_project_title"})}
            </Text>
        );
    }

    return (
        <Pressable
            accessibilityLabel={coreT({key: "ui.vfs.push_project_title"})}
            style={triggerStyle}
            disabled={busy}
            onPress={onPress}
        >
            {bodyNode}
        </Pressable>
    );
}

const styles = StyleSheet.create({
    btn: {
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderWidth: StyleSheet.hairlineWidth,
        borderRadius: 8,
        minWidth: 96,
        alignItems: 'center',
    },
    btnCompact: {
        paddingHorizontal: 6,
        paddingVertical: 8,
        alignItems: 'center',
    },
    iconBtn: {
        width: 40,
        height: 40,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 10,
    },
    label: {fontWeight: '600'},
    labelCompact: {fontWeight: '600', fontSize: 13},
});
