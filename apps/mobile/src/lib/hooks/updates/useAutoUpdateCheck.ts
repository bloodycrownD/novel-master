/**
 * Background update check: 2s after runtime ready, first-screen result modal.
 * 薄 hook（cr-fix-spec oq12/update-check-split）：只做状态绑定与调度，
 * 检查/snooze/持久化决策在 lib/service/updates，
 * modal 渲染在 components/update/UpdateCheckHost。
 */

import {useCallback, useEffect, useRef, useState} from 'react';
import {useNovelMaster} from '@/components/app/novel-master-context';
import {coreT} from '@/lib/utils/i18n/core';
import {ToastMessage} from '@/lib/errors/toast-message';
import {Container} from '@/lib/container';
import type {UpdateCheckResultKind, UpdateCheckSideEffects} from '@/lib/service/updates';

const AUTO_CHECK_DELAY_MS = 2000;

type AutoUpdateCheckUi = Pick<UpdateCheckSideEffects, 'showToast' | 'showUpdateDetail'>;

type AutoUpdateCheckController = {
    resultModal: UpdateCheckResultKind | null;
    closeResultModal: () => void;
    snoozeToday: () => Promise<void>;
};

export function useAutoUpdateCheck(ui: AutoUpdateCheckUi): AutoUpdateCheckController {
    const {status} = useNovelMaster();
    const [resultModal, setResultModal] = useState<UpdateCheckResultKind | null>(null);
    const ranRef = useRef(false);
    // ui 由 Host 每次渲染重建，走 ref 取最新值，避免它进了 effect deps 后
    // 在 2s 定时窗口内因引用变化被 cleanup 掉定时器。
    const uiRef = useRef(ui);
    uiRef.current = ui;

    const closeResultModal = useCallback(() => {
        setResultModal(null);
    }, []);

    const snoozeToday = useCallback(async () => {
        // 写入失败不关弹窗，toast 提示后用户可重试。
        try {
            const snoozed = await Container.get('updates').snoozeToday();
            if (!snoozed.ok) {
                uiRef.current.showToast(ToastMessage.toast(coreT({key: "ui.common.set_failed"}), snoozed.error), {kind: 'error'});
                return;
            }
            setResultModal(null);
        } catch (cause) {
            uiRef.current.showToast(ToastMessage.toast(coreT({key: "ui.common.set_failed"}), cause), {kind: 'error'});
        }
    }, []);

    useEffect(() => {
        if (status !== 'ready' || ranRef.current) return;
        ranRef.current = true;

        const timer = setTimeout(() => {
            void Container.get('updates').run({
                ...uiRef.current,
                showResultModal: setResultModal,
            });
        }, AUTO_CHECK_DELAY_MS);

        return () => clearTimeout(timer);
    }, [status]);

    return {resultModal, closeResultModal, snoozeToday};
}
