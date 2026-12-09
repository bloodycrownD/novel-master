/**
 * 自动更新检查结果首屏弹窗（已最新 / 检查失败）。
 *
 * 使用 react-native 原生 Modal，而非 AppModal：本组件由 App 根的
 * UpdateCheckHost 在 NavigationContainer 之外渲染，AppModal 依赖 useIsFocused() 会触发
 * "Couldn't find a navigation object" 崩溃。应用级首屏弹窗无需 focus gate。
 */
import React from 'react';
import {Modal, Pressable, Text, View} from 'react-native';
import {updateCheckResultModalStyles} from '@/styles/components/updates/update-check-result-modal.styles';
import {Button} from '@/ui/button/Button';
import {coreT} from '@/lib/utils/i18n/core';
import type {UpdateCheckResultKind} from '@/lib/service/service-set.port';

type Props = {
    visible: boolean;
    kind: UpdateCheckResultKind;
    onClose: () => void;
    onSnoozeToday: () => void | Promise<void>;
};

export function UpdateCheckResultModal({visible, kind, onClose, onSnoozeToday}: Props) {
    return (
        <Modal visible={visible} animationType="fade" transparent onRequestClose={onClose}>
            <Pressable style={updateCheckResultModalStyles.backdrop} onPress={onClose}>
                <Pressable style={updateCheckResultModalStyles.panel} onPress={e => e.stopPropagation()}>
                    <Text style={updateCheckResultModalStyles.title}>{coreT({key: 'ui.update.check_title'})}</Text>
                    <Text style={updateCheckResultModalStyles.message}>{kind === 'up-to-date' ? coreT({key: 'ui.update.up_to_date'}) : coreT({key: 'ui.update.check_failed'})}</Text>
                    <View style={updateCheckResultModalStyles.actions}>
                        <Button testID="update-check-result-close" mode="text" tone="neutral" onPress={onClose}>{coreT({key: 'ui.common.close'})}</Button>
                        <Button testID="update-check-result-snooze" mode="text" tone="primary" onPress={() => { void Promise.resolve(onSnoozeToday()); }}>{coreT({key: 'ui.update.remind_off_today'})}</Button>
                    </View>
                </Pressable>
            </Pressable>
        </Modal>
    );
}
