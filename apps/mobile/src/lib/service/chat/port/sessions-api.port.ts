/**
 * 会话侧 namespace 直引面的端口：屏幕只调这里的方法，不直接持有 runtime——
 * 成员是屏幕实际调用过的 runtime.sessions 并集（get/rename）、会话 agent meta
 * 装载（SessionDetailScreen）、全屏编辑的草稿落库（ChatTabScreen）与 composer
 * 草稿三薄委托（spec §7.2：writeComposerState / clearComposerDraft /
 * hydrateComposerDraftFromDb，hook 不再经旧运行时 holder 拿 runtime.sessions）。
 * 行为与错误通道逐字不变。实现住 `../impl/sessions-api.service.ts`
 * （createSessionsApi 工厂，登记行 chatSessionsApi，spec §3.2）。
 */
import type {ChatSession, ComposerDraftTokenRange, MessageAttachment} from '@novel-master/core/model/chat';
import type {Result, AppError} from '@novel-master/core/common';
import type {SessionRuntimeService} from '@novel-master/core/service/chat';
import type {PersistentState} from '@novel-master/core/service/persistent-state';
import type {AgentRegistryService} from '@novel-master/core/service/agent';
import type {ProviderModelService, ProviderService} from '@novel-master/core/service/provider';
import type {ChatAgentMeta} from '@/lib/logic/chat/chat-agent-meta';
import type {ModelDisplayLabelResult} from '@/lib/model/providers/model-display-label';

/** createSessionsApi 的声明式依赖（成员名 = 登记表条目名，spec §2.2）。 */
export interface SessionsApiDeps {
    readonly sessions: SessionRuntimeService;
    readonly state: PersistentState;
    readonly agentRegistry: AgentRegistryService;
    readonly coreProviders: ProviderService;
    readonly providerModels: ProviderModelService;
}

/**
 * 草稿三件套（正文 + 状态条 attachments + 确认区间）：与 composer-draft 的
 * ChatComposerDraft 本体同形（该类型未导出，此处手写同形结构，impl 转调
 * ChatComposerDraft 时由 tsc 结构兼容校验锁住不漂移）。
 */
type ComposerDraftPayload = {
    readonly text: string;
    readonly attachments: readonly MessageAttachment[];
    readonly tokenRanges?: readonly ComposerDraftTokenRange[];
};

export interface SessionsApi {
    /** 读单个会话。 */
    get(id: string): Promise<Result<ChatSession, AppError>>;
    /** 项目内在用会话列表（通知点按路径的 scope 调和判活源）。 */
    listByProject(projectId: string): Promise<Result<ChatSession[], AppError>>;
    /** 重命名会话。 */
    rename(id: string, title: string): Promise<Result<ChatSession, AppError>>;
    /** 会话 agent meta（智能体名 / 生效模型标签）：ChatAgentMeta.load 的手机端出口，依赖由工厂注入。
     * nm-style: keep-public — 界面/hook 的唯一出口（界面禁触运行时，守卫规则十三），不内联。
     */
    loadAgentMeta(projectId: string, sessionId: string): Promise<Result<ChatAgentMeta, AppError>>;
    /** 全屏编辑回填的草稿落库（ChatComposerDraft.write）：sessions 持久化句柄由服务内部注入。
     * nm-style: keep-public — 界面/hook 的唯一出口（界面禁触运行时，守卫规则十三），不内联。
     */
    writeComposerDraft(sessionId: string | undefined, text: string, tokenRanges?: readonly ComposerDraftTokenRange[]): void;
    /** 写入完整草稿（ChatComposerDraft.writeState）：sessions 持久化句柄由服务内部注入。
     * nm-style: keep-public — 界面/hook 的唯一出口（界面禁触运行时，守卫规则十三），不内联。
     */
    writeComposerState(sessionId: string | undefined, draft: ComposerDraftPayload): void;
    /** 清空会话草稿（发送成功后，ChatComposerDraft.clear）：sessions 持久化句柄由服务内部注入。
     * nm-style: keep-public — 界面/hook 的唯一出口（界面禁触运行时，守卫规则十三），不内联。
     */
    clearComposerDraft(sessionId: string | undefined): void;
    /** 从 DB 水化缓存（ChatComposerDraft.hydrateFromDb）：sessions 持久化句柄由服务内部注入。
     * nm-style: keep-public — 界面/hook 的唯一出口（界面禁触运行时，守卫规则十三），不内联。
     */
    hydrateComposerDraftFromDb(sessionId: string): Promise<Result<ComposerDraftPayload, AppError>>;
    /** 当前选中模型的持久化指针（PersistentState.getCurrentModelId 的同名薄镜像，spec §7.2）。
     * nm-style: keep-public — 界面/hook 的唯一出口（界面禁触运行时，守卫规则十三），不内联。
     */
    getCurrentModelId(): Promise<Result<string | undefined, AppError>>;
    /** 指针解析为展示信息（ModelDisplayLabel.resolve 薄委托，providers 装配由 deps 注入）：含 exists/label，存在性判据见该 helper。
     * nm-style: keep-public — 界面/hook 的唯一出口（界面禁触运行时，守卫规则十三），不内联。
     */
    resolveModelDisplayLabel(savedModelId: string): Promise<ModelDisplayLabelResult>;
}
