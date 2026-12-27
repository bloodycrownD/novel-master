/**
 * 会话侧 namespace 直引面的端口：屏幕只调这里的方法，不直接持有 runtime——
 * 成员是屏幕实际调用过的 runtime.sessions 并集（get/rename）、会话 agent meta
 * 装载（SessionDetailScreen）、输入框草稿四口（read / save / clear / subscribe，
 * 转调核心 ComposerDraftService，批注与草稿合并持久化）。
 * 实现住 `../impl/sessions-api.service.ts`（SessionsApi 类，登记行 chatSessionsApi）。
 */
import type {AppError, Result} from '@novel-master/core/common';
import type {ComposerDraft, ComposerDraftSaveInput} from '@novel-master/core/model/chat';
import type {Session} from '@novel-master/core/model/session';
import type {ChatAgentMeta} from '@/lib/model/chat/chat-agent-meta';
import type {ModelDisplayLabelResult} from '@/lib/model/providers/model-display-label';

export interface SessionsApi {
    /** 读单个会话。 */
    get(id: string): Promise<Result<Session, AppError>>;
    /** 项目内在用会话列表（通知点按路径的 scope 调和判活源）。 */
    listByProject(projectId: string): Promise<Result<Session[], AppError>>;
    /** 重命名会话。 */
    rename(id: string, title: string): Promise<Result<Session, AppError>>;
    /** 会话 agent meta（智能体名 / 生效模型标签）：ChatAgentMeta.load 的手机端出口，依赖经类内取值属性现取。
     * nm-style: keep-public — 界面/hook 的唯一出口（界面禁触运行时，守卫规则十三），不内联。
     */
    loadAgentMeta(projectId: string, sessionId: string): Promise<Result<ChatAgentMeta, AppError>>;
    /** 读整份输入框草稿（含批注；缺行返回空草稿）。调用方保证 sessionId 非空。
     * nm-style: keep-public — 界面/hook 的唯一出口（界面禁触运行时，守卫规则十三），不内联。
     */
    readComposerDraft(sessionId: string): Promise<Result<ComposerDraft, AppError>>;
    /** 保存正文/附件/确认区间（核心保留已有批注；只存文本不发变更信号）。
     * nm-style: keep-public — 界面/hook 的唯一出口（界面禁触运行时，守卫规则十三），不内联。
     */
    saveComposerDraft(sessionId: string, draft: ComposerDraftSaveInput): Promise<Result<void, AppError>>;
    /** 清空整份草稿（含批注）；空 sessionId 静默 no-op。
     * nm-style: keep-public — 界面/hook 的唯一出口（界面禁触运行时，守卫规则十三），不内联。
     */
    clearComposerDraft(sessionId: string | undefined): Promise<Result<void, AppError>>;
    /** 订阅草稿变更（sessionId 维度、不带数据），返回退订函数。
     * nm-style: keep-public — 界面/hook 的唯一出口（界面禁触运行时，守卫规则十三），不内联。
     */
    subscribeComposerDraft(listener: (sessionId: string) => void): () => void;
    /** 当前选中模型的持久化指针（PersistentState.getCurrentModelId 的同名薄镜像，spec §7.2）。
     * nm-style: keep-public — 界面/hook 的唯一出口（界面禁触运行时，守卫规则十三），不内联。
     */
    getCurrentModelId(): Promise<Result<string | undefined, AppError>>;
    /** 指针解析为展示信息（ModelDisplayLabel.resolve 薄委托，providers 装配经类内取值属性现取）：含 exists/label，存在性判据见该 helper。
     * nm-style: keep-public — 界面/hook 的唯一出口（界面禁触运行时，守卫规则十三），不内联。
     */
    resolveModelDisplayLabel(savedModelId: string): Promise<ModelDisplayLabelResult>;
}
