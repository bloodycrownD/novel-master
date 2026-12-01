/**
 * 批量态头部：关闭、已选数、可选的全选/全不选、可选的删除。
 */
import React from 'react';
import {StyleSheet, View} from 'react-native';
import {Text} from 'react-native-paper';
import {coreT} from '@/i18n/core';
import {useTheme} from '@/ui/theme/ThemeContext';
import {IconButton} from '@/ui/button/IconButton';

type Props = {
    selectedCount: number;
    onCancel: () => void;
    /** 不传则不渲染全选按钮。 */
    onSelectAll?: () => void;
    allSelected?: boolean;
    /** 不传则不渲染删除按钮；没有选中项时置灰。 */
    onDelete?: () => void;
    testID?: string;
};

export function BatchBar({selectedCount, onCancel, onSelectAll, allSelected = false, onDelete, testID}: Props) {
    const {tokens} = useTheme();

    return (
        <View style={[styles.bar, {borderBottomColor: tokens.borderLight}]} testID={testID}>
            <IconButton icon="close" onPress={onCancel} accessibilityLabel={coreT({key: 'ui.common.cancel'})} />
            <Text variant="titleMedium" style={[styles.count, {color: tokens.text}]} numberOfLines={1}>
                {coreT({key: 'ui.common.selected_count', params: {count: String(selectedCount)}})}
            </Text>
            {onSelectAll ? (
                <IconButton
                    icon={allSelected ? 'select-remove' : 'select-all'}
                    onPress={onSelectAll}
                    accessibilityLabel={allSelected ? coreT({key: 'ui.common.select_none'}) : coreT({key: 'ui.common.select_all'})}
                    testID="batch-select-all"
                />
            ) : null}
            {onDelete ? (
                <IconButton icon="delete-outline" tone="danger" onPress={onDelete} disabled={selectedCount === 0} accessibilityLabel={coreT({key: 'ui.common.delete'})} />
            ) : null}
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
});
