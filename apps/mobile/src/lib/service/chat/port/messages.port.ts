/**
 * 消息/运行侧服务的手机端端口：界面与 hooks 只调这里的方法，不直接持有
 * runtime（mobile-boundary 片5：runtime 上游总切断）。成员 = 界面与 hooks
 * 实际调用过的 runtime.messages / 压缩取消（compactionRepository，R21）/
 * sessionStreamUnitManager 并集，逐调用点镜像。
 * 实现住 `../impl/messages.service.ts`（MessagesService 类，登记行
 * chatMessages，spec §3.2）。
 */
import type { ChatMessageData, MessageContent } from '@novel-master/core/model/message';
import type { MessageRuntimeService } from '@novel-master/core/service/message';
import type { Session } from '@novel-master/core/model/session';
import type {Outcome, Result, AppError} from '@novel-master/core/common';
import type {SessionStreamUnitManager} from './session-stream-unit-manager.port';
import type {ManualCompactionHooks, ManualCompactionService} from './manual-compaction.port';

export interface MessagesService {
    /** 会话消息条件查询（大结果集 Outcome 读口）：子会话屏无单元时的本地回源。 */
    queryByParams(params: Parameters<MessageRuntimeService['queryByParams']>[0]): Promise<Result<ChatMessageData[], AppError>>;
    /** 从指定消息分叉出新会话（Outcome 通道，取消/替换沿返回值上行）。 */
    fork(sessionId: string, upToMessageId: string): Promise<Outcome<Session>>;
    /** 替换消息正文（用户编辑）。 */
    updateContent(messageId: string, content: MessageContent): Promise<Result<ChatMessageData, AppError>>;
    /** 取消在途手动压缩：经 compactionRepository 调核心 cancelManualCompaction（R21 取消编排成员，ABORT_KEY.compaction 登记随编排进核心）。 */
    abortCompaction(sessionId: string): void;
    /** 手动压缩编排（runCompaction → UI 尾巴钩子）：runtime 由服务内经 holder 自取。 */
    runManualCompaction(scope: {readonly projectId: string; readonly sessionId: string}, hooks?: ManualCompactionHooks): Promise<Outcome<void>>;
    /** 会话流式单元编排器（mobile 自有 manager 的统一出口）：投影订阅、tail 水合、句柄 attach、startRun/stop。 */
    streamUnits(): SessionStreamUnitManager;
}
