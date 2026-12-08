/**
 * 会话智能体的 VFS 可见范围生成（spec §3.3「allowedPaths 按节点位置生成」）。
 *
 * 原则（PRD 已决）：叶子节点之间互相不可见，但都看得见父节点——本会话整棵
 * 子树 + 上级项目与全局的两个子目录；不能放行 `/projects/{pid}` 整段，否则
 * 兄弟会话全部漏进可见范围。
 *
 * 产出的前缀集合有两道消费闸（spec §3.3）：`FilteringVfsService` 按它过滤
 * ctx.vfs（主闸），`ToolPathPolicy` 拿它做 tool input 路径二次校验（第二道）。
 *
 * @module domain/component/vfs/agent-allowed-paths
 */

import { VfsRoots } from "@/api/model/vfs/vfs-roots.js";

export const AgentAllowedPaths = {
    /**
     * 会话（或沿用该会话范围的子代理）可见的绝对路径前缀集合：
     * 本会话整个子树（含其 meta 与 workplace）+ 所属项目与全局的两个子目录。
     */
    build(projectId: string, sessionId: string): readonly string[] {
        return [
            VfsRoots.sessionRoot(projectId, sessionId),
            VfsRoots.projectMeta(projectId),
            VfsRoots.projectWorkplace(projectId),
            VfsRoots.globalMeta(),
            VfsRoots.globalWorkplace(),
        ];
    },
} as const;
