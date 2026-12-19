/**
 * 提示词编排挂载：把会话提示词输入、会话、模型设置、消息与工作区模型指针挂到会话 token 用量管理器。
 *
 * @module service/prompt/impl/prompt-orchestration
 */

import { CoreContainer } from "@/api/registry/core-container.js";

export class PromptOrchestration {
    private get sessions() { return CoreContainer.get("sessionRuntimeService"); }
    private get messages() { return CoreContainer.get("messageRuntimeService"); }
    private get modelManager() { return CoreContainer.get("modelManager"); }
    private get persistentState() { return CoreContainer.get("persistentStateRepository"); }
    private get promptTokenUsage() { return CoreContainer.get("promptUsageManager"); }

    /** 行值对外形状：桌面组装根取行只触挂载，不读成员。 */
    readonly mounted = true as const;

    constructor() {
        const sessionPromptInput = CoreContainer.get("sessionPromptInputManager");
        this.promptTokenUsage.mountSessionDeps({
            sessionPromptInput: { build: (scope, definition, options) => sessionPromptInput.build(scope, definition, options) },
            sessions: { getSessionAgentConfig: (id) => this.sessions.getSessionAgentConfig(id) },
            models: {
                getTokenCounterMode: (savedModelId) => this.modelManager.queryTokenCounterModeById(savedModelId),
                getContextWindow: (savedModelId) => this.modelManager.queryContextWindowById(savedModelId),
            },
            messages: { listBySession: (sessionId) => this.messages.listBySession(sessionId) },
            workspaceModel: { getCurrentModelId: () => this.persistentState.getCurrentModelId() },
        });
    }
}
