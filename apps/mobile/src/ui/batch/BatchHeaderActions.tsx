/**
 * 栈内页面多选态的顶栏动作组（设置类列表页共用）：放在顶栏动作位，与「已选 N 项」标题同一行。
 * 多选态不再在顶栏下另起一行——那一行会让标题下方的高度在进出多选时跳一下。
 * 图标顺序固定：移动、删除、全选；其余动作（启用 / 停用等）收进行尾的「更多」浮窗菜单。
 */
import React, {useState} from 'react';
import {StyleSheet, View} from 'react-native';
import {coreT} from '@/i18n/core';
import {IconButton} from '@/ui/button/IconButton';
import {PopoverMenu, type PopoverMenuItem} from '@/ui/popover-menu/PopoverMenu';

type Props = {
    selectedCount: number;
    onDelete?: () => void;
    onSelectAll?: () => void;
    allSelected?: boolean;
    onMove?: () => void;
    /** 收进「更多」浮窗菜单的动作；不传不渲染「更多」。 */
    more?: ReadonlyArray<PopoverMenuItem>;
    testID?: string;
};

export function BatchHeaderActions({selectedCount, onDelete, onSelectAll, allSelected = false, onMove, more, testID}: Props) {
    const [moreOpen, setMoreOpen] = useState(false);
    const none = selectedCount === 0;

    return (
        <View style={styles.group} testID={testID ?? 'batch-header-actions'}>
            {onMove ? <IconButton line="folder-move" onPress={onMove} disabled={none} accessibilityLabel={coreT({key: 'ui.common.move'})} testID="batch-move" /> : null}
            {onDelete ? <IconButton line="trash" tone="danger" onPress={onDelete} disabled={none} accessibilityLabel={coreT({key: 'ui.common.delete'})} testID="batch-delete" /> : null}
            {onSelectAll ? (
                <IconButton
                    line={allSelected ? 'checklist-blank' : 'checklist'}
                    onPress={onSelectAll}
                    accessibilityLabel={allSelected ? coreT({key: 'ui.common.select_none'}) : coreT({key: 'ui.common.select_all'})}
                    testID="batch-select-all"
                />
            ) : null}
            {more ? (
                <PopoverMenu visible={moreOpen} onClose={() => setMoreOpen(false)} items={more} testID="batch-more-menu">
                    <IconButton line="dots" onPress={() => setMoreOpen(true)} accessibilityLabel={coreT({key: 'ui.common.more'})} testID="batch-more" />
                </PopoverMenu>
            ) : null}
        </View>
    );
}

const styles = StyleSheet.create({
    group: {flexDirection: 'row', alignItems: 'center', gap: 2},
});
