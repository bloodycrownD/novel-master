/**
 * 选择行：行上显示当前项名称（未选显示占位），点行弹出单选列表——选项少（≤ 6）、不带说明、
 * 不用搜索的弹居中的选项弹窗，否则弹底部列表（分流规则与两副面孔都在共享的
 * OptionPickerDialog 里，本行只出「行」与开关状态）。选中即生效（草稿写草稿，立即生效
 * 模式乐观更新、失败回滚）。
 * items 请用模块常量或 useMemo 稳住引用：PickerListModal 在 load 引用变化时会重新拉取。
 */
import React, {useState} from 'react';
import {coreT} from '@/lib/infra/i18n/core';
import type {LineIconName} from '@/ui/icons/line-icons';
import {OptionPickerDialog} from '@/ui/dialog/OptionPickerDialog';
import {PreferenceRow, type PreferenceIcon} from './PreferenceRow';
import {usePreferenceCommit} from './usePreferenceCommit';
import type {Preference, PreferenceOption} from '@/lib/logic/preference/preference-value';

export type PreferencePickerItem<T extends string> = PreferenceOption<T> & {help?: string; icon?: LineIconName; tintByName?: string; keywords?: string[]};

type Props<T extends string> = {
    testID: string;
    accessibilityLabel: string;
    title: string;
    help?: string;
    icon?: PreferenceIcon;
    tintByName?: string;
    items: ReadonlyArray<PreferencePickerItem<T>>;
    sheetTitle: string;
    /** 没有值时行上的文字，默认「请选择」。 */
    emptyLabel?: string;
    /** 弹层里没有任何选项时的文案，默认「暂无选项」。 */
    emptyText?: string;
    searchable?: boolean;
    searchPlaceholder?: string;
    preference: Preference<T> | undefined;
    disabled?: boolean;
};

export function PreferencePickerRow<T extends string>({testID, accessibilityLabel, title, help, icon, tintByName, items, sheetTitle, emptyLabel, emptyText, searchable, searchPlaceholder, preference, disabled}: Props<T>) {
    const commit = usePreferenceCommit(preference);
    const value = commit.value;
    const [open, setOpen] = useState(false);

    const selectedLabel = items.find(item => item.value === value)?.label;
    const shownLabel = selectedLabel ?? emptyLabel ?? coreT({key: 'ui.common.select_placeholder'});

    return (
        <>
            <PreferenceRow
                testID={testID}
                accessibilityLabel={accessibilityLabel}
                title={title}
                help={help}
                icon={icon}
                tintByName={tintByName}
                value={shownLabel}
                valueEmpty={selectedLabel === undefined}
                trailingIcon="chevron"
                disabled={disabled || value === undefined}
                onPress={value !== undefined && !disabled ? () => setOpen(true) : undefined}
            />
            <OptionPickerDialog
                visible={open}
                title={sheetTitle}
                testID={testID}
                items={items}
                selected={value}
                // 选中即关弹窗再生效；items 带 tintByName 的展示由行自己消费，弹层用不上。
                onPick={item => {
                    setOpen(false);
                    commit.apply(item.value);
                }}
                onDismiss={() => setOpen(false)}
                emptyText={emptyText ?? coreT({key: 'ui.common.no_options'})}
                searchable={searchable}
                searchPlaceholder={searchPlaceholder}
            />
        </>
    );
}
