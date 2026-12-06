-- 技能注册表 DDL。
-- 唯一键 = (scope_key, skill_name)：范围 + 技能名（目录名）即技能身份，不引入另行生成的 id。
-- scope_key 值域：'global'（全局域，R5）与 'project:{pid}'（项目域；不随 VFS 路径改写）。
-- skill_name 存技能目录名（= SKILL.md front matter 的 name，两者不一致时条目按目录名
-- 保留并标 invalid，见 skills.service.ts 的 name_dir_mismatch 分支——键必须跟目录名走，
-- 否则无效技能在表里没有行，行尾开关失去数据锚点）。
-- 本表只存是否启用（enabled，1=启用/0=关闭；无行 = 启用）。有效/无效与展示名/描述/路径
-- 等列表元数据不入表，一律在每次 listSkills 扫描时实时读 SKILL.md 现算。

CREATE TABLE IF NOT EXISTS skill_register (
    scope_key TEXT NOT NULL,
    skill_name TEXT NOT NULL,
    enabled INTEGER NOT NULL,
    PRIMARY KEY (scope_key, skill_name)
  );
