/**
 * 提示词编排宿主行：会话读口的依赖挂载已随 PromptUsageManager 收窄退役
 * （core-rows promptOrchestration 行注），行体只剩 new，桌面组装根取行只触构造。
 *
 * @module service/prompt/impl/prompt-orchestration
 */

export class PromptOrchestration {
    /** 行值对外形状：桌面组装根取行只触构造，不读成员。 */
    readonly mounted = true as const;
}
