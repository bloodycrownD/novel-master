/**
 * 消息/运行侧的手机端服务出口（namespace 直引形态，files 服务同款）：界面与
 * hooks 只调这里的方法，不直接持有 runtime（mobile-boundary 片5：runtime 上游
 * 总切断）。成员 = 界面与 hooks 实际调用过的 runtime.messages /
 * runtime.abortRegistry（压缩取消）/ sessionStreamUnitManager / MCP 后台补连
 * 并集，逐调用点镜像，全部是 RuntimeHolder 上的同参薄委托——方法行为、返回值
 * 与错误通道逐字不变。不进 ServiceSet（评审新2：合入点守卫的 Services.get()
 * 消费方双向 toEqual 不动）。
 */
import {ABORT_KEY} from '@novel-master/core/model/abort';
import type {ChatMessageData, ChatSession, MessageContent} from '@novel-master/core/model/chat';
import type {Outcome, Result, AppError} from '@novel-master/core/common';
import {RuntimeHolder} from '@/lib/service/runtime-holder';
import type {SessionStreamUnitManager} from './session-stream-unit-manager.service';
import {ManualCompactionService, type ManualCompactionHooks} from './manual-compaction.service';

export namespace MessagesService {
    /** 会话全量可见消息（大结果集 Outcome 读口）：子会话屏无单元时的本地回源。 */
    export function listBySession(sessionId: string): Promise<Outcome<ChatMessageData[]>> {
        return RuntimeHolder.get().messages.listBySession(sessionId);
    }

    /** 从指定消息分叉出新会话（Outcome 通道，取消/替换沿返回值上行）。 */
    export function fork(sessionId: string, upToMessageId: string): Promise<Outcome<ChatSession>> {
        return RuntimeHolder.get().messages.fork(sessionId, upToMessageId);
    }

    /** 替换消息正文（用户编辑）。 */
    export function updateContent(messageId: string, content: MessageContent): Promise<Result<ChatMessageData, AppError>> {
        return RuntimeHolder.get().messages.updateContent(messageId, content);
    }

    /** 取消在途手动压缩：按 core 注册的 `ABORT_KEY.compaction` 派发（signal-abort-scope Step 14）。 */
    export function abortCompaction(sessionId: string): void {
        RuntimeHolder.get().abortRegistry.abort(ABORT_KEY.compaction(sessionId));
    }

    /** 手动压缩编排（runCompaction → UI 尾巴钩子）：runtime 由服务内经 holder 自取。 */
    export function runManualCompaction(scope: {readonly projectId: string; readonly sessionId: string}, hooks: ManualCompactionHooks = {}): Promise<Outcome<void>> {
        return ManualCompactionService.run(RuntimeHolder.get(), scope, hooks);
    }

    /** 会话流式单元编排器（mobile 自有 manager 的统一出口）：投影订阅、tail 水合、句柄 attach、startRun/stop。 */
    export function streamUnits(): SessionStreamUnitManager {
        return RuntimeHolder.get().sessionStreamUnitManager;
    }

    /** MCP 后台补连（进聊天页触发，spec MCP 连接模型）：不等结果、不引入 state（永不 reject）。 */
    export function backgroundConnectMcp(): Promise<void> {
        return RuntimeHolder.get().mcp.connectionManager.connectUnconnected();
    }
}
