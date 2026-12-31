/**
 * Agent Prompt 三区布局模型（system + persist + dynamic）。
 *
 * @module domain/model/prompt/agent-prompt-layout
 */

/** persist 区文本块（user | assistant）。 */
export type PersistTextPromptBlock = {
    readonly name: string;
    readonly type: "text";
    readonly role: "user" | "assistant";
    readonly content: string;
};

/** dynamic 区文本块（允许宏；一律 once 语义，仅 step 0 注入）。 */
export type DynamicPromptBlock = {
    readonly name: string;
    readonly type: "text";
    readonly role: "user" | "assistant";
    readonly content: string;
};

/**
 * 编辑器/UI 用旧 worktree 块形状（域已无此 layout；读入 strip，写出 omit）。
 * @deprecated 使用 {@link AgentPromptLayout.workplace} 非空 string。
 */
type PersistWorktreePromptBlock = {
    readonly name: string;
    readonly type: "worktree";
    /** wire 缺省时视为 user。 */
    readonly role?: "user" | "assistant";
};

/** 编辑器 persist 块（含过渡态 worktree）；域 {@link AgentPromptLayout.persist} 仅 text。 */
export type EditorPersistPromptBlock = PersistTextPromptBlock | PersistWorktreePromptBlock;

/**
 * Agent Prompt 布局（本域现行形态）。
 * chat 为运行时槽位，不出现在配置中。
 */
export interface AgentPromptLayout {
    /** 可选单段 system；映射到 API `system` 字段。 */
    readonly system?: string;
    /**
     * 常驻工作区开关；缺省 = 关，开 = `true`。开启后每一步在可见消息之前注入一条 user 消息：
     * 当前工作区的文件树与内容（`<system-load name="workplace">` 包裹），不配助手确认语，直接接用户的下一条消息。
     */
    readonly workplace?: true;
    /**
   * 自定义附加信息（运行时注入 `<extra-info>` 纯文本块）；缺省 = 关；
   * 开 = trim 后非空 string（空则静默省略）。
   */
    readonly customAttach?: string;
    /** 持久区文本块（不含 worktree 块）。 */
    readonly persist: readonly PersistTextPromptBlock[];
    readonly dynamic: readonly DynamicPromptBlock[];
}
