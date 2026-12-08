/**
 * 消息/运行侧服务的手机端实现（RuntimeHolder 上的同参薄委托，files 服务同款
 * 出口）：界面与 hooks 只调这里的方法，不直接持有 runtime（mobile-boundary 片5：
 * runtime 上游总切断）。成员逐调用点镜像——方法行为、返回值与错误通道逐字不变。
 * 端口与随迁类型见 `../port/messages.port.ts`。不进 ServiceSet（评审新2：合入点
 * 守卫的 Services.get() 消费方双向 toEqual 不动）。
 */
import {ABORT_KEY} from '@novel-master/core/model/abort';
import {RuntimeHolder} from '@/lib/service/runtime-holder';
import {ManualCompactionService} from './manual-compaction.service';
import type {MessagesService as MessagesServicePort} from '../port/messages.port';
import type {ManualCompactionHooks} from '../port/manual-compaction.port';
import type {SessionStreamUnitManager} from '../port/session-stream-unit-manager.port';

// nm-style: keep-public — 界面与 hooks 的唯一 runtime 出口（跨层唯一入口薄门面，§4.1）
export const MessagesService: MessagesServicePort = {
    listBySession: sessionId => RuntimeHolder.get().messages.listBySession(sessionId),
    fork: (sessionId, upToMessageId) => RuntimeHolder.get().messages.fork(sessionId, upToMessageId),
    updateContent: (messageId, content) => RuntimeHolder.get().messages.updateContent(messageId, content),
    abortCompaction: sessionId => {
        RuntimeHolder.get().abortRegistry.abort(ABORT_KEY.compaction(sessionId));
    },
    runManualCompaction: (scope, hooks: ManualCompactionHooks = {}) => ManualCompactionService.run(RuntimeHolder.get(), scope, hooks),
    streamUnits: () => RuntimeHolder.get().sessionStreamUnitManager,
    backgroundConnectMcp: () => RuntimeHolder.get().mcp.connectionManager.connectUnconnected(),
};
