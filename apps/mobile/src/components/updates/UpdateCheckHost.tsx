/**
 * 自动更新检查宿主（cr-fix-spec oq12/update-check-split）：
 * 挂在 App 根（ToastHost 内、NavigationContainer 之外），
 * 负责注入 toast / 版本详情确认弹窗并渲染首屏结果弹窗。
 */
import React, {useCallback} from 'react';
import {Linking} from 'react-native';
import {useToast} from '@/ui/toast/toast-context';
import {useAutoUpdateCheck} from '@/lib/hooks/updates/useAutoUpdateCheck';
import {ToastMessage} from '@/lib/errors/toast-message';
import {coreT} from '@/lib/utils/i18n/core';
import {AppConfirm} from '@/lib/app-confirm';
import type {UpdateCheckData} from '@novel-master/core/common';
import {UpdateCheckResultModal} from './UpdateCheckResultModal';

export function UpdateCheckHost() {
    const {showToast} = useToast();

    const showUpdateDetail = useCallback(
        (data: UpdateCheckData, onLater: () => void) => {
            const openSuffix = coreT({key: "ui.update.open_releases_suffix"});
            const message = `v${data.remoteVersion}\n\n${data.releaseNotesExcerpt ? `${data.releaseNotesExcerpt}\n\n` : ''}${openSuffix}`;
            void AppConfirm.confirm({title: coreT({key: "ui.update.available_title"}), message, cancel: {label: coreT({key: "ui.common.cancel"})}, middle: {label: coreT({key: "ui.update.later"})}, confirm: {label: coreT({key: "ui.update.go_download"})}}).then(picked => {
                if (picked === 'middle') {
                    onLater();
                    return;
                }
                if (picked === 'confirm') {
                    // 对齐 AboutScreen openLink：外跳失败（无浏览器可处理等）toast 而非裸 rejection。
                    void Linking.openURL(data.releaseUrl).catch(err => showToast(ToastMessage.toast(coreT({key: "ui.common.open_link_failed"}), err), {kind: 'error'}));
                }
            });
        },
        [showToast],
    );

    const {resultModal, closeResultModal, snoozeToday} = useAutoUpdateCheck({
        showToast,
        showUpdateDetail,
    });

    return <UpdateCheckResultModal visible={resultModal != null} kind={resultModal ?? 'up-to-date'} onClose={closeResultModal} onSnoozeToday={snoozeToday} />;
}
