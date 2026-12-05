/**
 * 批量头部组合件（三处列表共用）：多选态 = ✕ 退出 + 已选数 + 全选开关，整段替换
 * 宿主的标题槽与右上角按钮；普通态 = children（右上角常驻按钮组，收口后只剩新建一颗）。
 * 全选开关与被删掉的「多选入口」同一个位置：没全选时按下全选，已全选时按下取消全选。
 */
import React, {type ReactNode} from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {coreT} from '@/i18n/core';
import {IconButton} from '@/ui/button/IconButton';
import {useTheme} from '@/ui/theme/ThemeContext';

export type BatchHeaderProps = {
    batching: boolean;
    selectedCount: number;
    allSelected: boolean;
    onExit: () => void;
    onSelectAll: () => void;
    exitTestID?: string;
    countTestID?: string;
    selectAllTestID?: string;
    /** 普通态右上角的常驻按钮组（新建）；批量态整段不渲染。 */
    children?: ReactNode;
};

export function BatchHeader({batching, selectedCount, allSelected, onExit, onSelectAll, exitTestID = 'batch-exit', countTestID, selectAllTestID = 'batch-select-all', children}: BatchHeaderProps) {
    const {tokens} = useTheme();
    if (!batching) {
        return <>{children}</>;
    }
    return (
        <View style={styles.row}>
            <IconButton line="x" tone="primary" onPress={onExit} accessibilityLabel={coreT({key: 'ui.common.cancel'})} testID={exitTestID} />
            <Text style={[styles.count, {color: tokens.text}]} testID={countTestID}>
                {coreT({key: 'ui.common.selected_count', params: {count: String(selectedCount)}})}
            </Text>
            <IconButton
                icon={allSelected ? 'checkbox-multiple-marked-circle' : 'checkbox-multiple-marked-circle-outline'}
                tone="primary"
                onPress={onSelectAll}
                accessibilityLabel={allSelected ? coreT({key: 'ui.common.select_none'}) : coreT({key: 'ui.common.select_all'})}
                testID={selectAllTestID}
            />
        </View>
    );
}

const styles = StyleSheet.create({
    // 计数吃掉剩余宽度，把全选开关推到行尾（原新建按钮的位置）。
    row: {flex: 1, flexDirection: 'row', alignItems: 'center', minWidth: 0},
    count: {flex: 1, marginLeft: 12, fontSize: 15, fontWeight: '600'},
});
