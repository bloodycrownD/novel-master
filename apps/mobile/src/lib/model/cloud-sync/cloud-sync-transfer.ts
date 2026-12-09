/**
 * 云同步 pull / push 流程的跨层数据契约：返回值、调用方选项与换代重建回调。
 * 流程实现住 `lib/service/cloud-sync/impl/cloud-sync-coordinator`。
 */
import type {CloudSyncProgressListener} from './cloud-sync-progress-view';

/** push 的调用方选项。 */
export type CloudSyncPushOptions = {
    forceOverwriteRemote?: boolean;
    /** 同步阶段进度，供 UI 遮罩/进度条使用 */
    onProgress?: CloudSyncProgressListener;
};

/** pull 的调用方选项。 */
export type CloudSyncPullOptions = {
    onProgress?: CloudSyncProgressListener;
};

/** pull 的结果：云端 rev 与是否本已最新。 */
export type CloudSyncPullOutcome = {
    rev: number;
    alreadyUpToDate: boolean;
};

/** pull 换代后的重建回调：只表达「重建完成」；服务的 kkv 等依赖经 deps 懒解析，重建完成后自动为新代（unknown 协变兼容各调用方的 resolve 载荷）。 */
export type Rebootstrap = () => Promise<unknown>;
