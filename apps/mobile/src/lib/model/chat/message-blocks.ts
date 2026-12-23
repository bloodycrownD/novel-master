import { type ChatMessageData, type ToolResultBlock } from '@novel-master/core/model/message';
import type { SkillToolRef } from '@novel-master/core/model/message';

export interface ToolCallView {
    readonly toolUseId: string;
    readonly name: string;
    readonly input: Record<string, unknown>;
    readonly status: 'success' | 'error' | 'pending' | 'interrupted';
    readonly resultContent?: string;
    readonly summary?: string;
    /**
   * 子代理会话 id：`task` 工具产生的 tool_result 会带上 meta.subagentSessionId，
   * 这里从 result.meta 读出来供工具卡片点击跳转子会话只读浏览（对称 vfsToolFilePath）。
   */
    readonly subagentSessionId?: string;
    /**
   * skill 跳转三元组：read 由 tool_result meta 透传（实际命中域在结果侧）；
   * write/edit 从 tool_use 输入解析（见 skillToolRef）。
   */
    readonly skillRef?: SkillToolRef;
}

// nm-style: keep-public — 导出函数的返回类型（buildChatListItems / selectTailTranscriptRows），测试直接 import 命名；撤导出会让签名退回匿名类型并破坏测试编译。
export interface ChatListItem {
    readonly kind: 'message';
    readonly message: ChatMessageData;
    readonly textParts: readonly string[];
    /** Model reasoning (`thinking` blocks); shown separately from reply text. */
    readonly thinkingParts: readonly string[];
    /** 有 tool_use 即渲染（无 result 时 runUiStopped 优先 error，否则 agentRunning + isTurnToolExecuting 决定 pending / error）。 */
    readonly tools: readonly ToolCallView[];
}

// nm-style: keep-public — 四个导出函数的参数类型（buildChatListItems / selectTailTranscriptRows / buildTranscriptRows / buildTranscriptRowsWithContext），测试直接 import 命名。
export interface BuildChatListItemsOptions {
    readonly agentRunning?: boolean;
    /** true 当 uiRunning=false（Composer 已停）；与 agentRunning 正交 */
    readonly runUiStopped?: boolean;
    /**
   * pending task 工具的子会话映射：title → childSessionId（执行中即可点击进入）。
   * 命中优先读 task 的 `input.sessionId`（复用场景下唯一可靠来源），title 仅作回退。
   */
    readonly pendingSubagentSessions?: ReadonlyMap<string, string>;
    /**
   * tool_result 成败判定注入（chat 服务行 resolveOk 成员的直传）：message-blocks
   * 收敛纯展示（T-U1：logic 层不经 Container），备行方经 chat 服务行解析后传入。
   */
    readonly resolveOk?: (block: ToolResultBlock) => boolean;
}
