/**
 * 统一选项选择弹窗（PreferencePickerRow 与新建技能弹窗共用）：从若干选项里挑一个。
 * 选项少（≤ 6、不带说明、不用搜索）弹居中的选项弹窗（ChoiceDialog，每项带图标、当前项打勾）；
 * 否则弹底部列表（PickerListModal：每项带图标/说明，当前项「当前」徽标，可选搜索）。
 * 分流规则与两副面孔只在这里定义一份。选中回调不自动关弹窗——关弹窗由调用方在
 * onPick / onDismiss 里做（ChoiceDialog 分支会先走 onDismiss 再 onPick）。
 * items 请用模块常量或 useMemo 稳住引用：PickerListModal 在 load 引用变化时会重新拉取。
 */
import React, {useCallback} from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {Result} from '@novel-master/core/errors';
import {Badge} from '@/ui/badge/Badge';
import {coreT} from '@/i18n/core';
import {IconTile} from '@/ui/icon-tile/IconTile';
import type {LineIconName} from '@/ui/icons/line-icons';
import {useTheme} from '@/ui/theme/ThemeContext';
import {ChoiceDialog} from './ChoiceDialog';
import {PickerListModal} from './PickerListModal';

export type OptionPickerItem<T extends string> = {value: T; label: string; icon?: LineIconName; help?: string; keywords?: string[]};

/** 选项不超过这个数、且不带说明文字时用居中选项弹窗，超过（或要搜索）仍用底部列表。 */
const CHOICE_MAX_ITEMS = 6;
/** 选择器圆角：主题里没有对应档位，圆角 token 待补。 */
const SHEET_TOP_RADIUS = 24;

type Props<T extends string> = {
    visible: boolean;
    title: string;
    /** 弹窗与各选项的 testID 前缀：`${testID}-options` / `${testID}-option-${value}`。 */
    testID: string;
    items: ReadonlyArray<OptionPickerItem<T>>;
    /** 当前选中项：居中弹窗打勾、底部列表「当前」徽标。 */
    selected?: T;
    /** 选中某项（不自动关弹窗，关弹窗由调用方做）。 */
    onPick: (item: OptionPickerItem<T>) => void;
    /** 点遮罩 / 返回键的落点（通常与关闭同源）。 */
    onDismiss: () => void;
    /** 底部列表没有任何选项时的文案，默认「暂无选项」。 */
    emptyText?: string;
    /** 底部列表顶部搜索框（按 label 与 keywords 过滤）。 */
    searchable?: boolean;
    searchPlaceholder?: string;
};

export function OptionPickerDialog<T extends string>({visible, title, testID, items, selected, onPick, onDismiss, emptyText, searchable, searchPlaceholder}: Props<T>) {
    const {tokens} = useTheme();
    // 复制成可变数组：PickerListLoadResult.rows 的类型是 T[]；items 稳定则本函数稳定。
    const load = useCallback(async () => Result.ok({rows: [...items]}), [items]);
    const renderItem = useCallback(
        (item: OptionPickerItem<T>, isSelected: boolean) => (
            <>
                {item.icon != null ? <IconTile bare line={item.icon} /> : null}
                <View style={styles.itemMain}>
                    <Text numberOfLines={1} style={[styles.itemTitle, {color: isSelected ? tokens.primary : tokens.text}]}>
                        {item.label}
                    </Text>
                    {item.help != null ? (
                        <Text numberOfLines={2} style={[styles.itemHelp, {color: tokens.textTertiary}]}>
                            {item.help}
                        </Text>
                    ) : null}
                </View>
                {isSelected ? (
                    <Badge tone="primary" variant="soft">
                        {coreT({key: 'ui.common.current'})}
                    </Badge>
                ) : null}
            </>
        ),
        [tokens],
    );

    // 选项少且不带说明、不用搜索的，弹居中的选项弹窗（ChoiceDialog，当前项打勾）；
    // 选项多、带说明或要搜索的才弹整张底部列表。
    const asChoice = !searchable && items.length > 0 && items.length <= CHOICE_MAX_ITEMS && items.every(item => item.help == null);
    if (asChoice) {
        return (
            <ChoiceDialog
                visible={visible}
                title={title}
                testID={`${testID}-options`}
                onDismiss={onDismiss}
                items={items.map(item => ({label: item.label, line: item.icon, testID: `${testID}-option-${item.value}`, selected: item.value === selected, onPress: () => onPick(item)}))}
            />
        );
    }
    return (
        <PickerListModal
            visible={visible}
            title={title}
            load={load}
            keyExtractor={item => item.value}
            isSelected={item => item.value === selected}
            getRowProps={item => ({accessibilityLabel: item.label, testID: `${testID}-option-${item.value}`})}
            renderRow={renderItem}
            onPick={onPick}
            emptyText={emptyText ?? coreT({key: 'ui.common.no_options'})}
            onClose={onDismiss}
            searchable={searchable}
            searchPlaceholder={searchPlaceholder}
            filterRow={(item, q) => item.label.toLowerCase().includes(q) || (item.keywords ?? []).some(k => k.toLowerCase().includes(q))}
            showCancel={false}
            sheetStyle={styles.sheet}
        />
    );
}

const styles = StyleSheet.create({
    sheet: {borderTopLeftRadius: SHEET_TOP_RADIUS, borderTopRightRadius: SHEET_TOP_RADIUS, maxHeight: '75%'},
    itemMain: {flex: 1},
    itemTitle: {fontSize: 15},
    itemHelp: {fontSize: 12},
});
