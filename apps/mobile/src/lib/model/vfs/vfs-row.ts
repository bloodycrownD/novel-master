/**
 * VFS 列表行的展示数据契约（prototype vfs-fm）：workplace 行 / 纯 VFS 行统一映射
 * 成的 UI 行形状，映射函数住 `lib/logic/vfs/vfs-row-mapper`。
 */
import {type InclusionMode} from '@novel-master/core/model/workplace';

export type VfsBadgeTone = 'in' | 'follow' | 'muted';

export interface VfsRowBadge {
    readonly label: string;
    readonly tone: VfsBadgeTone;
}

export interface MappedVfsRow {
    readonly path: string;
    readonly name: string;
    readonly kind: 'dir' | 'file';
    readonly subtitle: string;
    readonly badge: VfsRowBadge | null;
    /** Directory rule enabled (for toggle menu). */
    readonly ruleEnabled: boolean;
    /** 纳入方式：workplace 域 file 行携带（toggle-include 的当前态）；非工作区域 undefined。 */
    readonly inclusionMode?: InclusionMode;
}
