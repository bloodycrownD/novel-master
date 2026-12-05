/**
 * 批量态相关的一对动作组。
 * - BatchActions（标题行 / 标签行右侧）：非批量态 = 常规操作槽（如新建）+ 多选开关（与全选开关同图标同位置）；批量态 = 删除 +
 *   全选开关（同一个按钮，没全选时按下全选，已全选时按下取消全选）。
 * - BatchExit（左侧）：只在批量态出现的 ❌，退出多选。批量态下标题 / 标签区让出空间给已选数。
 */
import React, {type ReactNode} from 'react';
import {StyleSheet, View} from 'react-native';
import type {IconSource} from 'react-native-paper/lib/typescript/components/Icon';
import {coreT} from '@/i18n/core';
import {IconButton} from '@/ui/button/IconButton';

type ActionsProps = {
    batchActive: boolean;
    selectedCount: number;
    /** 列表里的项是否已全部选中（决定全选开关按下是「全选」还是「取消全选」）。 */
    allSelected: boolean;
    /** 非批量态多选开关的朗读标签（「管理」）。 */
    manageLabel: string;
    onEnterBatch: () => void;
    onSelectAll: () => void;
    onDelete: () => void;
    manageTestID?: string;
    selectAllTestID?: string;
    deleteTestID?: string;
    /** 非批量态的常规操作（如新建）。 */
    children?: ReactNode;
    /** 非批量态多选开关的图标（默认是带勾的圆形双选框）。 */
    manageIcon?: IconSource;
};

export function BatchActions({
    batchActive,
    selectedCount,
    allSelected,
    manageLabel,
    onEnterBatch,
    onSelectAll,
    onDelete,
    manageTestID,
    selectAllTestID = 'batch-select-all',
    deleteTestID = 'batch-delete',
    children,
    manageIcon = 'checkbox-multiple-marked-circle-outline',
}: ActionsProps) {
    return (
        <View style={styles.row}>
            {batchActive ? (
                <>
                    <IconButton icon="delete-outline" tone="primary" onPress={onDelete} disabled={selectedCount === 0} accessibilityLabel={coreT({key: 'ui.common.delete'})} testID={deleteTestID} />
                    {/* 全选开关：没全选是线框，已全选填实。 */}
                    <IconButton
                        icon={allSelected ? 'checkbox-multiple-marked-circle' : 'checkbox-multiple-marked-circle-outline'}
                        tone="primary"
                        onPress={onSelectAll}
                        accessibilityLabel={allSelected ? coreT({key: 'ui.common.select_none'}) : coreT({key: 'ui.common.select_all'})}
                        testID={selectAllTestID}
                    />
                </>
            ) : (
                <>
                    {children}
                    {/* 与批量态的全选开关同一个位置：进入批量态时它原地变成全选，不跳。 */}
                    <IconButton icon={manageIcon} tone="primary" onPress={onEnterBatch} accessibilityLabel={manageLabel} testID={manageTestID} />
                </>
            )}
        </View>
    );
}

export function BatchExit({onExit, testID = 'batch-exit'}: {onExit: () => void; testID?: string}) {
    return <IconButton icon="close" tone="primary" onPress={onExit} accessibilityLabel={coreT({key: 'ui.common.cancel'})} testID={testID} />;
}

const styles = StyleSheet.create({
    row: {
        flexDirection: 'row',
        alignItems: 'center',
    },
});
