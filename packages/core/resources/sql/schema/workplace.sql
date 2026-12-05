-- Workplace configuration table DDL.
-- 规则键随统一路径改形：目录规则以 dir_path（目录绝对路径）、文件规则以 path（文件
-- 绝对路径，真机库实测样例全为文件行）为主键；scope_key + logical_path 双键与两个
-- 与主键重复的冗余索引（idx_workplace_dir_scope / idx_workplace_file_scope）退役。
-- 存量库由 vfs-unified-path-v1 迁移体按 (scope_key, logical_path) → 绝对路径映射重建两表。

CREATE TABLE IF NOT EXISTS workplace_dir_rule (
    dir_path TEXT PRIMARY KEY,
    rule_enabled INTEGER NOT NULL DEFAULT 1 CHECK (rule_enabled IN (0, 1)),
    sort_field TEXT NOT NULL DEFAULT 'name' CHECK (sort_field IN ('name', 'created', 'updated', 'smart')),
    sort_order TEXT NOT NULL DEFAULT 'asc' CHECK (sort_order IN ('asc', 'desc')),
    head_count INTEGER NOT NULL DEFAULT 0 CHECK (head_count >= 0),
    tail_count INTEGER NOT NULL DEFAULT 1000 CHECK (tail_count >= 0),
    fill_policy TEXT NOT NULL DEFAULT 'header' CHECK (fill_policy IN ('hidden', 'filename', 'header', 'full'))
);

CREATE TABLE IF NOT EXISTS workplace_file_rule (
    path TEXT PRIMARY KEY,
    inclusion_mode TEXT NOT NULL DEFAULT 'auto' CHECK (inclusion_mode IN ('auto', 'show', 'hide'))
);
