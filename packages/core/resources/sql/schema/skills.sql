-- Skills 负清单表 DDL。
-- skill_name 列的值域语义随技能双名规范改为新 name（小写字母/数字/连字符 1~64，目录名
-- 同名）；存量中文技能名由 vfs-unified-path-v1 迁移体经「旧 name → 新随机 name」映射表
-- 改写（两域同名映射到同一个新 name，保住项目层覆盖合并）。表结构与列名不动；
-- idx_skill_disabled_scope 与 PK 前缀重复，从 canonical DDL 删除（存量库由迁移体显式
-- DROP——本表在迁移中不重建，冗余索引不会随表重建消失）。

CREATE TABLE IF NOT EXISTS skill_disabled_rule (
    -- 域键：当前约定为 project:{pid}，全局域预留
    scope_key TEXT NOT NULL,
    skill_name TEXT NOT NULL,
    PRIMARY KEY (scope_key, skill_name)
  );
