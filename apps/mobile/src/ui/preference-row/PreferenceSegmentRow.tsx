/**
 * 分段行：右侧内联的分段开关，点任一项即生效（草稿写草稿，立即生效模式乐观更新）。
 * 行本体不可点。适合 2–4 个互斥选项，超过 4 项改用 PreferencePickerRow。
 * value 未就绪时整行禁用、不出分段。
 */
import React from 'react';
import {Tabs} from '@/ui/tabs/Tabs';
import {PreferenceRow, type PreferenceIcon} from './PreferenceRow';
import {usePreferenceCommit} from './usePreferenceCommit';
import type {Preference, PreferenceOption} from '@/lib/logic/preference/preference-value';

type Props<T extends string> = {
    testID: string;
    accessibilityLabel: string;
    title: string;
    help?: string;
    icon?: PreferenceIcon;
    tintByName?: string;
    options: ReadonlyArray<PreferenceOption<T>>;
    preference: Preference<T> | undefined;
    disabled?: boolean;
};

export function PreferenceSegmentRow<T extends string>({testID, accessibilityLabel, title, help, icon, tintByName, options, preference, disabled}: Props<T>) {
    const commit = usePreferenceCommit(preference);
    const value = commit.value;

    return (
        <PreferenceRow
            testID={testID}
            accessibilityLabel={accessibilityLabel}
            title={title}
            help={help}
            icon={icon}
            tintByName={tintByName}
            disabled={disabled || value === undefined}
            control={
                value === undefined ? undefined : (
                    <Tabs options={options} value={value} onChange={commit.apply} testIDPrefix={`${testID}-segment`} disabled={disabled} compact />
                )
            }
        />
    );
}
