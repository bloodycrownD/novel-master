/**
 * Agent 定义文件路径派生：目录由 {@link VfsRoots.agentRoot} 派生，
 * 文件名（去 `.yaml`）就是身份 id。
 *
 * @module api/model/agent/agent-paths
 */

import { VfsRoots } from "@/api/model/vfs/vfs-roots.js";
import type { AgentLayer } from "./agent.js";

export const AgentPaths = {
    /** 文件绝对路径；非法 id（空 / 含斜杠）返回不命中任何真实条目的路径。 */
    file(layer: AgentLayer, projectId: string | null | undefined, id: string): string {
        const dir = VfsRoots.agentRoot(layer, projectId ?? undefined);
        return id.length === 0 || id.includes("/") ? `${dir}/<invalid>/${id}.yaml` : `${dir}/${id}.yaml`;
    },
} as const;
