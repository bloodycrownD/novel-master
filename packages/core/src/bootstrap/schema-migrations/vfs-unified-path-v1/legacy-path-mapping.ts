/**
 * `vfs-unified-path-v1` 的分域路径映射与 parent_path 纯函数。
 *
 * **桥接口径（spec §6.1 步骤 2，2026-12-05 实测确认）**：旧表 `vfs_entry.path` 存的是
 * **域内逻辑路径**（session 域 `/大纲.md`、project 域 `/故事`、project-meta 域 `/meta/skills`
 * ——不含 pid 段、域内根行为空串；两 meta 域自带 `/meta` 段），因此映射**按 `scope_key`
 * 解析域后拼目标绝对路径实现，不做表内字符串前缀替换**——否则 project-meta 的
 * `/meta/skills` 会与 global-meta 的同名行撞新表 `UNIQUE(path)`（真机库 `/meta` 跨 3 域共存）。
 *
 * @module bootstrap/schema-migrations/vfs-unified-path-v1/legacy-path-mapping
 */

/**
 * 分域映射规则（`{pid}` / `{sid}` 从 scope_key 解析，`x` 为表内域内路径）：
 * - global 域 `/x` → `/workplace/x`（根行 `''` → `/workplace`）；
 * - global-meta 域 `/meta[/x]` → 原样（表内已自带 /meta 段、即目标形态）；
 * - project 域 `/x` → `/projects/{pid}/workplace/x`；
 * - project-meta 域 `/meta[/x]` → `/projects/{pid}/meta[/x]`（**前拼项目段，不是原样**）；
 * - session 域 `/x` → `/projects/{pid}/sessions/{sid}/workplace/x`（含 `/tmp` → workplace/tmp）。
 */
export const LegacyPathMapping = {
    map(scopeKey: string, domainPath: string): string {
        const suffix = domainPath === "" || domainPath === "/" ? "" : domainPath;
        if (scopeKey === "global") return `/workplace${suffix}`;
        if (scopeKey === "global:meta") return suffix === "" ? "/meta" : domainPath;
        const projectMeta = scopeKey.match(/^project:([^:]+):meta$/);
        if (projectMeta) return `/projects/${projectMeta[1]!}${domainPath}`;
        const project = scopeKey.match(/^project:([^:]+)$/);
        if (project) return `/projects/${project[1]!}/workplace${suffix}`;
        const session = scopeKey.match(/^session:([^:]+):([^:]+)$/);
        if (session) return `/projects/${session[1]!}/sessions/${session[2]!}/workplace${suffix}`;
        // nm-throw: keep — 迁移 fail-fast 契约：未知 scope_key 形态不可解释，抛错回滚停在旧状态（spec §6.1）。
        throw new Error(`[vfs-unified-path-v1] 不可识别的 scope_key: ${scopeKey}（path=${domainPath}）`);
    },

    /** 绝对路径的父目录：根行 `/` 折叠为空串，第一层行为 `/`（§3.1 DDL 口径）。 */
    parent(abs: string): string {
        if (abs === "/") return "";
        const cut = abs.lastIndexOf("/");
        return cut <= 0 ? "/" : abs.slice(0, cut);
    },

    /** driver 差异兜底：better-sqlite3 给 Buffer（Uint8Array 子类），op-sqlite 可能给数组。 */
    toBytes(value: unknown): Uint8Array {
        if (value instanceof Uint8Array) return value;
        if (Array.isArray(value)) return new Uint8Array(value as unknown as number[]);
        // nm-throw: keep — 两驱动已知形态（Uint8Array/数组）之外的不可能形态防御兜底，抛错回滚（spec §6.1）。
        throw new Error("[vfs-unified-path-v1] blob bytes 的 driver 返回类型不可识别");
    },
} as const;
