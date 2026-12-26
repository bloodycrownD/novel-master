/**
 * 会话管理器对外的入参形状。
 *
 * @module domain/model/session/session
 */

import type { SessionAgentConfig } from "@/api/model/chat/session-agent-config.js";

/** 会话行查询条件：字段都可省略，传了才作为 WHERE 条件（真源在 model，仓储端口与 DTO 别名共用）。 */
export interface SessionQuery {
    readonly id?: string;
    readonly ids?: readonly string[];
    readonly projectId?: string;
    readonly projectIds?: readonly string[];
    /** null 只取顶层会话（parent_session_id IS NULL）；字符串取指定父会话的子会话；省略不筛。 */
    readonly parentSessionId?: string | null;
    /** true 只看已标记删除的行；false 只看未标记删除的行；省略全部。 */
    readonly deleted?: boolean;
}

/** 查询条件：管理器只列未删除的会话，`deleted` 不开放。 */
export type SessionQueryParams = Omit<SessionQuery, "deleted">;

/** 删除条件：要删的会话编号，连同它们下面的子会话一起标记。 */
export interface SessionDeleteParams {
    readonly ids: readonly string[];
}

/** 会话行的选择性更新：给了哪个字段就改哪个。 */
export interface SessionUpdateChanges {
    readonly id: string;
    readonly title?: string;
    /** 传 null 清空草稿。只改草稿不动更新时间，否则打个草稿会话就跳到列表最前。 */
    readonly composerDraftJson?: string | null;
    /** 整体覆盖智能体绑定；想清掉会话级的模型覆盖就不带 modelId。 */
    readonly agentConfig?: SessionAgentConfig;
}
