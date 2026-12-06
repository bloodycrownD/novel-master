/**
 * 导入目标绝对路径 → 会话上下文的反推 + 六根白名单。
 *
 * 统一路径模型下 scope 维度删除（变更点 12），导入链的会话专属副作用（baseline
 * 补点、提示词缓存清理）改由 targetDir 路径前缀反推；规则补行按 targetDir 绝对
 * 路径直 upsert（变更点 35，无 scope 键）。本模块是这些副作用与导入目标校验的唯一判据。
 *
 * @module domain/component/vfs/import-target-context
 */

export const ImportTargetContext = {
    /**
   * 六个合法导入根（变更点 17 / §3.6）白名单判定：`/meta`、`/workplace`、
   * `/projects/{pid}/meta`、`/projects/{pid}/workplace`、
   * `/projects/{pid}/sessions/{sid}/meta`、`/projects/{pid}/sessions/{sid}/workplace`。
   * 匹配方式 = 等于根或以「根 + `/`」为前缀；缺省 `/`（整库导入）不合法，会被拒。
   */
    withinLegalImportRoot(path: string): boolean {
        if (path === "/meta" || path.startsWith("/meta/")) return true;
        if (path === "/workplace" || path.startsWith("/workplace/")) return true;
        if (/^\/projects\/([^/]+)\/sessions\/([^/]+)\/(meta|workplace)(\/|$)/.test(path)) return true;
        return /^\/projects\/([^/]+)\/(meta|workplace)(\/|$)/.test(path);
    },

    /** 仅 `/projects/{pid}/sessions/{sid}[\/…]` 命中；其余形态（全局 / 项目根）返回 null。 */
    sessionFromPath(path: string): { projectId: string; sessionId: string } | null {
        const m = path.match(/^\/projects\/([^/]+)\/sessions\/([^/]+)(\/|$)/);
        return m == null ? null : { projectId: m[1]!, sessionId: m[2]! };
    },
} as const;
