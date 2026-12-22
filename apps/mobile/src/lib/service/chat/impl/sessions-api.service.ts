/**
 * 会话侧 namespace 直引面的实现（SessionsApi 类，登记行 chatSessionsApi）：
 * 屏幕经登记表取件 `Container.get('chatSessionsApi')`，不直接持有 runtime。
 * 方法行为、返回值与错误通道逐字不变；端口见 `../port/sessions-api.port.ts`。
 */
import {AppError, Result} from '@novel-master/core/common';
import {Container} from '@/lib/container';
import {CoreServices} from '@novel-master/core/registry';
import {ChatComposerDraft} from '@/lib/logic/chat/composer-draft';
import {ChatAgentMeta} from '../../../logic/chat/chat-agent-meta';
import {ModelDisplayLabel} from '@/lib/logic/providers/model-display-label';
import type {SessionsApi as SessionsApiPort} from '../port/sessions-api.port';

// nm-style: keep-public — 界面/hook 的唯一出口薄门面（跨层唯一入口，§4.1），不按单行转手删除
export class SessionsApi implements SessionsApiPort {
    // 依赖全部取值属性（sessions/state/sessionService/coreProviders/models 条目）：调用时才查登记表。
    private get sessions() {
        return Container.get('sessions');
    }
    private get state() {
        return Container.get('state');
    }
    private get sessionService() {
        return Container.get('sessionService');
    }
    private get coreProviders() {
        return Container.get('coreProviders');
    }
    private get models() {
        return Container.get('models');
    }

    readonly get: SessionsApiPort['get'] = async id => {
        const found = await this.sessions.queryById(id);
        if (!found.ok) return Result.err(found.error);
        if (found.value == null) return Result.err(new AppError('CHAT_NOT_FOUND', {detail: `session not found: ${id}`, kind: 'session', id}));
        return Result.ok(found.value);
    };
    readonly listByProject: SessionsApiPort['listByProject'] = projectId => this.sessions.queryByParams({projectId, parentSessionId: null});
    readonly rename: SessionsApiPort['rename'] = (id, title) => this.sessions.updateByParams({id, title});
    // nm-style: keep-public — 界面/hook 的唯一出口（界面禁触运行时，守卫规则十三），不内联。
    // 会话当前智能体/模型标签由 ChatAgentMeta 在应用层拼：查会话，再查智能体、模型、服务商。
    readonly loadAgentMeta: SessionsApiPort['loadAgentMeta'] = (projectId, sessionId) => ChatAgentMeta.load({sessionService: this.sessionService, agents: CoreServices.get('agentService'), models: this.models, providers: this.coreProviders}, projectId, sessionId);
    // nm-style: keep-public — 界面/hook 的唯一出口（界面禁触运行时，守卫规则十三），不内联。
    readonly writeComposerDraft: SessionsApiPort['writeComposerDraft'] = (sessionId, text, tokenRanges) => ChatComposerDraft.write(sessionId, text, this.sessions, tokenRanges);
    // composer 草稿三薄委托（spec §7.2）：hook 不再经旧运行时 holder 拿 runtime.sessions，
    // 持久化句柄经取值属性取，行为与错误通道逐字不变。
    // nm-style: keep-public — 界面/hook 的唯一出口（界面禁触运行时，守卫规则十三），不内联。
    readonly writeComposerState: SessionsApiPort['writeComposerState'] = (sessionId, draft) => ChatComposerDraft.writeState(sessionId, draft, this.sessions);
    // nm-style: keep-public — 界面/hook 的唯一出口（界面禁触运行时，守卫规则十三），不内联。
    readonly clearComposerDraft: SessionsApiPort['clearComposerDraft'] = sessionId => ChatComposerDraft.clear(sessionId, this.sessions);
    // nm-style: keep-public — 界面/hook 的唯一出口（界面禁触运行时，守卫规则十三），不内联。
    readonly hydrateComposerDraftFromDb: SessionsApiPort['hydrateComposerDraftFromDb'] = sessionId => ChatComposerDraft.hydrateFromDb(sessionId, this.sessions);
    // getCurrentModelId / resolveModelDisplayLabel 两薄委托（spec §7.2：useChatTabScope 的
    // 模型可用性链不再直取 runtime.state / runtime.providers）：指针镜像与 providers 装配
    // 经取值属性取，providers 转接同 loadAgentMeta 的撞名键口径（coreProviders → providers）。
    // nm-style: keep-public — 界面/hook 的唯一出口（界面禁触运行时，守卫规则十三），不内联。
    readonly getCurrentModelId: SessionsApiPort['getCurrentModelId'] = () => this.state.getCurrentModelId();
    // nm-style: keep-public — 界面/hook 的唯一出口（界面禁触运行时，守卫规则十三），不内联。
    readonly resolveModelDisplayLabel: SessionsApiPort['resolveModelDisplayLabel'] = savedModelId => ModelDisplayLabel.resolve({providers: this.coreProviders, models: this.models}, savedModelId);
}
