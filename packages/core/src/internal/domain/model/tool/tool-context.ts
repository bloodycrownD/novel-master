/**
 * 内置工具的运行时上下文：每回合的运行信息只有会话一样（{@link ToolRunScope}）。静态服务（vfs、各 manager）
 * 不进上下文——工具是登记表托管的 manager，运行时自己从登记表取。
 *
 * @module domain/model/tool/tool-context
 */

import type { Session } from "@/api/model/session/session.js";
import { VfsRoots } from "@/api/model/vfs/vfs-roots.js";

/**
 * 工具的运行范围：这一步落在哪个会话上。工具准入名单不在这里：持有名单的是 AgentTurnManager，它在派发前校验。
 */
export class ToolRunScope {
    constructor(readonly session: Session) {}

    /**
     * 这个会话能访问的 VFS 路径前缀（全树绝对路径，如 `/projects/{pid}/meta`）：主会话是自己，子会话归父会话的工作区。
     * 范围由各工具入口自己校验，越界报 VFS_FORBIDDEN。
     */
    get allowedPaths(): readonly string[] {
        return VfsRoots.sessionAllowedPaths(this.session.projectId, this.session.parentSessionId ?? this.session.id);
    }
}

/** `curl` 工具的上下文：可用 `fetchFn` 换掉网络入口，缺省回落 `globalThis.fetch`。 */
export type CurlToolContext = ToolRunScope & { readonly fetchFn?: typeof globalThis.fetch };

/** `skill` 工具的上下文：只要运行范围，已引用过的技能名由工具按会话向提示词管理器取。 */
export type SkillToolContext = ToolRunScope;

/** `website` 工具的上下文：运行时只按站点 id 自己查配置，不需要额外装配。 */
export type WebsiteToolContext = ToolRunScope;
