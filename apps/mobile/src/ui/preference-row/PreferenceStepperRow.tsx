/**
 * 步进器行：右侧 − 数字 +，行本体不可点。
 * 草稿模式长按连发、每步回调；立即生效模式关掉连发，每点一次落盘一次，
 * 连点由 usePreferenceCommit 排队（最后一次为准，不会跳值）。
 * 例：温度 0–2 步 0.1 一位小数；最大输出 1024–65536 步 1024。value 未就绪时整行禁用、不出步进器。
 */
import React from 'react';
import {Stepper} from '@/ui/stepper/Stepper';
import {PreferenceRow, type PreferenceIcon} from './PreferenceRow';
import {usePreferenceCommit} from './usePreferenceCommit';
import type {Preference} from '@/lib/logic/preference/preference-value';

type Props = {
    testID: string;
    accessibilityLabel: string;
    title: string;
    help?: string;
    icon?: PreferenceIcon;
    tintByName?: string;
    preference: Preference<number> | undefined;
    min: number;
    max: number;
    step?: number;
    decimals?: number;
    unit?: string;
    disabled?: boolean;
};

export function PreferenceStepperRow({testID, accessibilityLabel, title, help, icon, tintByName, preference, min, max, step, decimals, unit, disabled}: Props) {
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
                    <Stepper
                        value={value}
                        onChange={commit.apply}
                        min={min}
                        max={max}
                        step={step}
                        decimals={decimals}
                        unit={unit}
                        repeat={preference?.mode === 'draft'}
                        disabled={disabled}
                        testID={`${testID}-stepper`}
                        accessibilityLabel={accessibilityLabel}
                    />
                )
            }
        />
    );
}
