---
date: 2026-12-21
topic: skills 管理器重写（设计讨论，未动手）
tags: [skills, 注册表, front-matter, 重写]
---

## user

（要求重新 `packages/core/src/internal/domain/manager/skills/skills.manager.ts`）想法：移除注册表概念（维护麻烦）；改用 SQLite 实时查询解析；在 `SKILL.md` 的 front matter 加 `status` 字段，`enable` 表示启用、`disable` 表示禁用，缺少字段默认启用；skill 自己封装 repo、不依赖 vfs（删除仍走 vfs）；技能是固定路径查询（比如 `/meta/skills` 下的所有 `SKILL.md`），返回 Skill DO 实体；然后再在这个基础上构建 skill manager（查询有效技能等）。问这个思路如何。

## assistant

- 现状核实：global 根 `/meta/skills`、project 根 `/projects/{pid}/meta/skills`（`VfsRoots.skillRoot`）。`skill_register (scope_key, skill_name, enabled)` 只在拨开关时写行、无行=启用；`listSkills` 走 `vfsManager.tree` + 逐技能 `read` 读 `SKILL.md` + 解析 + 读注册表关闭名单；`effectiveSkills` 合并两域 + 两份关闭名单。注册表还被 project 复制（`copyScopeRules`）、项目 purge（`removeScope`）、rename/move、`skill-register-gc` 孤儿清理、`db-maintenance` 链引用；历史有 `skill-register-v1` 迁移。
- 赞同方向：去注册表后 rename/move/copy 都不需要同步开关行，禁用状态随文件走；技能只读可用 VFS 仓储批量查（`queryByPrefix` + 按 contentHash 批量 `queryByHashes`，只取 `SKILL.md` 正文），由 skill 仓储/装配产出 `Skill` DO。
- 两处必须拍板：
  1. **对全局技能的「项目级禁用」是现有真实行为**：desktop `SessionSkillPanel` 固定 `domain: "project"` 写当前项目行（注释：只本项目禁用）；`EffectiveSkillsCalculator` 对 global 条目并查 projectDisabled；mobile `SkillPanelScreen` 同样传 `{projectId}`。状态写进全局 `SKILL.md` 后无法表达「仅本项目禁用」——要么接受语义变为按文件全局生效（UI 改传技能自身域），要么保留一张小的项目覆盖表（等于迷你注册表）。
  2. **启停要改 `SKILL.md` 就是 VFS 写**（版本、修订、mtime、缓存），不能绕开 VFS 直接写库；「skill 不依赖 vfs」应限定在只读查询侧（经 VFS 仓储取数），写/删/移仍走 `vfsManager`。
- 其他：front matter schema 是 strict，要加 `status`（建议值 `enabled` / `disabled`，缺省启用）；`SkillFrontMatterRewriter` 可加 status 字段（现已有按行替换、保留其余键）；内置 `agent-config` 的 seed 版本落后会无条件重写文件，可能冲掉手写的 `status`；切换开关会生成 VFS 版本记录；旧的 `skill_register` 禁用行迁不迁（按项目对全局技能的禁用行在文件状态里无法表达）；删表要加新迁移 DROP TABLE 并清生成 SQL 等。
- 没有动代码。

## user

拍了：① 全局技能的禁用就是全局禁用，不能按项目单独禁用；② 开关写文件走技能自己的 repo（再封装一下），不留版本历史；③ `status` 不是标准字段，不能强制校验（不认识的值不要判无效）；④ 先前写的 enable/disable 是口误；⑤ 旧注册表禁用记录不迁移；⑥ 种入内置技能不用保留已有 status；⑦ 无效技能没有开关。要求开发前先给 schema、表、服务、manager、repo 设计。

## assistant

- 设计回复：
  - 字段：`SKILL.md` front matter 可选 `status`；`status: disabled` 为禁用，缺省或其它任何值都按启用（不校验值，不判无效）；zod schema 加 `status: z.unknown().optional()`（否则 `.strict()` 会把带 status 的文件判无效）；解析结果加 `disabled`，rewriter 支持写 status。
  - 表：不新建；新增迁移 `skill-register-drop-v1` DROP TABLE `skill_register`；删 `skills.sql` / 生成 mapper / 注册表端口与实现 / `skill-register-gc` 以及 db-maintenance、purge-deleted、project copy 的注册表调用；历史 `skill-register-v1` 保留（老库已打标，新库自检 no-op）；数据不迁移。
  - 仓储：`SkillPort` / `SqliteSkillRepository`（`listByDomain`、`queryByLocation`、`writeEntrySource`），固定路径查 `/meta/skills`、`/projects/{pid}/meta/skills`：条目前缀查询 + 批量按 hash 取 `SKILL.md` 正文（复用 VFS 条目/内容仓储的解码），解析装配成 `Skill` DO；写开关只改 `SKILL.md`（content blob insert + 条目 contentHash/mtime 更新），不写 revision、不动 head_version → 无版本历史（`VfsManager.write` 本身也不记版本）。
  - 管理器：`listSkills`/`effectiveSkills` 走仓储与计算器（不再有 disabled 名单）；`setDisabled` 定位技能自身域的文件（全局技能一律 global），无效技能拒绝；delete/move/updateSkillInfo 去掉注册表同步；其余 VFS 写路径不变。
  - 服务签名不变，`setDisabled` 的 scope 语义改为技能自身所在域；两端会话面板要改为按 `skill.domain` 传 scope（Desktop `SessionSkillPanel` 固定 project、Mobile `SkillPanelScreen` 固定 `{projectId}` 都要改）。
- 没有动代码。
