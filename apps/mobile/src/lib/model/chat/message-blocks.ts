import { type StoredNovelMasterChatMessage } from '@novel-master/core/model/message';
import type {SkillToolRef} from '@novel-master/core/model/chat';

export interface ToolCallView {
    readonly toolUseId: string;
    readonly name: string;
    readonly input: Record<string, unknown>;
    readonly status: 'success' | 'error' | 'pending' | 'interrupted';
    readonly resultContent?: string;
    readonly summary?: string;
    /**
   * 子代理会话 id：`task` 工具成功时的原始输出带 subagentSessionId，
   * 这里从 result.value 读出来供工具卡片点击跳转子会话只读浏览（对称 vfsToolFilePath）。
   */
    readonly subagentSessionId?: string;
    /** 技能跳转三元组：`skill` 工具成功时从结果取（domain / projectId / name），供卡片点击跳技能详情。 */
    readonly skillRef?: SkillToolRef;
}

// nm-style: keep-public — 导出函数的返回类型（buildChatListItems / selectTailTranscriptRows），测试直接 import 命名；撤导出会让签名退回匿名类型并破坏测试编译。
export interface ChatListItem {
    readonly kind: 'message';
    readonly message: StoredNovelMasterChatMessage;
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
}
