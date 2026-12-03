/**
 * 危险行：标题与图标块染 danger。传 confirm 时点行先弹确认框，确认后才执行 onPress。
 */
import React, {useState} from 'react';
import {ConfirmDialog} from '@/ui/dialog/ConfirmDialog';
import {PreferenceRow, type PreferenceIcon} from './PreferenceRow';

type Props = {
    testID: string;
    accessibilityLabel: string;
    icon: PreferenceIcon;
    title: string;
    /** 右侧值文字，如取消行带上的在途任务名。 */
    value?: string;
    onPress: () => void;
    confirm?: {title?: string; message?: string};
    disabled?: boolean;
};

export function PreferenceDangerRow({testID, accessibilityLabel, icon, title, value, onPress, confirm, disabled}: Props) {
    const [open, setOpen] = useState(false);

    return (
        <>
            <PreferenceRow testID={testID} accessibilityLabel={accessibilityLabel} icon={icon} title={title} value={value} danger disabled={disabled} onPress={confirm ? () => setOpen(true) : onPress} />
            {confirm ? <ConfirmDialog visible={open} danger title={confirm.title ?? title} message={confirm.message} onConfirm={() => { setOpen(false); onPress(); }} onCancel={() => setOpen(false)} testID={`${testID}-confirm`} /> : null}
        </>
    );
}
