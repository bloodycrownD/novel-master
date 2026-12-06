/**
 * 独立成页的文件浏览器接统一多选（BatchMode）的接线单源：勾选状态适配 + 底部操作胶囊。
 * 项目工作区（ChatTabScreen）走快照镜像 + 标签行槽位，接线不同不共用；「全部文件」页与
 * 技能文件页是同一种独立页形态（浏览器 hook 直接挂在页面内层组件上），按「发现第二份就
 * 收敛」收进这里。
 */
import {coreT} from '@/i18n/core';
import {type BatchSelectionView} from '@/lib/components/batch/BatchMode';
import {type VfsFileManagerController} from '@/lib/hooks/vfs/types';
import {type BatchCapsuleAction} from '@/ui/batch/BatchActionCapsule';

export const VfsBatchBridge = {
    /** VfsBatch 的 selectAll 是「未全选→勾当前目录全部，已全选→清空」，BatchMode 的全选开关按「全部行 ↔ 空数组」二态调 selectRange，正好是同一颗开关。 */
    selection(fm: VfsFileManagerController): BatchSelectionView {
        return {active: fm.batch.active, selectedCount: fm.batch.selectedCount, exit: fm.batch.exit, selectRange: () => fm.batch.selectAll()};
    },
    /** 底部操作胶囊的 删除/移动 两项，顺序与项目工作区文件浏览器一致（没选中置灰；SKILL.md 这类受保护路径由浏览器的 isProtectedPath 在批量删除/移动里拦截）。 */
    capsuleActions(fm: VfsFileManagerController): ReadonlyArray<BatchCapsuleAction> {
        const canOperate = fm.batch.selectedCount > 0;
        return [
            {key: 'delete', label: coreT({key: 'ui.common.delete'}), line: 'trash', danger: true, disabled: !canOperate, onPress: () => fm.handle.batch.remove()},
            {key: 'move', label: coreT({key: 'ui.common.move'}), line: 'folder-move', disabled: !canOperate, onPress: () => fm.handle.batch.move()},
        ];
    },
} as const;
