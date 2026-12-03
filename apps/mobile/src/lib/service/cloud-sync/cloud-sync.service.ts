/**
 * 云同步服务：绑定 KKV / SKSP / 连接 / 取消注册表的配置读写与 pull / push 编排。
 *
 * @module lib/service/cloud-sync/cloud-sync.service
 */
import {ABORT_KEY} from '@novel-master/core/abort';
import {CloudSyncConfigStore, DEFAULT_CLOUD_SYNC_PATH_PREFIX, type CloudSyncConfigInput} from './cloud-sync-config.store';
import {CloudSyncFlow, type CloudSyncPullOptions, type CloudSyncPushOptions, type CloudSyncServiceDeps} from './cloud-sync-coordinator';

export {DEFAULT_CLOUD_SYNC_PATH_PREFIX};
export {CloudSyncProgressUi} from './cloud-sync-progress-ui';
export type {CloudSyncServiceDeps} from './cloud-sync-coordinator';
export type {CloudSyncConfigInput} from './cloud-sync-config.store';
export type {CloudSyncProgressUiState} from './cloud-sync-progress-ui';

export type CloudSyncService = ReturnType<typeof createCloudSyncService>;

// nm-style: keep-public — spec：service 是页面的唯一出口（接口+工厂形态）；ServiceFactory 是唯一调用方，内联会把域装配搬进工厂
// nm-style: keep-bare: 工厂+类型族(skill 5.3 例外)
export function createCloudSyncService(deps: CloudSyncServiceDeps) {
    return {
        getConfig: (): ReturnType<typeof CloudSyncConfigStore.get> => CloudSyncConfigStore.get(deps),
        setConfig: (input: CloudSyncConfigInput): ReturnType<typeof CloudSyncConfigStore.set> => CloudSyncConfigStore.set(deps, input),
        readSecretKey: (): ReturnType<typeof CloudSyncConfigStore.readSecretKey> => CloudSyncConfigStore.readSecretKey(deps.secretStore),
        getStatusView: (): ReturnType<typeof CloudSyncFlow.getStatusView> => CloudSyncFlow.getStatusView(deps),
        testConnection: (input?: CloudSyncConfigInput): ReturnType<typeof CloudSyncFlow.testConnection> => CloudSyncFlow.testConnection(deps, input),
        pull: (onRebootstrap: Parameters<typeof CloudSyncFlow.pull>[1], options?: CloudSyncPullOptions): ReturnType<typeof CloudSyncFlow.pull> => CloudSyncFlow.pull(deps, onRebootstrap, options),
        push: (options?: CloudSyncPushOptions): ReturnType<typeof CloudSyncFlow.push> => CloudSyncFlow.push(deps, options),
        cancel: (): void => deps.abortRegistry.abort(ABORT_KEY.cloudSync('local')),
    };
}
