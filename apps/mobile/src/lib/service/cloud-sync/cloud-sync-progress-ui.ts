/**
 * 云同步进度 → UI 文案与阶段进度（0–1）。
 *
 * @module lib/service/cloud-sync/cloud-sync-progress-ui
 */
import type {CloudSyncProgressOp} from './cloud-sync-progress-log';
import {coreT} from '@/lib/infra/i18n/core';

/** 供遮罩层展示的云同步进度快照 */
export type CloudSyncProgressUiState = {
    op: CloudSyncProgressOp;
    event: string;
    label: string;
    /** 0–1，阶段估算进度 */
    progress: number;
    /** 网络传输等无法精确计量的阶段 */
    indeterminate?: boolean;
};

export type CloudSyncProgressListener = (state: CloudSyncProgressUiState) => void;

type StepRule = {
    label: string;
    progress: number;
    indeterminate?: boolean;
};

/** Push 事件 → UI 规则（按典型执行顺序） */
const PUSH_RULES: Record<string, StepRule> = {
    start: {label: coreT({key: "ui.cloud_sync.progress_push_prepare"}), progress: 0.02},
    coordinator_push_start: {label: coreT({key: "ui.cloud_sync.progress_connecting"}), progress: 0.05},
    storage_head_start: {label: coreT({key: "ui.cloud_sync.progress_checking_remote"}), progress: 0.08},
    storage_get_start: {label: coreT({key: "ui.cloud_sync.progress_reading_remote"}), progress: 0.1},
    storage_put_start: {label: coreT({key: "ui.cloud_sync.progress_acquiring_lock"}), progress: 0.14},
    storage_put_done: {label: coreT({key: "ui.cloud_sync.progress_lock_acquired"}), progress: 0.18},
    db_export_start: {label: coreT({key: "ui.cloud_sync.progress_exporting"}), progress: 0.22},
    db_export_done: {label: coreT({key: "ui.cloud_sync.progress_exported"}), progress: 0.28},
    sha256_file_start: {label: coreT({key: "ui.cloud_sync.progress_hashing"}), progress: 0.32},
    sha256_start: {label: coreT({key: "ui.cloud_sync.progress_hashing"}), progress: 0.32},
    sha256_file_done: {label: coreT({key: "ui.cloud_sync.progress_hashed"}), progress: 0.38},
    sha256_done: {label: coreT({key: "ui.cloud_sync.progress_hashed"}), progress: 0.38},
    read_snapshot_start: {label: coreT({key: "ui.cloud_sync.progress_reading_snapshot"}), progress: 0.32},
    read_snapshot_done: {label: coreT({key: "ui.cloud_sync.progress_snapshot_read"}), progress: 0.38},
    storage_put_file_start: {
        label: coreT({key: "ui.cloud_sync.progress_uploading"}),
        progress: 0.42,
        indeterminate: true,
    },
    storage_put_start_large: {
        label: coreT({key: "ui.cloud_sync.progress_uploading"}),
        progress: 0.42,
        indeterminate: true,
    },
    storage_put_file_done: {label: coreT({key: "ui.cloud_sync.progress_uploaded"}), progress: 0.88},
    storage_put_done_large: {label: coreT({key: "ui.cloud_sync.progress_uploaded"}), progress: 0.88},
    push_done: {label: coreT({key: "ui.cloud_sync.push_done"}), progress: 1},
    // 取消终态（spec T-S16）：阶段级取消在下一个真实边界生效，UI 静默收尾。
    push_cancelled: {label: coreT({key: "ui.cloud_sync.push_cancelled"}), progress: 1},
};

/** Pull 事件 → UI 规则 */
const PULL_RULES: Record<string, StepRule> = {
    start: {label: coreT({key: "ui.cloud_sync.progress_pull_prepare"}), progress: 0.02},
    coordinator_pull_start: {label: coreT({key: "ui.cloud_sync.progress_connecting"}), progress: 0.05},
    storage_head_start: {label: coreT({key: "ui.cloud_sync.progress_checking_remote"}), progress: 0.08},
    storage_get_start: {label: coreT({key: "ui.cloud_sync.progress_reading_remote"}), progress: 0.12},
    storage_get_to_path_start: {
        label: coreT({key: "ui.cloud_sync.progress_downloading"}),
        progress: 0.18,
        indeterminate: true,
    },
    storage_get_start_large: {
        label: coreT({key: "ui.cloud_sync.progress_downloading"}),
        progress: 0.18,
        indeterminate: true,
    },
    storage_get_to_path_done: {label: coreT({key: "ui.cloud_sync.progress_downloaded"}), progress: 0.72},
    storage_get_done_large: {label: coreT({key: "ui.cloud_sync.progress_downloaded"}), progress: 0.72},
    sha256_file_start: {label: coreT({key: "ui.cloud_sync.progress_hashing"}), progress: 0.76},
    sha256_start: {label: coreT({key: "ui.cloud_sync.progress_hashing"}), progress: 0.76},
    sha256_file_done: {label: coreT({key: "ui.cloud_sync.progress_hashed"}), progress: 0.82},
    sha256_done: {label: coreT({key: "ui.cloud_sync.progress_hashed"}), progress: 0.82},
    db_import_start: {label: coreT({key: "ui.cloud_sync.progress_importing"}), progress: 0.86},
    db_import_done: {label: coreT({key: "ui.cloud_sync.progress_imported"}), progress: 0.95},
    pull_done: {label: coreT({key: "ui.cloud_sync.pull_done"}), progress: 1},
    // 取消终态（spec T-S16）：阶段级取消在下一个真实边界生效，UI 静默收尾。
    pull_cancelled: {label: coreT({key: "ui.cloud_sync.pull_cancelled"}), progress: 1},
};

const SNAPSHOT_BYTE_THRESHOLD = 64 * 1024;

export namespace CloudSyncProgressUi {
    /** 将内部 progress 事件映射为 UI 状态；未知事件返回 null。 */
    export function mapEvent(op: CloudSyncProgressOp, event: string, detail?: Record<string, unknown>): CloudSyncProgressUiState | null {
        if (op !== 'push' && op !== 'pull') {
            return null;
        }

        const rules = op === 'push' ? PUSH_RULES : PULL_RULES;
        // 事件 key 归一：`_done` / `_failed` 直通；存储阶段按「大快照 / 快照 key / fromPath」升格成大件档。
        let key = event;
        if (!event.endsWith('_done') && !event.endsWith('_failed')) {
            const bytes = typeof detail?.bytes === 'number' ? detail.bytes : undefined;
            const isLargeSnapshot = bytes != null && bytes >= SNAPSHOT_BYTE_THRESHOLD;
            const isSnapshotKey = typeof detail?.key === 'string' && (detail.key.includes('snapshots/') || detail.key.includes('.nmbackup'));

            if (op === 'push') {
                if ((event === 'storage_put_start' || event === 'storage_put_file_start') && (isLargeSnapshot || isSnapshotKey || detail?.fromPath === true)) {
                    key = event === 'storage_put_file_start' ? 'storage_put_file_start' : 'storage_put_start_large';
                }
                if ((event === 'storage_put_done' || event === 'storage_put_file_done') && (isLargeSnapshot || isSnapshotKey || detail?.fromPath === true)) {
                    key = event === 'storage_put_file_done' ? 'storage_put_file_done' : 'storage_put_done_large';
                }
            }

            if (op === 'pull') {
                if (event === 'storage_get_start' && (isLargeSnapshot || isSnapshotKey)) {
                    key = 'storage_get_start_large';
                }
                if (event === 'storage_get_done' && (isLargeSnapshot || isSnapshotKey)) {
                    key = 'storage_get_done_large';
                }
            }
        }
        let rule = rules[key];

        if (rule == null && event === `${op}_done`) {
            rule = rules[`${op}_done`];
        }

        if (rule == null) {
            return null;
        }

        return {
            op,
            event,
            label: rule.label,
            progress: rule.progress,
            indeterminate: rule.indeterminate,
        };
    }

    /** 同步开始时的初始 UI 状态 */
    export function initial(op: 'push' | 'pull'): CloudSyncProgressUiState {
        return {
            op,
            event: 'start',
            label: op === 'push' ? coreT({key: "ui.cloud_sync.progress_push_prepare"}) : coreT({key: "ui.cloud_sync.progress_pull_prepare"}),
            progress: 0.02,
        };
    }
}
