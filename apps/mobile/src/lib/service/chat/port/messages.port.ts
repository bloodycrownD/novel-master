/**
 * 消息/运行侧服务的手机端端口：界面与 hooks 只调这里的方法，不直接持有
 * runtime（mobile-boundary 片5：runtime 上游总切断）。成员 = 界面与 hooks
 * 实际调用过的 runtime.messages / 压缩取消（compactionRepo，R21）/
 * sessionStreamUnitManager / MCP 后台补连并集，逐调用点镜像。
 * 实现住 `../impl/messages.service.ts`（MessagesService 类，登记行
 * chatMessages，spec §3.2）。
 */
import type {ChatMessageData, ChatSession, MessageContent} from '@novel-master/core/model/chat';
import type {Outcome, Result, AppError} from '@novel-master/core/common';
import type {MessageRuntimeService} from '@novel-master/core/service/chat';
import type {CompactionRunService} from '@novel-master/core/service/compaction-conditions';
import type {McpConfigService} from '@novel-master/core/service/mcp';
import type {SessionStreamUnitManager} from './session-stream-unit-manager.port';
import type {ManualCompactionHooks, ManualCompactionService} from './manual-compaction.port';

/** MessagesService 的声明式依赖（成员名 = 登记表条目名，spec §2.2）；MCP 连接面经 mcpConfigRepo 仓储行走核心服务（有状态连接管理器不交应用）。 */
export interface MessagesServiceDeps {
    readonly messages: MessageRuntimeService;
    /** 手动压缩取消通道（R21 改道）：压缩取消直派 abortRegistry 改经 compactionRepo 的核心 cancelManualCompaction。 */
    readonly compactionRepo: CompactionRunService;
    readonly manualCompaction: ManualCompactionService;
    readonly mcpConfigRepo: McpConfigService;
    readonly sessionStreamUnitManager: SessionStreamUnitManager;
}

export interface MessagesService {
    /** 会话全量可见消息（大结果集 Outcome 读口）：子会话屏无单元时的本地回源。 */
    listBySession(sessionId: string): Promise<Outcome<ChatMessageData[]>>;
    /** 从指定消息分叉出新会话（Outcome 通道，取消/替换沿返回值上行）。 */
    fork(sessionId: string, upToMessageId: string): Promise<Outcome<ChatSession>>;
    /** 替换消息正文（用户编辑）。 */
    updateContent(messageId: string, content: MessageContent): Promise<Result<ChatMessageData, AppError>>;
    /** 取消在途手动压缩：经 compactionRepo 调核心 cancelManualCompaction（R21 取消编排成员，ABORT_KEY.compaction 登记随编排进核心）。 */
    abortCompaction(sessionId: string): void;
    /** 手动压缩编排（runCompaction → UI 尾巴钩子）：runtime 由服务内经 holder 自取。 */
    runManualCompaction(scope: {readonly projectId: string; readonly sessionId: string}, hooks?: ManualCompactionHooks): Promise<Outcome<void>>;
    /** 会话流式单元编排器（mobile 自有 manager 的统一出口）：投影订阅、tail 水合、句柄 attach、startRun/stop。 */
    streamUnits(): SessionStreamUnitManager;
    /** MCP 后台补连（进聊天页触发，spec MCP 连接模型）：不等结果、不引入 state（永不 reject）。 */
    backgroundConnectMcp(): Promise<void>;
}
