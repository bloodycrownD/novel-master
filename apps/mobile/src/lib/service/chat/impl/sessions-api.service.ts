/**
 * 会话侧 namespace 直引面的实现（SessionsApi 类，登记行 chatSessionsApi）：
 * 屏幕经登记表取件 `Services.get('chatSessionsApi')`，不直接持有 runtime。
 * 方法行为、返回值与错误通道逐字不变；端口见 `../port/sessions-api.port.ts`。
 */
import {ChatComposerDraft} from '@/lib/logic/chat/composer-draft';
import {ChatAgentMeta} from '../../../logic/chat/chat-agent-meta';
import {ModelDisplayLabel} from '@/lib/logic/providers/model-display-label';
import type {SessionsApi as SessionsApiPort, SessionsApiDeps} from '../port/sessions-api.port';

// nm-style: keep-public — 界面/hook 的唯一出口薄门面（跨层唯一入口，§4.1），不按单行转手删除
export class SessionsApi implements SessionsApiPort {
    constructor(private readonly deps: SessionsApiDeps) {}

    readonly get: SessionsApiPort['get'] = id => this.deps.sessions.get(id);
    readonly listByProject: SessionsApiPort['listByProject'] = projectId => this.deps.sessions.listByProject(projectId);
    readonly rename: SessionsApiPort['rename'] = (id, title) => this.deps.sessions.rename(id, title);
    // nm-style: keep-public — 界面/hook 的唯一出口（界面禁触运行时，守卫规则十三），不内联。
    // 撞名键转接（spec §14.9 核销清单）：登记条目叫 coreProviders，ChatAgentMeta.load 收 providers。
    readonly loadAgentMeta: SessionsApiPort['loadAgentMeta'] = (projectId, sessionId) => ChatAgentMeta.load({sessions: this.deps.sessions, agentRegistry: this.deps.agentRegistry, state: this.deps.state, providers: this.deps.coreProviders, providerModels: this.deps.providerModels}, projectId, sessionId);
    // nm-style: keep-public — 界面/hook 的唯一出口（界面禁触运行时，守卫规则十三），不内联。
    readonly writeComposerDraft: SessionsApiPort['writeComposerDraft'] = (sessionId, text, tokenRanges) => ChatComposerDraft.write(sessionId, text, this.deps.sessions, tokenRanges);
    // composer 草稿三薄委托（spec §7.2）：hook 不再经旧运行时 holder 拿 runtime.sessions，
    // 持久化句柄由 deps 注入，行为与错误通道逐字不变。
    // nm-style: keep-public — 界面/hook 的唯一出口（界面禁触运行时，守卫规则十三），不内联。
    readonly writeComposerState: SessionsApiPort['writeComposerState'] = (sessionId, draft) => ChatComposerDraft.writeState(sessionId, draft, this.deps.sessions);
    // nm-style: keep-public — 界面/hook 的唯一出口（界面禁触运行时，守卫规则十三），不内联。
    readonly clearComposerDraft: SessionsApiPort['clearComposerDraft'] = sessionId => ChatComposerDraft.clear(sessionId, this.deps.sessions);
    // nm-style: keep-public — 界面/hook 的唯一出口（界面禁触运行时，守卫规则十三），不内联。
    readonly hydrateComposerDraftFromDb: SessionsApiPort['hydrateComposerDraftFromDb'] = sessionId => ChatComposerDraft.hydrateFromDb(sessionId, this.deps.sessions);
    // getCurrentModelId / resolveModelDisplayLabel 两薄委托（spec §7.2：useChatTabScope 的
    // 模型可用性链不再直取 runtime.state / runtime.providers）：指针镜像与 providers 装配
    // 经 deps 注入，providers 转接同 loadAgentMeta 的撞名键口径（coreProviders → providers）。
    // nm-style: keep-public — 界面/hook 的唯一出口（界面禁触运行时，守卫规则十三），不内联。
    readonly getCurrentModelId: SessionsApiPort['getCurrentModelId'] = () => this.deps.state.getCurrentModelId();
    // nm-style: keep-public — 界面/hook 的唯一出口（界面禁触运行时，守卫规则十三），不内联。
    readonly resolveModelDisplayLabel: SessionsApiPort['resolveModelDisplayLabel'] = savedModelId => ModelDisplayLabel.resolve({providers: this.deps.coreProviders, providerModels: this.deps.providerModels}, savedModelId);
}
