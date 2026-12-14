/**
 * 消息/运行侧服务的手机端实现（MessagesService 类，登记行 chatMessages）：
 * 界面与 hooks 经登记表取件 `Container.get('chatMessages')`，不直接持有 runtime
 * （mobile-boundary 片5：runtime 上游总切断）。成员逐调用点镜像——方法行为、
 * 返回值与错误通道逐字不变。端口与随迁类型见 `../port/messages.port.ts`。
 */
import {Container} from '@/lib/container';
import type {MessagesService as MessagesServicePort} from '../port/messages.port';
import type {ManualCompactionHooks} from '../port/manual-compaction.port';

// nm-style: keep-public — 界面与 hooks 的唯一运行侧出口（跨层唯一入口薄门面，§4.1）
export class MessagesService implements MessagesServicePort {
    // 依赖全部取值属性：messages/sessionStreamUnitManager 走条目，compactionRepository/mcpConfigRepository 走登记行，手动压缩编排走管理器行 manualCompactionManager（同层依赖整改②：hooks→Outcome 映射逻辑住 ManualCompactionManager），调用时才查登记表。
    private get messages() {
        return Container.get('messages');
    }
    private get compactionRepository() {
        return Container.get('compactionRepository');
    }
    private get manualCompactionManager() {
        return Container.get('manualCompactionManager');
    }
    private get mcpConfigRepository() {
        return Container.get('mcpConfigRepository');
    }
    private get sessionStreamUnitManager() {
        return Container.get('sessionStreamUnitManager');
    }

    readonly listBySession: MessagesServicePort['listBySession'] = sessionId => this.messages.listBySession(sessionId);
    readonly fork: MessagesServicePort['fork'] = (sessionId, upToMessageId) => this.messages.fork(sessionId, upToMessageId);
    readonly updateContent: MessagesServicePort['updateContent'] = (messageId, content) => this.messages.updateContent(messageId, content);
    /** 取消在途手动压缩：直派 abortRegistry 改道经 compactionRepository 的核心 cancelManualCompaction（R21 手动压缩取消编排成员，ABORT_KEY.compaction 登记随编排进核心）。 */
    readonly abortCompaction: MessagesServicePort['abortCompaction'] = sessionId => this.compactionRepository.cancelManualCompaction(sessionId);
    readonly runManualCompaction: MessagesServicePort['runManualCompaction'] = (scope, hooks: ManualCompactionHooks = {}) => this.manualCompactionManager.run(scope, hooks);
    readonly streamUnits: MessagesServicePort['streamUnits'] = () => this.sessionStreamUnitManager;
    /** MCP 后台补连：改经 mcpConfigRepository 仓储行走核心 connectUnconnected（有状态连接管理器不交应用，升级裁决 2026-12-11）。 */
    readonly backgroundConnectMcp: MessagesServicePort['backgroundConnectMcp'] = () => this.mcpConfigRepository.connectUnconnected();
}
