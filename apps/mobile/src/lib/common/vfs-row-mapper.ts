/**
 * Maps {@link WorkplaceDirEntry} / VFS list entries to list UI rows (prototype vfs-fm).
 */
import {ParentDir, type VfsListEntry} from '@novel-master/core/vfs';
import {Path} from '@novel-master/core/common';
import {WorkplaceLabels, type InclusionMode, type WorkplaceDirEntry} from '@novel-master/core/workplace';
import {coreT} from '@/i18n/core';

type VfsBadgeTone = 'in' | 'follow' | 'muted';

interface VfsRowBadge {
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

/**
 * Parent logical path; session root `/` → `null`（无父目录）。
 * 单源：core `domain/vfs/logic/parent-dir.ts` 的 `ParentDir.orNull`（含 normalizePath
 * 校验：非法路径也返回 `null`，不再对裸相对路径伪造 `/`）。
 */
export const parentLogicalPath = ParentDir.orNull;

export namespace VfsRowMapper {
    /** Whether `childPath` is an immediate child of `dirPath`. */
    export function isDirectChild(dirPath: string, childPath: string): boolean {
        return parentLogicalPath(childPath) === dirPath;
    }

    /** Directory rule on/off badge for list rows. */
    export function dirRuleBadge(ruleEnabled: boolean): VfsRowBadge {
        return ruleEnabled ? {label: coreT({key: "ui.common.on"}), tone: 'in'} : {label: coreT({key: "ui.common.off"}), tone: 'muted'};
    }

    /** Patch one directory row after rule enabled toggles (no list reload). */
    // nm-style: keep-public — vfs-row-mapper.test.ts 直接 import 断言，测试锁名
    export function patchDirRuleRow(row: MappedVfsRow, ruleEnabled: boolean): MappedVfsRow {
        if (row.kind !== 'dir') {
            return row;
        }
        return {...row, ruleEnabled, badge: VfsRowMapper.dirRuleBadge(ruleEnabled)};
    }

    /** Map a `listDir` entry to vfs-fm subtitle + badge（顺序即排序结果，行序由 reloadRows 保序）. */
    export function mapDirEntry(entry: WorkplaceDirEntry): MappedVfsRow {
        const name = Path.basename(entry.path);
        if (entry.kind === 'dir') {
            // 无规则行的目录按关闭展示（core resolveRuleState 对非根无规则行同为 rule_off）。
            const ruleEnabled = entry.rule?.ruleEnabled ?? false;
            const subtitle = entry.fileCount > 0 ? coreT({key: "ui.vfs.row_files_count", params: {count: String(entry.fileCount)}}) : '';
            return {
                path: entry.path,
                name,
                kind: 'dir',
                subtitle,
                badge: VfsRowMapper.dirRuleBadge(ruleEnabled),
                ruleEnabled,
            };
        }

        const inclusionText = coreT(WorkplaceLabels.inclusionModeLabel(entry.inclusionMode));
        const displayText = coreT(WorkplaceLabels.displayStateLabel(entry.displayState));
        const subtitle = `${inclusionText}·${displayText}`;
        const mode = entry.inclusionMode;
        let badge: VfsRowBadge;
        switch (mode) {
            case 'hide': {
                badge = {label: coreT({key: "ui.vfs.row_badge_hidden"}), tone: 'muted'};
                break;
            }
            case 'show': {
                badge = {label: coreT({key: "label.workplace.inclusion.show"}), tone: 'in'};
                break;
            }
            default: {
                badge = {label: coreT({key: "ui.vfs.row_badge_follow"}), tone: 'follow'};
            }
        }

        return {
            path: entry.path,
            name,
            kind: 'file',
            subtitle,
            badge,
            ruleEnabled: false,
            inclusionMode: entry.inclusionMode,
        };
    }

    /** Fallback row when VFS has a path not yet in worktree listing. */
    export function mapVfsListEntry(entry: VfsListEntry): MappedVfsRow {
        // label 为物理树合成目录行的展示名（项目名/会话名）；未填充时回退路径末段。
        const name = entry.label ?? Path.basename(entry.path);
        if (entry.kind === 'directory') {
            return {
                path: entry.path,
                name,
                kind: 'dir',
                subtitle: '',
                badge: VfsRowMapper.dirRuleBadge(false),
                ruleEnabled: false,
            };
        }
        return {
            path: entry.path,
            name,
            kind: 'file',
            subtitle: coreT({key: "ui.vfs.row_subtitle_follow_full"}),
            badge: {label: coreT({key: "ui.vfs.row_badge_follow"}), tone: 'follow'},
            ruleEnabled: false,
        };
    }
}