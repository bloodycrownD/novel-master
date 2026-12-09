/**
 * 消息/运行侧服务的手机端实现（createMessagesService 工厂，登记行 chatMessages）：
 * 界面与 hooks 经登记表取件 `Services.get('chatMessages')`，不直接持有 runtime
 * （mobile-boundary 片5：runtime 上游总切断）。成员逐调用点镜像——方法行为、
 * 返回值与错误通道逐字不变。端口与随迁类型见 `../port/messages.port.ts`。
 */
import {ABORT_KEY} from '@novel-master/core/model/abort';
import type {MessagesService as MessagesServicePort, MessagesServiceDeps} from '../port/messages.port';
import type {ManualCompactionHooks} from '../port/manual-compaction.port';

// nm-style: keep-public — 界面与 hooks 的唯一运行侧出口（跨层唯一入口薄门面，§4.1）
export function createMessagesService(deps: MessagesServiceDeps): MessagesServicePort {
    return {
        listBySession: sessionId => deps.messages.listBySession(sessionId),
        fork: (sessionId, upToMessageId) => deps.messages.fork(sessionId, upToMessageId),
        updateContent: (messageId, content) => deps.messages.updateContent(messageId, content),
        abortCompaction: sessionId => {
            deps.abortRegistry.abort(ABORT_KEY.compaction(sessionId));
        },
        runManualCompaction: (scope, hooks: ManualCompactionHooks = {}) => deps.manualCompaction.run(scope, hooks),
        streamUnits: () => deps.sessionStreamUnitManager,
        backgroundConnectMcp: () => deps.coreMcp.connectionManager.connectUnconnected(),
    };
}
