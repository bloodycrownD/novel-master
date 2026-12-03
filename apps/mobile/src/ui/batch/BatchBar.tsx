/**
 * 批量态头部：关闭、已选数、可选的移动/删除/全选（全部未选时移动与删除置灰），
 * 删除按钮后可接若干文字按钮；栏下可带一行提示小字。
 */
import React from 'react';
import {StyleSheet, View} from 'react-native';
import {Text} from 'react-native-paper';
import {coreT} from '@/i18n/core';
import {useTheme} from '@/ui/theme/ThemeContext';
import {Button} from '@/ui/button/Button';
import {IconButton} from '@/ui/button/IconButton';

export type BatchAction = {label: string; onPress: () => void; tone?: 'primary' | 'danger'; disabled?: boolean};

type Props = {
    selectedCount: number;
    onCancel: () => void;
    /** 不传则不渲染移动按钮；没有选中项时置灰。 */
    onMove?: () => void;
    /** 不传则不渲染全选按钮。 */
    onSelectAll?: () => void;
    allSelected?: boolean;
    /** 不传则不渲染删除按钮；没有选中项时置灰。 */
    onDelete?: () => void;
    /** 栏下一行提示小字，不传不渲染。 */
    hint?: string;
    /** 删除按钮后的文字按钮；没有选中项时置灰。 */
    actions?: ReadonlyArray<BatchAction>;
    testID?: string;
};

export function BatchBar({selectedCount, onCancel, onMove, onSelectAll, allSelected = false, onDelete, hint, actions, testID}: Props) {
    const {tokens} = useTheme();
    const none = selectedCount === 0;

    return (
        <View testID={testID}>
            <View style={[styles.bar, hint ? styles.barWithHint : null, {borderBottomColor: tokens.borderLight}]}>
                <IconButton line="x" onPress={onCancel} accessibilityLabel={coreT({key: 'ui.common.cancel'})} />
                <Text variant="titleMedium" style={[styles.count, {color: tokens.text}]} numberOfLines={1}>
                    {coreT({key: 'ui.common.selected_count', params: {count: String(selectedCount)}})}
                </Text>
                {onMove ? (
                    <IconButton line="folder-move" onPress={onMove} disabled={none} accessibilityLabel={coreT({key: 'ui.common.move'})} testID="batch-move" />
                ) : null}
                {onDelete ? (
                    <IconButton line="trash" tone="danger" onPress={onDelete} disabled={none} accessibilityLabel={coreT({key: 'ui.common.delete'})} />
                ) : null}
                {onSelectAll ? (
                    <IconButton
                        line={allSelected ? 'checklist-blank' : 'checklist'}
                        onPress={onSelectAll}
                        accessibilityLabel={allSelected ? coreT({key: 'ui.common.select_none'}) : coreT({key: 'ui.common.select_all'})}
                        testID="batch-select-all"
                    />
                ) : null}
                {actions?.map(action => (
                    <Button key={action.label} mode="text" compact tone={action.tone ?? 'primary'} onPress={action.onPress} disabled={none || action.disabled} accessibilityLabel={action.label}>
                        {action.label}
                    </Button>
                ))}
            </View>
            {hint ? <Text style={[styles.hint, {color: tokens.textSecondary, borderBottomColor: tokens.borderLight}]}>{hint}</Text> : null}
        </View>
    );
}

const styles = StyleSheet.create({
    bar: {
        flexDirection: 'row',
        alignItems: 'center',
        minHeight: 56,
        paddingHorizontal: 4,
        borderBottomWidth: StyleSheet.hairlineWidth,
    },
    count: {
        flex: 1,
        marginLeft: 12,
    },
    barWithHint: {borderBottomWidth: 0},
    hint: {fontSize: 12, lineHeight: 18, paddingHorizontal: 16, paddingBottom: 8, borderBottomWidth: StyleSheet.hairlineWidth},
});
