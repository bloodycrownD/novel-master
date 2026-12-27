-- vfs_entry schema
--
-- 文件夹与文件统一成同一张表，路径（逻辑路径，全库唯一）即身份。
-- head_version 是该路径当前生效版本号：新写入为 UUID 字符串，老数据保留原整数，
-- 无版本的文件 / 目录为 NULL（不再用 0 作哨兵）。无类型约束以同时容纳存量整数与新字符串。
-- 三条服务索引（idx_vfs_entry_parent、idx_vfs_revision_path、idx_vfs_entry_content_hash）
-- 不进 canonical DDL：落点 = 迁移体重建表后立即创建 + bootstrap align 之后收口点幂等创建
--（老库慢路径 DDL 阶段 parent_path / vfs_revision.path 尚不存在，建索引会以 no such column 炸事务）。
-- 外键与业务校验留在应用层：SQLite 外键默认关闭，且软删/迁移需要可控顺序。

CREATE TABLE IF NOT EXISTS vfs_entry (
  entry_id INTEGER PRIMARY KEY AUTOINCREMENT,  -- 内部自增 ID，仅用于行身份，不对外暴露
  path TEXT NOT NULL UNIQUE,                   -- 逻辑路径（全局唯一）；真实磁盘不按此路径落文件
  parent_path TEXT NOT NULL DEFAULT '',        -- 父目录逻辑路径（「/」的父路径为 ''）
  entry_kind TEXT NOT NULL DEFAULT 'file' CHECK (entry_kind IN ('file', 'directory')),
  content_hash TEXT,                           -- 文件内容 hash（null = 无内容/目录）
  head_version,                                -- 当前版本号（UUID 字符串或存量整数；NULL = 尚无版本）
  mtime_ms INTEGER NOT NULL,                   -- 最近修改时间（epoch ms）
  rule_json TEXT NULL                          -- 目录/文件规则（JSON 文本；NULL = 无规则）
);
