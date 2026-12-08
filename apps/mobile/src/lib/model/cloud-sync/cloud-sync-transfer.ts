/**
 * 云同步 pull / push 流程的跨层数据契约：返回值、调用方选项与换代重建回调。
 * 流程实现住 `lib/service/cloud-sync/impl/cloud-sync-coordinator`。
 */
import type {CloudSyncProgressListener} from './cloud-sync-progress-view';
import type {KkvService} from '@novel-master/core/service/kkv';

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

/** pull 换代后的重建回调：记账只需要新 runtime 的 KKV，依赖收窄成这个形状。 */
export type Rebootstrap = () => Promise<{kkv: KkvService}>;
