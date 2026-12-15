-- VFS SQLite DDL statements (idempotent).
-- 统一路径形态：vfs_entry 只存一棵全局树，表内 path 就是用户与智能体看到的绝对路径
-- （/projects/{pid}/sessions/{sid}/workplace/…），全局唯一即主键约束；scope_key 五域
-- 列与死列 content 随统一路径重做退役。存量五域库由 vfs-unified-path-v1 迁移体重建表搬行。
--
-- 三条服务索引不进 canonical DDL（idx_vfs_entry_parent、idx_vfs_revision_path、
-- idx_vfs_entry_content_hash）：老库走慢路径时 DDL 阶段 parent_path 与 vfs_revision.path
-- 两列尚不存在，建索引会以「no such column」炸掉整个事务（idx_chat_session_parent 同款
-- 教训）。落点 = 迁移体在重建表后立即创建 + bootstrap align 之后收口点幂等创建，两个
-- 入口都先于任何依赖这些索引的语句且互相幂等。

CREATE TABLE IF NOT EXISTS vfs_entry (
  entry_id INTEGER PRIMARY KEY AUTOINCREMENT,   -- 内部行号，迁移后仅仓储层内部使用，不再被检查点/历史引用
  path TEXT NOT NULL UNIQUE,                    -- 全局唯一，就是对外路径
  parent_path TEXT NOT NULL DEFAULT '',         -- 父目录绝对路径 = dirname(path)；唯一特例：根行(/)自身 parent_path 为空串（与 DEFAULT 一致）。
                                                -- 第一层行的 parent_path = '/'（如 /meta → '/'）；根层列目录谓词 = WHERE parent_path = '/'（根行自身不出现在任何列目录结果里）
  entry_kind TEXT NOT NULL DEFAULT 'file' CHECK (entry_kind IN ('file','directory')),
  content_hash TEXT,                            -- 目录行恒为 NULL；文件行在当前版本为删除墓碑时为 NULL（已删状态），其余恒非 NULL
  head_version INTEGER NOT NULL DEFAULT 0,      -- 当前版本号（全局版本）；0 表示该文件行尚无任何版本
  mtime_ms INTEGER NOT NULL,
  rule_json TEXT NULL                           -- 工作区规则（目录：启用/排序/取头取尾/填充方式；文件：纳入方式）。是条目上的附加信息：文件树管理器只原样存取，内容归规则管理器解释。NULL = 没设过，按默认行为走；默认值不落库
);
