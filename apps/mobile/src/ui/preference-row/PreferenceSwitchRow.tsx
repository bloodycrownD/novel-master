/**
 * 开关行：点行或拨开关都立即切换。草稿模式直接写页面草稿；立即生效模式乐观更新，
 * 写入失败由 usePreferenceCommit 回滚并提示。value 未就绪（undefined）时整行禁用、不出开关。
 */
import React from 'react';
import {PreferenceRow, type PreferenceIcon} from './PreferenceRow';
import {PreferenceSwitch} from './PreferenceSwitch';
import {usePreferenceCommit} from './usePreferenceCommit';
import type {Preference} from '@/lib/logic/preference/preference-value';

type Props = {
    testID: string;
    accessibilityLabel: string;
    title: string;
    help?: string;
    icon?: PreferenceIcon;
    tintByName?: string;
    preference: Preference<boolean> | undefined;
    disabled?: boolean;
};

export function PreferenceSwitchRow({testID, accessibilityLabel, title, help, icon, tintByName, preference, disabled}: Props) {
    const commit = usePreferenceCommit(preference);
    const value = commit.value;

    if (value === undefined) {
        return <PreferenceRow testID={testID} accessibilityLabel={accessibilityLabel} title={title} help={help} icon={icon} tintByName={tintByName} disabled />;
    }

    return (
        <PreferenceRow
            testID={testID}
            accessibilityLabel={accessibilityLabel}
            title={title}
            help={help}
            icon={icon}
            tintByName={tintByName}
            disabled={disabled}
            onPress={() => commit.apply(!value)}
            control={<PreferenceSwitch value={value} onChange={next => commit.apply(next)} disabled={disabled} accessibilityLabel={accessibilityLabel} testID={`${testID}-switch`} />}
        />
    );
}
