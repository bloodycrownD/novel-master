/**
 * 消息/运行侧服务的手机端实现（MessagesService 类，登记行 chatMessages）：
 * 界面与 hooks 经登记表取件 `Services.get('chatMessages')`，不直接持有 runtime
 * （mobile-boundary 片5：runtime 上游总切断）。成员逐调用点镜像——方法行为、
 * 返回值与错误通道逐字不变。端口与随迁类型见 `../port/messages.port.ts`。
 */
import type {MessagesService as MessagesServicePort, MessagesServiceDeps} from '../port/messages.port';
import type {ManualCompactionHooks} from '../port/manual-compaction.port';

// nm-style: keep-public — 界面与 hooks 的唯一运行侧出口（跨层唯一入口薄门面，§4.1）
export class MessagesService implements MessagesServicePort {
    constructor(private readonly deps: MessagesServiceDeps) {}

    readonly listBySession: MessagesServicePort['listBySession'] = sessionId => this.deps.messages.listBySession(sessionId);
    readonly fork: MessagesServicePort['fork'] = (sessionId, upToMessageId) => this.deps.messages.fork(sessionId, upToMessageId);
    readonly updateContent: MessagesServicePort['updateContent'] = (messageId, content) => this.deps.messages.updateContent(messageId, content);
    /** 取消在途手动压缩：直派 abortRegistry 改道经 compactionRepo 的核心 cancelManualCompaction（R21 手动压缩取消编排成员，ABORT_KEY.compaction 登记随编排进核心）。 */
    readonly abortCompaction: MessagesServicePort['abortCompaction'] = sessionId => this.deps.compactionRepo.cancelManualCompaction(sessionId);
    readonly runManualCompaction: MessagesServicePort['runManualCompaction'] = (scope, hooks: ManualCompactionHooks = {}) => this.deps.manualCompaction.run(scope, hooks);
    readonly streamUnits: MessagesServicePort['streamUnits'] = () => this.deps.sessionStreamUnitManager;
    /** MCP 后台补连：改经 mcpConfigRepo 仓储行走核心 connectUnconnected（有状态连接管理器不交应用，升级裁决 2026-12-11）。 */
    readonly backgroundConnectMcp: MessagesServicePort['backgroundConnectMcp'] = () => this.deps.mcpConfigRepo.connectUnconnected();
}
