/**
 * 云同步进度的跨层数据契约：进度操作种类、UI 快照与监听器。
 * 函数面（事件映射 / 初始状态）住 `lib/logic/cloud-sync/cloud-sync-progress-ui`，
 * dev 进度日志的追踪器住 `lib/service/cloud-sync/impl/cloud-sync-progress-log`。
 */

/** 云同步进度操作种类：pull / push 是同步任务，test 只做连接测试（无 UI 进度）。 */
export type CloudSyncProgressOp = 'pull' | 'push' | 'test';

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

/** UI 层订阅云同步阶段进度的回调形状。 */
export type CloudSyncProgressListener = (state: CloudSyncProgressUiState) => void;
