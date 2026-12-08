/**
 * Blocks navigation when the editor has unsaved changes.
 */
import {useCallback, useEffect, useRef} from 'react';
import {useNavigation} from '@react-navigation/native';
import {coreT} from '@/lib/infra/i18n/core';
import {AppConfirm} from '@/lib/app-confirm';

/** Confirm before leaving a screen with dirty editor state. */
export function useUnsavedGuard(isDirty: boolean, message = coreT({key: "ui.common.unsaved_confirm_msg"})): {allowLeaveWithoutPrompt: () => void} {
    const navigation = useNavigation();
    const allowLeaveRef = useRef(false);

    useEffect(() => {
        const unsubscribe = navigation.addListener('beforeRemove', event => {
            if (allowLeaveRef.current) {
                allowLeaveRef.current = false;
                return;
            }
            if (!isDirty) {
                return;
            }
            event.preventDefault();
            // 「离开前确认」要 await 用户的选择：选「离开」才续派发原导航动作。
            void AppConfirm.confirm({title: coreT({key: "ui.common.unsaved_title"}), message, cancel: {label: coreT({key: "ui.common.stay"})}, confirm: {label: coreT({key: "ui.common.leave"}), danger: true}}).then(picked => {
                if (picked === 'confirm') {
                    navigation.dispatch(event.data.action);
                }
            });
        });
        return unsubscribe;
    }, [navigation, isDirty, message]);

    const allowLeaveWithoutPrompt = useCallback(() => {
        allowLeaveRef.current = true;
    }, []);

    return {allowLeaveWithoutPrompt};
}
