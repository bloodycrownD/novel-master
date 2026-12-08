/**
 * 会话侧 namespace 直引面的实现（RuntimeHolder 同参薄委托）：屏幕只调这里的
 * 方法，不直接持有 runtime。方法行为、返回值与错误通道逐字不变；端口见
 * `../port/sessions-api.port.ts`。不进 ServiceSet（评审新2：合入点守卫的
 * Services.get() 消费方双向 toEqual 不动）。
 */
import {RuntimeHolder} from '@/lib/service/runtime-holder';
import {ChatComposerDraft} from '@/lib/logic/chat/composer-draft';
import {ChatAgentMeta} from '../../../logic/chat/chat-agent-meta';
import type {SessionsApi as SessionsApiPort} from '../port/sessions-api.port';

/** 会话侧的 namespace 直引面：成员方法与调用方写法（`SessionsApi.get(...)` 等）不变。 */
export const SessionsApi: SessionsApiPort = {
    get: id => RuntimeHolder.get().sessions.get(id),
    listByProject: projectId => RuntimeHolder.get().sessions.listByProject(projectId),
    rename: (id, title) => RuntimeHolder.get().sessions.rename(id, title),
    // nm-style: keep-public — 界面/hook 的唯一出口（界面禁触 RuntimeHolder，守卫规则三），不内联。
    loadAgentMeta: (projectId, sessionId) => ChatAgentMeta.load(RuntimeHolder.get(), projectId, sessionId),
    // nm-style: keep-public — 界面/hook 的唯一出口（界面禁触 RuntimeHolder，守卫规则三），不内联。
    writeComposerDraft: (sessionId, text, tokenRanges) => ChatComposerDraft.write(sessionId, text, RuntimeHolder.get().sessions, tokenRanges),
};
