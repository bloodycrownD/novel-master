/**
 * 会话侧 namespace 直引面的实现（createSessionsApi 工厂，登记行 chatSessionsApi）：
 * 屏幕经登记表取件 `Services.get('chatSessionsApi')`，不直接持有 runtime。
 * 方法行为、返回值与错误通道逐字不变；端口见 `../port/sessions-api.port.ts`。
 */
import {ChatComposerDraft} from '@/lib/logic/chat/composer-draft';
import {ChatAgentMeta} from '../../../logic/chat/chat-agent-meta';
import type {SessionsApi as SessionsApiPort, SessionsApiDeps} from '../port/sessions-api.port';

/** 会话侧的 namespace 直引面：成员方法与调用方写法（`Services.get('chatSessionsApi').get(...)` 等）不变。 */
export function createSessionsApi(deps: SessionsApiDeps): SessionsApiPort {
    return {
        get: id => deps.sessions.get(id),
        listByProject: projectId => deps.sessions.listByProject(projectId),
        rename: (id, title) => deps.sessions.rename(id, title),
        // nm-style: keep-public — 界面/hook 的唯一出口（界面禁触 RuntimeHolder，守卫规则三），不内联。
        // 撞名键转接（spec §14.9 核销清单）：登记条目叫 coreProviders，ChatAgentMeta.load 收 providers。
        loadAgentMeta: (projectId, sessionId) => ChatAgentMeta.load({sessions: deps.sessions, agentRegistry: deps.agentRegistry, state: deps.state, providers: deps.coreProviders, providerModels: deps.providerModels}, projectId, sessionId),
        // nm-style: keep-public — 界面/hook 的唯一出口（界面禁触 RuntimeHolder，守卫规则三），不内联。
        writeComposerDraft: (sessionId, text, tokenRanges) => ChatComposerDraft.write(sessionId, text, deps.sessions, tokenRanges),
        // composer 草稿三薄委托（spec §7.2）：hook 不再经 RuntimeHolder 拿 runtime.sessions，
        // 持久化句柄由 deps 注入，行为与错误通道逐字不变。
        // nm-style: keep-public — 界面/hook 的唯一出口（界面禁触 RuntimeHolder，守卫规则三），不内联。
        writeComposerState: (sessionId, draft) => ChatComposerDraft.writeState(sessionId, draft, deps.sessions),
        // nm-style: keep-public — 界面/hook 的唯一出口（界面禁触 RuntimeHolder，守卫规则三），不内联。
        clearComposerDraft: sessionId => ChatComposerDraft.clear(sessionId, deps.sessions),
        // nm-style: keep-public — 界面/hook 的唯一出口（界面禁触 RuntimeHolder，守卫规则三），不内联。
        hydrateComposerDraftFromDb: sessionId => ChatComposerDraft.hydrateFromDb(sessionId, deps.sessions),
    };
}
