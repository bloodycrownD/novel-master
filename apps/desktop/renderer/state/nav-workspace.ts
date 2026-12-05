/**
 * Chat rail nav view → explorer workspace panel root mapping.
 *
 * 统一路径模型（vfs-unified-path-rework）下面板不再有作用域枚举，每个面板
 * 绑定一个子树根绝对路径：projects 视图 = 全库真树根 `/`；会话视图 = 当前
 * 会话的工作区 `/projects/{pid}/sessions/{sid}/workplace`（未选会话为 null
 * = 空态）。session→project 模板别名映射已随五域模型退役（决定 A）。
 * 根路径与标题的映射已分别内联进 ShellNavProvider（useMemo 派生）与
 * ExplorerPane（标题分支），本模块只留 ChatRail 侧标题与视图枚举。
 *
 * @module state/nav-workspace
 */

import { coreT } from "@shared/logic/core-i18n";

export type NavViewId =
    | "projects"
    | "sessions"
    | "conversation"
    | "subagent-conversation";

export function railPaneNavTitle(viewId: NavViewId): string {
    if (viewId === "projects") return coreT({key: "ui.project.title"});
    if (viewId === "subagent-conversation") return coreT({key: "ui.nav.subagent_session_view"});
    return "—";
}
