/**
 * 选择行：行上显示当前项名称（未选显示占位），点行弹出底部单选列表（复用 PickerListModal）。
 * 选中即生效（草稿写草稿，立即生效模式乐观更新、失败回滚）。可选搜索（按 label 与 keywords 过滤）。
 * items 请用模块常量或 useMemo 稳住引用：PickerListModal 在 load 引用变化时会重新拉取。
 */
import React, {useCallback, useState} from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {Badge} from '@/ui/badge/Badge';
import {coreT} from '@/i18n/core';
import {IconTile} from '@/ui/icon-tile/IconTile';
import type {LineIconName} from '@/ui/icons/line-icons';
import {Result} from '@novel-master/core/errors';
import {PickerListModal} from '@/ui/dialog/PickerListModal';
import {useTheme} from '@/ui/theme/ThemeContext';
import {PreferenceRow, type PreferenceIcon} from './PreferenceRow';
import {usePreferenceCommit} from './usePreferenceCommit';
import type {Preference, PreferenceOption} from './preference-value';

export type PreferencePickerItem<T extends string> = PreferenceOption<T> & {help?: string; icon?: LineIconName; tintByName?: string; keywords?: string[]};

/** 选择器圆角：主题里没有对应档位，圆角 token 待补。 */
const SHEET_TOP_RADIUS = 24;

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
    const {tokens} = useTheme();
    const commit = usePreferenceCommit(preference);
    const value = commit.value;
    const [open, setOpen] = useState(false);

    const selectedLabel = items.find(item => item.value === value)?.label;
    const shownLabel = selectedLabel ?? emptyLabel ?? coreT({key: 'ui.common.select_placeholder'});

    // 复制成可变数组：PickerListLoadResult.rows 的类型是 T[]；items 稳定则本函数稳定。
    const load = useCallback(async () => Result.ok({rows: [...items]}), [items]);

    const renderItem = useCallback(
        (item: PreferencePickerItem<T>, selected: boolean) => (
            <>
                {item.icon != null ? <IconTile bare line={item.icon} /> : null}
                <View style={styles.itemMain}>
                    <Text numberOfLines={1} style={[styles.itemTitle, {color: selected ? tokens.primary : tokens.text}]}>
                        {item.label}
                    </Text>
                    {item.help != null ? (
                        <Text numberOfLines={2} style={[styles.itemHelp, {color: tokens.textTertiary}]}>
                            {item.help}
                        </Text>
                    ) : null}
                </View>
                {selected ? (
                    <Badge tone="primary" variant="soft">
                        {coreT({key: 'ui.common.current'})}
                    </Badge>
                ) : null}
            </>
        ),
        [tokens],
    );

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
            <PickerListModal
                visible={open}
                title={sheetTitle}
                load={load}
                keyExtractor={item => item.value}
                isSelected={item => item.value === value}
                getRowProps={item => ({accessibilityLabel: item.label, testID: `${testID}-option-${item.value}`})}
                renderRow={renderItem}
                onPick={item => {
                    setOpen(false);
                    commit.apply(item.value);
                }}
                emptyText={emptyText ?? coreT({key: 'ui.common.no_options'})}
                onClose={() => setOpen(false)}
                searchable={searchable}
                searchPlaceholder={searchPlaceholder}
                filterRow={(item, q) => item.label.toLowerCase().includes(q) || (item.keywords ?? []).some(k => k.toLowerCase().includes(q))}
                showCancel={false}
                sheetStyle={styles.sheet}
            />
        </>
    );
}

const styles = StyleSheet.create({
    sheet: {borderTopLeftRadius: SHEET_TOP_RADIUS, borderTopRightRadius: SHEET_TOP_RADIUS, maxHeight: '75%'},
    itemMain: {flex: 1},
    itemTitle: {fontSize: 15},
    itemHelp: {fontSize: 12},
});
