/**
 * 消息/运行侧服务的手机端端口：界面与 hooks 只调这里的方法，不直接持有
 * runtime（mobile-boundary 片5：runtime 上游总切断）。成员 = 界面与 hooks
 * 实际调用过的 runtime.messages / runtime.abortRegistry（压缩取消）/
 * sessionStreamUnitManager / MCP 后台补连并集，逐调用点镜像。
 * 实现住 `../impl/messages.service.ts`（createMessagesService 工厂，登记行
 * chatMessages，spec §3.2）。
 */
import type {ChatMessageData, ChatSession, MessageContent} from '@novel-master/core/model/chat';
import type {Outcome, Result, AppError} from '@novel-master/core/common';
import type {MessageRuntimeService} from '@novel-master/core/service/chat';
import type {AbortRegistry} from '@novel-master/core/model/abort';
import type {McpRuntimeSlice} from '@/lib/service/service-set.port';
import type {SessionStreamUnitManager} from './session-stream-unit-manager.port';
import type {ManualCompactionHooks, ManualCompactionService} from './manual-compaction.port';

/** createMessagesService 的声明式依赖（成员名 = 登记表条目名，spec §2.2）；MCP 切片类型经根枢纽取（§2.1）。 */
export interface MessagesServiceDeps {
    readonly messages: MessageRuntimeService;
    readonly abortRegistry: AbortRegistry;
    readonly manualCompaction: ManualCompactionService;
    readonly coreMcp: McpRuntimeSlice;
    readonly sessionStreamUnitManager: SessionStreamUnitManager;
}

export interface MessagesService {
    /** 会话全量可见消息（大结果集 Outcome 读口）：子会话屏无单元时的本地回源。 */
    listBySession(sessionId: string): Promise<Outcome<ChatMessageData[]>>;
    /** 从指定消息分叉出新会话（Outcome 通道，取消/替换沿返回值上行）。 */
    fork(sessionId: string, upToMessageId: string): Promise<Outcome<ChatSession>>;
    /** 替换消息正文（用户编辑）。 */
    updateContent(messageId: string, content: MessageContent): Promise<Result<ChatMessageData, AppError>>;
    /** 取消在途手动压缩：按 core 注册的 `ABORT_KEY.compaction` 派发（signal-abort-scope Step 14）。 */
    abortCompaction(sessionId: string): void;
    /** 手动压缩编排（runCompaction → UI 尾巴钩子）：runtime 由服务内经 holder 自取。 */
    runManualCompaction(scope: {readonly projectId: string; readonly sessionId: string}, hooks?: ManualCompactionHooks): Promise<Outcome<void>>;
    /** 会话流式单元编排器（mobile 自有 manager 的统一出口）：投影订阅、tail 水合、句柄 attach、startRun/stop。 */
    streamUnits(): SessionStreamUnitManager;
    /** MCP 后台补连（进聊天页触发，spec MCP 连接模型）：不等结果、不引入 state（永不 reject）。 */
    backgroundConnectMcp(): Promise<void>;
}
