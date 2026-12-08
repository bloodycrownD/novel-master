/**
 * 会话侧 namespace 直引面的端口（评审新2 配套，files 服务同款）：屏幕只调这里的
 * 方法，不直接持有 runtime——成员是屏幕实际调用过的 runtime.sessions 并集
 * （get/rename）、会话 agent meta 装载（SessionDetailScreen）与全屏编辑的草稿
 * 落库（ChatTabScreen），全部是 RuntimeHolder 上的同参薄委托，行为与错误通道
 * 逐字不变。实现住 `../impl/sessions-api.service.ts`。不进 ServiceSet（评审新2：
 * 合入点守卫的 Services.get() 消费方双向 toEqual 不动）。
 */
import type {ChatSession, ComposerDraftTokenRange} from '@novel-master/core/model/chat';
import type {Result, AppError} from '@novel-master/core/common';
import type {ChatAgentMeta} from '@/lib/logic/chat/chat-agent-meta';

export interface SessionsApi {
    /** 读单个会话。 */
    get(id: string): Promise<Result<ChatSession, AppError>>;
    /** 项目内在用会话列表（通知点按路径的 scope 调和判活源）。 */
    listByProject(projectId: string): Promise<Result<ChatSession[], AppError>>;
    /** 重命名会话。 */
    rename(id: string, title: string): Promise<Result<ChatSession, AppError>>;
    /** 会话 agent meta（智能体名 / 生效模型标签）：ChatAgentMeta.load 的手机端出口，runtime 由服务内自取。
     * nm-style: keep-public — 界面/hook 的唯一出口（界面禁触 RuntimeHolder，守卫规则三），不内联。
     */
    loadAgentMeta(projectId: string, sessionId: string): Promise<Result<ChatAgentMeta, AppError>>;
    /** 全屏编辑回填的草稿落库（ChatComposerDraft.write）：sessions 持久化句柄由服务内部注入。
     * nm-style: keep-public — 界面/hook 的唯一出口（界面禁触 RuntimeHolder，守卫规则三），不内联。
     */
    writeComposerDraft(sessionId: string | undefined, text: string, tokenRanges?: readonly ComposerDraftTokenRange[]): void;
}
