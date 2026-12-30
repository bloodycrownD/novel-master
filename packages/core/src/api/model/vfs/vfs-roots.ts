/**
 * 「编号 ↔ 路径」的唯一来源：业务根合成与路径归属反推。
 *
 * 两端不许按内部目录约定自拼根路径（`/projects/{pid}/workplace/…` 是存储层
 * 细节），一律经本模块按项目编号 / 会话编号取根；反推（路径属于哪个会话 /
 * 项目、相对哪个根展示）也以这里为唯一判据。路径原语（join / relative /
 * dirname）在 `@novel-master/core/common` 的 `Path`。
 *
 * nm-style: keep-public — 根路径是跨端契约（两端经 IPC / runtime 透传），成员只增不改；
 * 同一主题的派生函数收在一个对象下按名取用，不拆成散装导出。
 *
 * @module domain/component/vfs/vfs-roots
 */

import type { SessionScope } from "@/api/model/session/session-scope.js";
import { assert } from "@/api/common/util/assert.js";
import { Path } from "@/api/common/util/path.js";

/** 两域技能的逻辑根前缀（全局域技能根；项目域由 {@link VfsRoots.skillRoot} 派生）。 */
export const SKILLS_ROOT = "/meta/skills";

/** 受控根 + 受控段的派生：失败属编程错误（编号不含路径段），走断言通道。 */
const joinRoot = (base: string, ...segments: string[]): string => {
    const joined = Path.join(base, ...segments);
    assert(joined.ok, `[invariant] VfsRoots derive failed: ${base} + ${segments.join("/")}`);
    return joined.value;
};

/** 「等于 root 或在 root 之下」时的相对路径；root 自身返回 null（调用方回退显示文件名）。 */
const relativeUnderOrNull = (path: string, root: string): string | null => {
    if (path === root) {
        return null;
    }
    const relative = Path.relative(root, path);
    // hasPrefix 已保证在 root 之下，Err 不可达；仍按 null 保守回退。
    return relative.ok ? relative.value : null;
};

export const VfsRoots = {
    /** 全局元数据根（全局技能、全局 agent 定义住这里）。 */
    globalMeta: (): string => "/meta",

    /** 全局工作区根。 */
    globalWorkplace: (): string => "/workplace",

    /** 两域技能根：global `/meta/skills`，project `/projects/{pid}/meta/skills`。 */
    skillRoot: (domain: "global" | "project", projectId?: string): string => domain === "global" ? SKILLS_ROOT : joinRoot(VfsRoots.projectMeta(projectId ?? ""), "skills"),

    /** 两域 agent 定义根：global `/meta/agents`，project `/projects/{pid}/meta/agents`。 */
    agentRoot: (layer: "global" | "project", projectId?: string): string => layer === "global" ? joinRoot(VfsRoots.globalMeta(), "agents") : joinRoot(VfsRoots.projectMeta(projectId ?? ""), "agents"),

    /** 项目根。 */
    projectRoot: (projectId: string): string => `/projects/${projectId}`,

    /** 项目元数据根。 */
    projectMeta: (projectId: string): string => joinRoot(VfsRoots.projectRoot(projectId), "meta"),

    /** 项目工作区根。 */
    projectWorkplace: (projectId: string): string => joinRoot(VfsRoots.projectRoot(projectId), "workplace"),

    /** 项目的会话目录（结构层，不是业务根）。 */
    projectSessionsDir: (projectId: string): string => joinRoot(VfsRoots.projectRoot(projectId), "sessions"),

    /** 项目的三级同构目录：项目根 + meta / workplace / sessions 三个子层，父在子前。建项目与复制都靠它把目录行一次建齐。 */
    projectDirs: (projectId: string): string[] => [VfsRoots.projectRoot(projectId), VfsRoots.projectMeta(projectId), VfsRoots.projectWorkplace(projectId), VfsRoots.projectSessionsDir(projectId)],

    /** 会话根。 */
    sessionRoot: (projectId: string, sessionId: string): string => joinRoot(VfsRoots.projectSessionsDir(projectId), sessionId),

    /** 会话元数据根。 */
    sessionMeta: (projectId: string, sessionId: string): string => joinRoot(VfsRoots.sessionRoot(projectId, sessionId), "meta"),

    /** 会话工作区根。 */
    sessionWorkplace: (projectId: string, sessionId: string): string => joinRoot(VfsRoots.sessionRoot(projectId, sessionId), "workplace"),

    /** 会话可见的绝对路径前缀集合：本会话子树（含 meta 与 workplace）+ 项目与全局的 meta / workplace。 */
    sessionAllowedPaths: (projectId: string, sessionId: string): readonly string[] => [VfsRoots.sessionRoot(projectId, sessionId), VfsRoots.projectMeta(projectId), VfsRoots.projectWorkplace(projectId), VfsRoots.globalMeta(), VfsRoots.globalWorkplace()],

    /**
   * 路径 → 会话上下文：等于会话根或在会话根 `/<…>` 之下才返回（段边界比对，
   * `/projects/p/sessions/s2` 不是会话 `s` 的子路径）；否则 null。
   */
    sessionContextOfPath(path: string): SessionScope | null {
        const m = path.match(/^\/projects\/([^/]+)\/sessions\/([^/]+)(\/|$)/);
        return m == null ? null : { projectId: m[1]!, sessionId: m[2]! };
    },

    /** 路径 → 项目编号：等于项目根或在项目根之下时返回编号，否则 null。 */
    projectIdOfPath(path: string): string | null {
        const m = path.match(/^\/projects\/([^/]+)(\/|$)/);
        return m == null ? null : m[1]!;
    },

    /**
   * 路径 → 相对归属根的展示路径：按会话工作区 → 项目工作区 → 技能目录（两域）
   * → 全局工作区的顺序判归属；都不属于（含会话 / 项目元数据与任何根自身）返回
   * null，调用方退回显示文件名。
   */
    relativeToOwningRoot(path: string): string | null {
        const resolved = Path.normalize(path);
        if (!resolved.ok) return null;
        const p = resolved.value;
        const session = VfsRoots.sessionContextOfPath(p);
        if (session != null) {
            const sw = VfsRoots.sessionWorkplace(session.projectId, session.sessionId);
            return Path.hasPrefix(p, sw) ? relativeUnderOrNull(p, sw) : null;
        }
        // 项目技能根住在项目 meta 下，要先于「项目侧不属任何根」的兜底判定。
        const projectSkills = /^\/projects\/([^/]+)\/meta\/skills(\/|$)/.exec(p);
        if (projectSkills != null) {
            return relativeUnderOrNull(p, VfsRoots.skillRoot("project", projectSkills[1]!));
        }
        const project = VfsRoots.projectIdOfPath(p);
        if (project != null) {
            const pw = VfsRoots.projectWorkplace(project);
            return Path.hasPrefix(p, pw) ? relativeUnderOrNull(p, pw) : null;
        }
        if (Path.hasPrefix(p, VfsRoots.skillRoot("global"))) {
            return relativeUnderOrNull(p, VfsRoots.skillRoot("global"));
        }
        if (Path.hasPrefix(p, VfsRoots.globalWorkplace())) {
            return relativeUnderOrNull(p, VfsRoots.globalWorkplace());
        }
        return null;
    },

    /**
     * 改名后目录规则的迁移根：`oldPath` 等于某个业务根或在它之下 → 返回该业务根；
     * nm-style: keep-public — 根路径契约成员（与 relativeToOwningRoot 同为「路径 → 归属根」反推面）。

   * 六个业务根都不命中（含 `/projects`、`/projects/{pid}`、`/projects/{pid}/sessions`
   * 这些结构目录）→ 返回全树根 `/`。段边界比对：`/projects/p/workplacex` 这类
   * 同前缀兄弟路径落兜底 `/`（有意收紧，renameRules 是纯前缀改写、无可见差异）。
   */
    remapRuleRootAfterRename(oldPath: string): string {
        const resolved = Path.normalize(oldPath);
        const p = resolved.ok ? resolved.value : oldPath;
        const session = VfsRoots.sessionContextOfPath(p);
        if (session != null) {
            const workplace = VfsRoots.sessionWorkplace(session.projectId, session.sessionId);
            if (Path.hasPrefix(p, workplace)) return workplace;
            const meta = VfsRoots.sessionMeta(session.projectId, session.sessionId);
            if (Path.hasPrefix(p, meta)) return meta;
            return "/";
        }
        const project = VfsRoots.projectIdOfPath(p);
        if (project != null) {
            const workplace = VfsRoots.projectWorkplace(project);
            if (Path.hasPrefix(p, workplace)) return workplace;
            const meta = VfsRoots.projectMeta(project);
            if (Path.hasPrefix(p, meta)) return meta;
            return "/";
        }
        if (Path.hasPrefix(p, VfsRoots.globalWorkplace())) return VfsRoots.globalWorkplace();
        if (Path.hasPrefix(p, VfsRoots.globalMeta())) return VfsRoots.globalMeta();
        return "/";
    },
} as const;
