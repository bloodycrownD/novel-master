/**
 * Chat header meta: current agent name + resolved model label（PRD D4）。
 *
 * 解析链在本侧编排：查会话 → 按会话持有的 agentId 两层解析智能体（项目层优先、全局层兜底）
 * → 智能体绑定的模型优先于会话覆盖 → 只认启用的模型 → 服务商名前缀。
 */
import {AppErrorOps} from '@novel-master/core/common';
import {Result, AppError} from '@novel-master/core/common';
import {ModelDisplayName} from '@novel-master/core/model/provider';
import type {SessionService} from '@novel-master/core/service/session';
import type {AgentService} from '@novel-master/core/service/agent';
import type {ModelService} from '@novel-master/core/service/model';
import type {ProviderService} from '@novel-master/core/service/provider';
import {coreT} from '@/lib/utils/i18n/core';
import type {ChatAgentMeta as ChatAgentMetaContract} from '@/lib/model/chat/chat-agent-meta';

/** meta 契约真源在 @/lib/model/chat/chat-agent-meta（类型归家）；同名类型别名与下方 const 值/类型空间分离共存。 */
export type ChatAgentMeta = ChatAgentMetaContract;

/** ChatAgentMeta.load 的声明式依赖：会话、智能体、模型、服务商四个服务行。 */
export interface ChatAgentMetaDeps {
    readonly sessionService: Pick<SessionService, 'queryById'>;
    readonly agents: Pick<AgentService, 'getFromGlobal' | 'getFromProject'>;
    readonly models: Pick<ModelService, 'queryById'>;
    readonly providers: Pick<ProviderService, 'queryById'>;
}

/**
 * 锁定 / 待重选提示文案统一收口（screens/C-11）。
 *
 * isLocked 拆分后（agentId == null 态放开为待重选），agent 锁定 toast 仅在
 * meta 还没加载出来时触发，两处文案统一为加载中语义；agentId == null 态点击
 * 智能体卡则直接弹 picker 重选（badge 已提示已删，不再额外弹 toast），
 * 不再锁死。
 */
/** 会话面板锁定提示：meta 未加载，稍候再试。 */
export const AGENT_LOCK_TOAST_GUIDE = coreT({key: "ui.session.agent_loading_toast"});
/** 会话详情页锁定提示：meta 未加载，稍候再试。 */
export const AGENT_LOCK_TOAST_STATEMENT = coreT({key: "ui.session.agent_loading_toast"});
/** agentId == null 态智能体卡上的待重选 badge 文案。 */
export const AGENT_RESELECT_HINT = coreT({key: "ui.session.agent_deleted_hint"});
/** 模型锁定提示：会话面板与会话详情页共用同一文案。 */
export const MODEL_LOCK_TOAST = coreT({key: "ui.session.agent_lock_model_toast"});

export const ChatAgentMeta = {
    /**
     * 按项目 + 会话解析 Agent 元信息。
     *
     * 会话独立持有 agentId；引用的智能体两层都查不到时返回 agentId=null 的待重选 meta。
     * 已知失败沿 `Result.err` 原样接力；await 链路的未知异常转 INFRA_UNEXPECTED_ERROR。
     */
    load: async (deps: ChatAgentMetaDeps, projectId: string, sessionId: string): Promise<Result<ChatAgentMeta, AppError>> => {
        try {
            const session = await deps.sessionService.queryById(sessionId);
            if (!session.ok) {
                return Result.err(session.error);
            }
            if (session.value == null) {
                return Result.err(new AppError('CHAT_NOT_FOUND', {detail: `session not found: ${sessionId}`, kind: 'session', id: sessionId}));
            }
            const config = session.value.agentConfig;
            const fromGlobal = await deps.agents.getFromGlobal(config?.agentId ?? '');
            const fromProject = await deps.agents.getFromProject(projectId, config?.agentId ?? '');
            let definition = null;
            if (fromProject.ok) {
                definition = fromProject.value;
            } else if (fromGlobal.ok) {
                definition = fromGlobal.value;
            }
            if (config != null && definition != null) {
                let modelLabel = coreT({key: "ui.chat.no_model_selected"});
                const savedModelId = definition.model ?? config.modelId;
                if (savedModelId != null && savedModelId !== '') {
                    const saved = await deps.models.queryById(savedModelId);
                    if (!saved.ok) {
                        return Result.err(saved.error);
                    }
                    if (saved.value == null || !saved.value.enabled) {
                        modelLabel = coreT({key: "ui.provider.model_missing"});
                    } else {
                        const provider = await deps.providers.queryById(saved.value.providerId);
                        if (!provider.ok) {
                            return Result.err(provider.error);
                        }
                        modelLabel = ModelDisplayName.format(provider.value.displayName, saved.value.modelName);
                    }
                }
                return Result.ok({agentId: config.agentId, agentName: definition.name, modelLabel, tokenLabel: ''});
            }
                return Result.ok({agentId: null, agentName: coreT({key: "ui.session.agent_unconfigured"}), modelLabel: '—', tokenLabel: ''});
        } catch (error) {
            // 已知 AppError 原样透传；未知异常转 INFRA_UNEXPECTED_ERROR（detail
            // 带原文、cause 挂原错误），错误成因绝不冒充「已被删除」。
            if (AppErrorOps.is(error)) {
                return Result.err(error);
            }
            return Result.err(new AppError('INFRA_UNEXPECTED_ERROR', {detail: error instanceof Error ? error.message : String(error)}, {cause: error}));
        }
    },

    /**
   * Agent 是否被锁定（不可在会话内切换）。
   *
   * 仅在 meta 还没加载出来（undefined）时按锁定处理，避免加载中误触；
   * agentId == null（绑定的智能体已被删除）时不再锁定——智能体卡放开为
   * 「待重选」，可点击弹 picker 重选，写入新 agentId 后悬空即解除。
   */
    isLocked: (meta: ChatAgentMeta | undefined): boolean => meta == null,

    /**
   * 智能体是否处于「已删待重选」态（meta 已加载且 agentId 为 null）。
   *
   * 该态下智能体卡不锁定：可点击弹 picker，选中存在的智能体后悬空解除。
   */
    // nm-style: keep-public — chat-agent-meta.test.ts 直接 import 断言；session-detail-screen 两测试经它渲染分支
    isDeleted: (meta: ChatAgentMeta | undefined): boolean => meta != null && meta.agentId == null,

    /**
   * Model 是否被锁定（不可在会话内覆盖）。
   *
   * meta 为空（加载中）或 agentId == null（智能体没了，pin 的模型无从解析，
   * 重选智能体后自然解锁）时锁定；其余情况允许在会话内切换模型。
   */
    isModelLocked: (meta: ChatAgentMeta | undefined): boolean => meta == null || meta.agentId == null,
} as const;
