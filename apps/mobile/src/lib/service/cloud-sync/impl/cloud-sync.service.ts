/**
 * 云同步服务实现：绑定 KKV / SKSP / 连接 / 取消注册表的配置读写与 pull / push 编排。
 * 方法面见 `../port/cloud-sync.port.ts`。
 *
 * @module lib/service/cloud-sync/impl/cloud-sync.service
 */
import {ABORT_KEY} from '@novel-master/core/model/abort';
import {createCloudSyncConfigStore} from './cloud-sync-config.service';
import {createCloudSyncFlow, type CloudSyncServiceDeps} from './cloud-sync-coordinator';
import {CloudSyncProgressUi} from '@/lib/logic/cloud-sync/cloud-sync-progress-ui';
import type {CloudSyncService} from '../port/cloud-sync.port';

// nm-style: keep-bare: 工厂+类型族(skill 5.3 例外)
export function createCloudSyncService(deps: CloudSyncServiceDeps): CloudSyncService {
    return {
        /** 配置读写（KKV / SKSP）：含默认路径前缀与组装 S3 配置。 */
        config: createCloudSyncConfigStore(deps),
        /** 进度事件 → UI 文案与阶段进度。 */
        progressUi: CloudSyncProgressUi,
        cancel: (): void => deps.abortRegistry.abort(ABORT_KEY.cloudSync('local')),
        // getStatusView / testConnection / pull / push 是流程工厂的真实实现，直露为服务成员。
        ...createCloudSyncFlow(deps),
    };
}
