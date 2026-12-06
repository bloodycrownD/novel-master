# 技能注册表技术方案（skill_register 替代 skill_disabled_rule）

> 负责人需求 R1–R7 已拍板，本方案只负责忠实落地；执行者照第 4/7/10 章的清单与签名级变更编码即可。
> **基线声明（2026-12-07）**：分支 ui-tuning，工作区 HEAD `1c4c01109`。文中核心层与桌面端的行号是上一轮审查时核实过的（个别可能漂 1~3 行，以符号名定位为准）；mobile 的路径以执行时工作区为准（`screens/skills/`、`components/skills/`、`lib/service/skills/` 若在执行时已搬迁，import 路径以届时工作区为准，引用关系不变）。
> 硬约束：本方案不含任何 git 写操作、gradle / adb / Metro / 启动应用操作；执行者也一样。
> 编码风格依据 `.agents/skills/nm-code-style/SKILL.md`（已通读）；分层与生成物专区依据 `packages/core/ARCHITECTURE.md`。

---

## 0. R1–R7 落地对照总表

| 需求 | 落地要点 | 实现步骤 | 测试条目 |
|---|---|---|---|
| R1 退役 skill_disabled_rule，改一张技能注册表 | 新表 `skill_register` + 新仓储 `SkillRegisterRepository`；旧表 DDL/旧仓储/旧 mapper 物理删除 | §2、§4.1、§4.4、§10 | §12 T-R1-1/2/3 |
| R2 唯一标识 = 范围 + 技能名（目录名），不引入生成 id | PK `(scope_key, skill_name)`；skill_name 口径 = **目录名**（见 §2.2 论证） | §2.2 | §12 T-R2-1/2 |
| R3 只存唯一键/范围/enabled 三列，不存可从文件读出的字段 | 列集恰为三列（唯一键两列 + 是否启用）；展示名/描述/路径/有效无效一律实时读文件 | §2.1、§3 | §12 T-R3-1 |
| R4 列表实时读 VFS，一致性由现有扫描顺手维护，不另起同步 | listSkills 出口「diff 后写回」，稳态零写；扫描写回只插删行（插新行 enabled=1 / 删消失行），**绝不碰 enabled**；交错窗口靠候选存在性复核收口 | §5、§9 | §12 T-R4-1…8 |
| R5 全局范围开关；同名覆盖顺序不变 | scope_key 值域扩 `'global'`；setDisabled 扩 SkillListScope（project 域空 projectId 拒绝）；禁用判定按「范围 + 名」分走——关全局只关全局那份，项目同名副本不受影响（§6） | §4.2、§6 | §12 T-R5-1…6 |
| R6 启用状态随整库走，备份/云同步零改动 | 注册表是普通业务表，随整库文件被备份/云同步照常携带；不进 dump/scrub/restore 表集，备份链路零改动（拍板记录见 §15 第 2 条） | 零改动（原第 11 章废弃） | 零新增 |
| R7 老数据迁移：已关闭记录原样带入，不得重新打开 | SCHEMA_BOOT_VERSION 24→25 + `skill-register-v1` 迁移体：搬行（enabled=0）→ DROP 旧表，单事务可重入 | §10 | §12 T-R7-1…5 |

---

## 1. 现状（事实基线，行号均已回读核实）

### 1.1 表、DDL 与 SQL 生成链

- DDL 真源：`packages/core/resources/sql/schema/skills.sql:8-13`——`CREATE TABLE IF NOT EXISTS skill_disabled_rule (scope_key TEXT NOT NULL, skill_name TEXT NOT NULL, PRIMARY KEY (scope_key, skill_name))`，仅两列，无独立索引（`skills.sql:5-6` 注释：`idx_skill_disabled_scope` 与 PK 前缀重复，已从 canonical DDL 删除，存量库残留索引由迁移体显式 DROP，见 `vfs-unified-path-v1/migration-ddl.ts:133-135`）。`skills.sql:9` 注释明示 scope_key「当前约定为 project:{pid}，**全局域预留**」——R5 的扩展位是现成的。
- DML 真源：`packages/core/resources/sql/mapper/skill-disabled-rule.mapper.xml:15-59`，namespace=`skill_disabled_rule`，8 条语句 id：`listDisabledNames / upsert / remove / removeScope / removeAllScopesByName / renameByNameUpdate / renameByNameDelete / copyScopeRules`（renameByName 一方法两条语句）。
- 生成物：`packages/core/src/generated/sql/skills/skill_disabled_rule.mapper.generated.ts:8-49`（`SkillDisabledRuleSql` + 参数名清单）；建表语句生成进 `packages/core/src/generated/schema/schema.generated.ts:194` 的 `SKILLS_SCHEMA_STATEMENTS`，由 `novel-master-bootstrap.ts:204` 拼进全量 DDL。生成脚本 `packages/core/scripts/gen-sql-mapper.mjs`，落点登记在 `NAMESPACE_TARGETS`（`gen-sql-mapper.mjs:42` 起，`skill_disabled_rule: "generated/sql/skills"` 在 `:55`），`node scripts/gen-sql-mapper.mjs [--check]` 守生成一致。
- 仓储端口：`packages/core/src/domain/repo/skills/port/skill-disabled-rule.port.ts:8-40`，`SkillDisabledRuleRepository` 7 方法（`listDisabledNames`/`upsert`/`remove`/`removeScope`/`removeAllScopesByName`/`renameByName`/`copyScopeRules`）。实现：`packages/core/src/domain/repo/skills/impl/sqlite-skill-disabled-rule.repository.ts:14-56`。**端口与实现均未进 public barrel**（`packages/core/src/public/skills.ts` 全文已核，无 DisabledRule 符号；`test/package-exports/snapshots/public-skills-allowlist.json` 11 符号也不含）。

### 1.2 核心层生产代码使用方（全部）

| 位置 | 用法 |
|---|---|
| `service/skills/impl/skills.service.ts:36-37` | import impl + port；`:50` deps 注入位；`:123-125` getter 缺省 `new SqliteSkillDisabledRuleRepository(conn)` |
| `skills.service.ts:88-94` | `disabledScopeKeyOfProject`：scopeKey=`project:{pid}` 唯一构造点，注释明示「不得跟随 VFS 改写」 |
| `skills.service.ts:270-277` | `effectiveSkills`：`Promise.all` 两域 listSkills + `disabledRules.listDisabledNames(\`project:${projectId}\`)`（`:271`），交 `EffectiveSkills.compute` |
| `skills.service.ts:363-373` | `setDisabled(projectId, name, disabled)`：`upsert` / `remove`（disabled=true 落行、false 删行） |
| `skills.service.ts:375-412` | `deleteSkill` 事务内 `new SqliteSkillDisabledRuleRepository(tx)`（`:397`）：project 域 `remove`（`:402`）、global 域 `removeAllScopesByName`（`:404`，防孤儿） |
| `skills.service.ts:427-548` | `updateSkillInfo` 事务内 `renameByName`（`:487` 建仓储；`:532-538`：project 域迁单行、global 域 `renameByName(null, …)` 迁所有 scope）。`:529-531` 注释文档化了已知边界：global X 与 project P 的 X 并存且 (P,X) 被禁时改 global 名，(P,X) 行被一并迁走成孤儿——低频组合接受。**本方案原样继承该边界**（§8.1） |
| `domain/manager/chat/project-lifecycle.manager.ts:21,104` | 项目复制 D1：事务内 `copyScopeRules(\`project:{源}\`, \`project:{副本}\`)` |
| `domain/manager/maintenance/purge-deleted.manager.ts:26,150` | 项目物理清除：事务内 `removeScope(\`project:{pid}\`)` |
| `domain/component/effective-skills/effective-skills.ts:13-23,55-78` | 纯合并函数吃 `disabledNames` 集合（name 键）；不做 IO。`:58-59` 同名时 project 覆盖 global；`:63` 禁用按名判定；`:74` `effective = valid && !disabled` |
| `bootstrap/novel-master-bootstrap.ts:188,204` | `SCHEMA_BOOT_VERSION = 24`；`SKILLS_SCHEMA_STATEMENTS` 装配；v7 注释（`:73-75`）记录过「撞车库缺技能表靠重跑全量 DDL 补建」 |
| `bootstrap/schema-migrations/index.ts:49` | `SCHEMA_MIGRATIONS` 现仅一条 `VfsUnifiedPathV1` |
| `bootstrap/schema-migrations/vfs-unified-path-v1/index.ts:100-104` | 步骤 11 对本表「不重建、只 DROP 冗余索引」 |
| `bootstrap/schema-migrations/vfs-unified-path-v1/skill-renamer.ts:131-136` | 步骤 7 按改名映射 `UPDATE skill_disabled_rule SET skill_name=…`（经 `generated/migration/vfs_unified_path_migration.mapper.generated.ts:83` 的 `updateSkillDisabledName`）——**存量老库升级路径仍在用，旧表名不能从迁移体消失** |

不碰表但消费合并视图的链路（端口语义不变即零改动）：`service/agent/impl/run-agent-turn.service.ts:342-352`（`assembleSkillsToolContext` 调 `effectiveSkills`，`:348`）、主装配 `:938-941`、子装配 `:1358-1366`；`service/agent/impl/agent-runner.service.ts:156-162`（skillsIndex 取 `effective.filter(s => s.effective)` 快照）；`domain/manager/chat/attachment-hydrator.manager.ts:251-254`（hydrate 实例缓存一份 effective 快照）+ `:258` 附近 `EffectiveSkills.resolveRef`；`domain/manager/tool/skill-tool.manager.ts:114`（resolveRef 后 `readSkillFile`）；`domain/model/prompt/prompt-render-context.ts:44-46`（skillsIndex 段声明）。装配在 `bootstrap/skills/create-skills-service.ts`（`SkillsServiceFactory.create(conn)`，双端 runtime 都是惰性工厂、每次调用新建 service 实例共享同一 conn）。

### 1.3 桌面端使用方（全部）

- IPC handler：`apps/desktop/src/main/ipc/handlers/skills.ts` 八个——`list`（`:38-71`，映射 `SkillListItemDto`，**无 enabled**）、`effective`（`:73-92`）、`read`（`:94-109`）、`write`（`:111-119`）、`toggle`（`:121-129`，调 `setDisabled(req.projectId, …)`）、`remove`（`:131-139`）、`assertCreateName`（`:142-150`）、`updateInfo`（`:153-165`）。绑定在 `src/main/ipc/handler-registry.ts:235-242`。
- DTO 与通道：`shared/ipc-types.ts:184-191`（`nm:skills/*` 八通道）；`SkillListItemDto`（`:1708-1718`，有 valid/invalidReason 无 enabled）；`EffectiveSkillDto`（`:1721-1735`，有 disabled/valid/effective）；`SkillsToggleRequest`（`:1780-1784`，**必带 projectId，不支持全局域**）。
- renderer 注册：`renderer/ipc/invoke-registry.ts:337-344`（ipcSkills* 八个）。
- renderer 消费（逐文件）：`features/chat/ChatComposer.tsx:195`（ipcSkillsEffective 读）；`features/chat/SessionSkillPanel.tsx:39`（effective）+ `:64-69`（**桌面端唯一启停写入口** ipcSkillsToggle）；`features/skills/SkillPicker.tsx:36`（effective 读）；`features/settings/SkillsManageView.tsx:87-89`（ipcSkillsList global+每项目并行）、`:384`（ipcSkillsDelete）——管理页**没有启停 UI**（`:145-148` edit-info 菜单按 `valid` 置灰、`:260-261` 无效徽标）；`features/settings/SkillDetailView.tsx:88,110,190,226`（List/Read/Write）；`features/skills/NewSkillModal.tsx:139,149,191,206`（List/AssertCreateName/Write）；`features/skills/SkillInfoEditModal.tsx:86`（UpdateInfo）。
- 备份/云同步：`src/main/services/db-backup.service.ts:14`（import 根 barrel 的 `ProviderTableSnapshotIo`）、`:84`（exportToPath → core `DatabaseBackupExport.toPath`）、`:123` `replaceLiveDatabase`、`:157-162`（替换后开 restoreConn 调 `ProviderTableSnapshotIo.restore`）、`:215-236`（importFromPath：`:234` 先 `dump` 本机三表 → 替换文件 → restore）；`src/main/services/cloud-sync.service.ts:422-443`（云同步快照直调 DbBackupService 的 export/import）。

### 1.4 手机端使用方（全部）

- 出口服务 `lib/service/skills/skills.service.ts`：`service()` 惰性取 core `SkillService`（`service-factory.ts:36` 装配），页面零直引 core 表——apps 层 grep 全仓无 `skill_disabled_rule` / `SkillDisabledRule` 命中（仅 `apps/desktop/release/win-unpacked` 构建产物二进制有，无关）。
- 消费（逐文件）：`screens/skills/SkillPanelScreen.tsx:51`（effectiveSkills）、`:104`（**mobile 唯一启停写入口** `setDisabled(projectId, name, !next)`，乐观更新失败回滚）、`:148-153`（关闭/失效行点击不进详情）、`:154`（开关 `disabled={!item.valid}`）；`screens/skills/SkillsSettingsScreen.tsx:106,112`（**逐项目 listSkills 的 N+1**）、`:187`（deleteSkill）——行模型 `SkillRow` 无 disabled 字段（下游 `docs/Iterations/skill-list-interaction/spec.md` §2.1 同口径）；`screens/skills/SkillDetailScreen.tsx:114`（listSkills）；`screens/skills/SkillFormScreen.tsx:122,215`（listSkills）、`:232`（assertSkillNameNotReservedForCreate）、`:256,264`（writeSkillFile）、`:296`（updateSkillInfo）；`components/skills/SkillPicker.tsx:41,43`（effectiveSkills，无效过滤）；`lib/service/chat/prompt-preview.service.ts:42`（effectiveSkills 预算）。
- 排雷：`components/chat/*`、`lib/hooks/chat/*`、`web/composer-input/*` 与 `screens/mcp/*` 里的 `setDisabled` 是聊天输入框禁用态 / MCP 工具禁用态（bridge 消息），与技能无关，不要误改。
- 备份/云同步：`lib/service/storage/db-backup.service.ts:70-83`（exportToPath → core `DatabaseBackupExport.toPath`）、`:89` 起 importFromPath（`:112` `ProviderTableSnapshotIo.dump` → close → cp 替换 → `:141` `ProviderTableSnapshotIo.restore`）；`lib/service/cloud-sync/cloud-sync-coordinator.ts:190-196`（dbSync 快照路径直调 backup.exportToPath / importFromPath）。

### 1.5 测试与公开面使用方（全部）

| 文件 | 内容 |
|---|---|
| `packages/core/test/skills/skills.service.test.ts` | setDisabled/合并视图联动用例（`:244-267` 一带）；多处**直接 SQL 查表断言**：`:360`、`:583`、`:588`、`:714`、`:719`、`:751` |
| `packages/core/test/skills/effective-skills.test.ts` | 纯函数 `EffectiveSkills.compute` 直测，7 个用例直接构造入参，其中 `:59`、`:74` 传 `disabledNames`——入参换成两份名单后全部改写（§7.4 #37） |
| `packages/core/test/skills/project-copy-skills.test.ts:119` | copyScopeRules 复制语义查表断言 |
| `packages/core/test/skills/skill-relocate.test.ts:123` | 改名后负清单行跟随查表断言 |
| `packages/core/test/chat/chat.services.test.ts:14,509,528` | 项目 purge 造数（直接 import impl）与清零断言 |
| `packages/core/test/skills/skills-dual-name.test.ts:166` | T-SK3（`:162-178`）：`setDisabled("proj-x", "old-name", true)` 旧签名调用（新签名下编译必红）+ **改名后负清单跨域跟随**断言——§8.1 声明原样继承行为的回归锁 |
| `packages/core/test/bootstrap/skills-schema.test.ts`（全文件） | 锁旧表形态：表存在、冗余索引不建出、v6 撞车库补建、复合 PK UNIQUE 行为——换表后整体重写 |
| `packages/core/test/bootstrap/helpers/legacy-db-fixtures.ts:505-511,661` | 造 legacy 旧表 + 冗余索引 + 种入禁用行 `'翻译技能'`（迁移用例数据；迁移体还要读旧表，**这段夹具保持旧形态**） |
| `packages/core/test/bootstrap/vfs-unified-path-migration.test.ts:72,273,275` | `:72` 的 counts 表清单含 `skill_disabled_rule`（迁移后旧表 DROP，COUNT 会抛 `no such table`）；`:273,275` 断言旧表键值经映射改写、旧中文名键不存在——断言对象要挪到 `skill_register` |
| `packages/core/test/vfs-migration-verify.perf.ts:139` | 迁移前后全表导出比对含 `skill_disabled_rule` |
| `packages/core/test/package-exports/snapshots/public-skills-allowlist.json` | 11 符号，无 DisabledRule——只要新仓储不公开，快照零改动 |
| `packages/core/test/package-exports/snapshots/main-entry-allowlist.json:33` | `ProviderTableSnapshotIo` 在根入口公开面（本方案不动备份链路，该符号零改动） |

### 1.6 备份 / 云同步现状（背景事实）

- 备份导出 = WAL checkpoint → **整库文件拷贝** → 仅对导出副本 ATTACH 后 scrub 掉三张服务商表（`packages/core/src/domain/manager/provider/export-database-backup.manager.ts:43-56`）。scrub 清单只有 `llm_saved_model / llm_provider / sksp_secrets`（`packages/core/src/domain/repo/provider/provider-table-snapshot.ts:34`；表名清单 `provider-tables.ts:10-15`）。**没有按表排除同步的其它机制**——同一张 SQLite 表要么随库走，要么进这套 dump/scrub/restore。
- 备份导入 / 云同步 pull = **整库替换**：`close 连接 → 覆盖库文件 → 重新 open + restore + bootstrap`。两端流程同构：desktop `db-backup.service.ts:123-162`（替换前 `:234` dump 本机三表、替换后 `:157-162` restore）；mobile `db-backup.service.ts:89-143`（`:112` dump、`:141` restore）。dump/restore 走的是**本机内存快照**，不进备份文件。
- 因此：现状负清单行随整库走（push 上传、pull 被另一台设备覆盖）；注册表沿用同一现状——启用状态随整库走，dump/scrub/restore 表集保持三张服务商表不变（R6 拍板记录见 §15 第 2 条）。

### 1.7 与本方案相关的两条机制事实

- **listSkills 已经算出 valid**：`skills.service.ts:216-265` 逐技能读 SKILL.md 并 `SkillFrontMatter.parse`；无效三类：缺 SKILL.md（`:229-239` `error.skill.entry_file_missing`）、front matter name ≠ 目录名（`:244-254` `error.skill.name_dir_mismatch`，条目以**目录名**为身份保留）、schema 不过（front_matter_missing/unparsable/field_invalid）。技能根目录不存在（VFS_NOT_FOUND）返回空数组（`:187-189`）；每技能边界一次 `hooks.checkpoint()`（`:217-220`）。
- **VFS 直改绕过 SkillService**：文件浏览器直改 SKILL.md / 增删目录、LLM 工具直写（`agent-allowed-paths` 把 `/meta/skills` 与 projectMeta 放进 LLM 可写前缀）、ZIP 导入落盘走 `vfsIo.import`——这些路径只有等下一次 listSkills 才被看见。R4 的「扫描顺手维护注册表」与它们天然对齐（改动发生 → 下次扫描对账），不需要也不应该另起同步机制。

---

## 2. 新表结构（DDL）与替代理由

### 2.1 DDL

`packages/core/resources/sql/schema/skills.sql` 整文件改写（旧表 DDL 从 canonical 删除，理由见 §10.1 场景推演）：

```sql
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
```

配套：`packages/core/resources/sql/mapper/skill-register.mapper.xml` 新建（namespace `skill_register`，语句集见 §4.1）；`gen-sql-mapper.mjs` 的 `NAMESPACE_TARGETS` 把 `skill_disabled_rule: "generated/sql/skills"` 换成 `skill_register: "generated/sql/skills"`；跑 `node scripts/gen-sql-mapper.mjs` 重生成 `generated/schema/schema.generated.ts` 与 `generated/sql/skills/`；旧文件 `skill-disabled-rule.mapper.xml`、生成物 `skill_disabled_rule.mapper.generated.ts` 删除。

### 2.2 替代理由（R1/R2/R3 逐条对应）

- **R1**：旧表是「负清单」（行存在 = 禁用），表达不了「有效快照」与「全局域开关」，且负清单语义与下游要的「一次拿全 + 行尾开关」模型相反；换成一张正清单注册表，一行 = 一个范围内的一个技能身份。
- **R2**：`SkillDisabledRuleRepository` 的全部连带操作（renameByName / removeAllScopesByName / copyScopeRules）已经在按 `(scope_key, skill_name)` 主键工作，新表沿用同构主键即零信息损失；不引入任何生成 id——唯一键就是身份，负责人拍板原话「不引入另外生成的 id」。
- **skill_name 口径 = 目录名**：`skills.service.ts:244-254` 对 front matter name ≠ 目录名的技能仍按目录名保留条目（标 invalid），`deleteSkill`/`updateSkillInfo` 的迁移与删除也全部以目录名定位（`skills.service.ts:384,478-479`）。键若改用 front matter name，无效技能在注册表里就没有行，列表页「无效徽标 + 行尾开关」对这类技能失去 enabled 数据锚点。
- **R3**：列集恰为三列（唯一键两列 + 是否启用）。展示名/描述/路径可实时从 SKILL.md 读出（每次 listSkills 都读了），负责人原话「要是缓存麻烦你不如直接移除这些字段，使用内存缓存或者实时读取更简单好维护」——不存。
- **表不设 valid 列（拍板）**：列表页展示的 valid 来自实时扫描（`SkillListItem.valid`），注册表的 valid 列没有任何读方——按「不存可实时读出的字段」同一口径去掉，表只存是否启用；「迁移后存量行的 valid 初值」之问随之消失（搬行只插三列，见 §10.3）。

---

## 3. 数据语义（哪些列是真数据、谁在什么时机写、谁读）

| 列 | 真数据属性 | 写入方与时机 | 读方 |
|---|---|---|---|
| `scope_key` | 身份的一部分；`'global'` 或 `'project:{pid}'`，不随 VFS 路径改写（继承 `skills.service.ts:88-94` 注释口径） | 随行插入（扫描写回 / 迁移 / 项目复制） | 一切按范围读的查询 |
| `skill_name` | 身份的一部分；= 技能目录名。改名技能时由 rename 跟随 | 随行插入；`updateSkillInfo` 改名时迁移 | 同上 |
| `enabled` | **真数据**；用户开关。1=启用，0=关闭；**无行 = 启用**（默认启用口径与旧负清单「无行=启用」一致，迁移语义无缝） | 仅 `SkillService.setDisabled`（行尾开关）写入/修改；扫描写回插行恒 enabled=1、绝不碰既有行的它 | ① `effectiveSkills` 取两域 `enabled=0` 名单、按条目范围分走判定（§6）；② `listSkills` 出口拼 `SkillListItem.enabled`（只看本范围行） |

行的生命周期：扫描发现新技能 → 插行（enabled=1）；技能从该范围消失 → 删行；改名 → 行随 rename 迁移；删技能/删项目 → 连带删行；项目复制 → 行整域复制（enabled 随行带）；云同步/备份 → 零改动，本表随整库文件走（R6 拍板记录见 §15 第 2 条）。

---

## 4. 核心层接口的签名级变更

### 4.1 仓储：`SkillRegisterRepository` 替代 `SkillDisabledRuleRepository`

新端口 `packages/core/src/domain/repo/skills/port/skill-register.port.ts`（旧 port 文件删除）；新实现 `packages/core/src/domain/repo/skills/impl/sqlite-skill-register.repository.ts`（旧 impl 文件删除）。签名（全部一行式，遵循 nm-code-style §2）：

```ts
/** 注册表行（diff 与快照读取用）。 */
export interface SkillRegisterRow { readonly skillName: string; readonly enabled: boolean; }

export interface SkillRegisterRepository {
    /** 列某域全部行（扫描 diff 与 enabled 拼装用）。 */
    listScopeRows(scopeKey: string): Promise<SkillRegisterRow[]>;
    /** 列某域已关闭的技能名（enabled=0 行；effectiveSkills 用）。 */
    listDisabledNames(scopeKey: string): Promise<string[]>;
    /** 扫描写回：插一行扫描到的技能（enabled=1；已存在时无操作，保住既有 enabled）。 */
    insertScanRow(scopeKey: string, skillName: string): Promise<void>;
    /** 开关：落关闭/开启（行不存在时兜底插行，INSERT OR REPLACE）。 */
    setEnabled(scopeKey: string, skillName: string, enabled: boolean): Promise<void>;
    /** 删一行（deleteSkill project 域连带）。 */
    removeRow(scopeKey: string, skillName: string): Promise<void>;
    /** 清空某域全部行（项目删除）。 */
    removeScope(scopeKey: string): Promise<void>;
    /** 按技能名清所有域的行（删除 global 技能防孤儿；含 'global' 域自身）。 */
    removeAllScopesByName(skillName: string): Promise<void>;
    /** 改名迁移：scopeKey=null 迁所有域；UPDATE OR IGNORE + 清旧行（旧口径原样继承）。 */
    renameByName(scopeKey: string | null, from: string, to: string): Promise<void>;
    /** 整域复制（项目复制 D1；enabled 随行带）。 */
    copyScopeRules(fromScopeKey: string, toScopeKey: string): Promise<void>;
}
```

旧 7 方法 → 新方法的对应：`upsert(scopeKey, name)`（落禁用行）→ `setEnabled(scopeKey, name, false)`；`remove` → `removeRow`（deleteSkill 用）——注意 `setEnabled(…, true)` 在行存在时走 UPDATE enabled=1，与旧 `remove` 的「无行可删=保持无行」不同：开关路径必须允诺「开 = 表里这行明确 enabled=1」，两种状态（无行 / 有行 enabled=1）在所有读方（`listDisabledNames` 只看 enabled=0）下等价，无行为差异。`listDisabledNames`、`removeScope`、`removeAllScopesByName`、`renameByName`、`copyScopeRules` 语义同名保留。

mapper 语句集（`skill-register.mapper.xml`，全部经 `gen-sql-mapper.mjs` 生成）：`listScopeRows`（SELECT skill_name, enabled WHERE scope_key=? ORDER BY skill_name）、`listDisabledNames`（SELECT skill_name WHERE scope_key=? AND enabled=0 ORDER BY skill_name）、`insertScanRow`（INSERT OR IGNORE，enabled=1）、`setEnabledUpdate` + `setEnabledInsert`（两语句形态，镜像 `renameByNameUpdate/Delete` 先例：先 `UPDATE skill_register SET enabled=? WHERE scope_key=? AND skill_name=?`，再 `INSERT OR REPLACE INTO skill_register (scope_key, skill_name, enabled) VALUES (?,?,?)`——OR REPLACE 无条件执行即可，行存在时被整行替换为 enabled=目标值 的行，行不存在时兜底插行；表只有三列，无被替换掉的旁列）、`removeRow`、`removeScope`、`removeAllScopesByName`、`renameByNameUpdate`、`renameByNameDelete`、`copyScopeRules`（INSERT OR IGNORE SELECT，enabled 随行带）。模板能力 `<if test>` / `<foreach>` 均为 `SqlTemplateParser` 现成能力（`chat-project.mapper.xml:28` 的 foreach 先例）。

### 4.2 SkillService 端口（`service/skills/port/skills.port.ts`）

| 方法 | 变更 | 说明 |
|---|---|---|
| `listSkills(scope, hooks?)` | 返回类型不变（`Outcome<SkillListItem[]>`），条目增字段 | `SkillListItem` 增 `readonly enabled: boolean`（`domain/model/skills/skill-service-types.ts:13-16`）：**该范围内此技能是否启用（注册表 enabled；无行 = 启用）**。实现见 §5——扫描结束顺手对账后拼出，这就是下游「一次拿到全部技能 + valid + enabled」的接口，不另设新方法 |
| `effectiveSkills(projectId)` | 签名不变，禁用判定改按「范围 + 名」 | R5 拍板（§15 第 1 条）：`Promise.all` 四路——两域 `listSkills` + 两域 `listDisabledNames`；两份名单**不并集**，分开传给 `EffectiveSkills.compute`（§6）。项目条目只看项目名单；全局条目对两份名单并查（全局行关闭、或本项目有同名关闭行，都算关闭）——后者专为保住「会话技能页对全局条目拨开关写当前项目行」的现状行为 |
| `setDisabled(projectId, name, disabled)` | **签名变更**：`(scope: SkillListScope, name: string, disabled: boolean)` | `SkillListScope = "global" | {projectId}`（`skill-service-types.ts:10`）。global 传 `"global"`（R5 全局页签开关），project 传 `{projectId}`。方法名与 disabled 参数极性不变，调用方改动最小。**project 域空 projectId 校验（本方案新增，补旧缺口）**：`scope !== "global"` 且 projectId 缺省/空串时返回 `Result.err(SKILL_MISSING_PROJECT_ID)`——与同文件 `skillRootOfDomain` 的同款校验（`skills.service.ts:75-83`）对齐；旧 `setDisabled`（`:363-373`）无此校验、空串会拼出 `scope_key='project:'` 脏行，而 purge 按真实 pid 清 scope（`purge-deleted.manager.ts:150`）、该脏行无任何按 scope 的清理通道，故校验必须在构造 scopeKey 之前拦截。`skillScopeKey` 本身保持纯构造（listSkills 侧由 `skillRootOf` 先行校验，同款分层） |
| `readSkillFile / writeSkillFile / assertSkillNameNotReservedForCreate / deleteSkill / updateSkillInfo` | 签名不变 | 内部把事务内 `new SqliteSkillDisabledRuleRepository(tx)` 换成 `new SqliteSkillRegisterRepository(tx)`；`disabledScopeKeyOfProject` 收进统一的 `skillScopeKey(scope: SkillListScope): string`（返回 `'global'` 或 `` `project:${pid}` ``，保留「不得跟随 VFS 改写」注释口径） |

端口文件头部 `@remarks`（`skills.port.ts:23-27`）的「负清单读写 skill_disabled_rule」表述同步改为注册表口径。

### 4.3 EffectiveSkills 输入（`domain/component/effective-skills/effective-skills.ts`）

`EffectiveSkills.compute` 的入参从「一个按名字的关闭集合」改为**两份按名字的集合**：`EffectiveSkillsInput` 的 `disabledNames` 换成 `globalDisabledNames` / `projectDisabledNames`（`:16-22`）；判定按条目范围分走（`:63` 一带）——project 条目命中 `projectDisabledNames` 即 disabled，global 条目命中任一名单即 disabled。其余不动：同名时 project 覆盖 global（`:58-59`，global 原件剔除、project 条目标 overridden）、`effective = valid && !disabled`（`:74`）不变；函数仍是纯函数、不做 IO。判定细则与理由见 §6，拍板记录见 §15 第 1 条。与下游 `skill-list-interaction/spec.md` §4.1 旧口径（单一名单 + `disabledByGlobal` 标记 + `disabledNames(scope)` 读出口）的收敛已随本条拍板：core 按本文档口径实现，下游 spec 文本的同步对齐归下游界面任务。`EffectiveSkill` 输出类型只增一个字段：`readonly disabledByGlobal: boolean`——仅对 global 条目有意义（= 该名字命中 `globalDisabledNames`），project 条目恒为 false。它只服务于一个消费方：会话技能面板据此把「因全局关闭而关闭」的条目的开关置为不可拨（界面任务归下游，见 §15 第 1 条）；`disabled` 的算法不变。桌面端 `EffectiveSkillDto` 同步带这个字段（透传，renderer 本轮不消费）。

### 4.4 旧符号退役清单

| 退役物 | 动作 |
|---|---|
| `domain/repo/skills/port/skill-disabled-rule.port.ts` | 整文件删除 |
| `domain/repo/skills/impl/sqlite-skill-disabled-rule.repository.ts` | 整文件删除 |
| `resources/sql/mapper/skill-disabled-rule.mapper.xml` | 整文件删除 |
| `src/generated/sql/skills/skill_disabled_rule.mapper.generated.ts` | 随 gen 脚本重生成消失 |
| `NAMESPACE_TARGETS` 的 `skill_disabled_rule` 条目 | 换成 `skill_register` |
| `SkillsServiceDeps.disabledRules`（`skills.service.ts:50`）与 getter（`:123-125`） | 换成 `register?: SkillRegisterRepository` 注入缝 + 同款 getter（保留测试注入缝，形态照旧） |
| `disabledScopeKeyOfProject`（`skills.service.ts:88-94`） | 由 `skillScopeKey(scope)` 取代 |
| canonical DDL 里的 `skill_disabled_rule` 建表语句 | 从 `skills.sql` 删除（新装库不再建旧表；存量库由迁移体 DROP，§10） |

**不动的东西**：`generated/migration/vfs_unified_path_migration.mapper.generated.ts:83` 的 `updateSkillDisabledName` 与 `skill-renamer.ts:131-136`——它们服务仍会走 vfs-unified-path-v1 的存量老库，迁移是历史快照，旧表名必须保留；`vfs-unified-path-v1/index.ts:100-104` 步骤 11 的 `DROP INDEX IF EXISTS idx_skill_disabled_scope` 是幂等语句，老库跑完步骤 7 后我们的迁移再 DROP 表，顺序天然正确（`SCHEMA_MIGRATIONS` 数组序），不碰。

---

## 5. 扫描写回（注册表与文件一致性的唯一维护机制，R4）

### 5.1 挂点与算法

挂在 `SkillsService.listSkills`（`skills.service.ts:178-268`）的**成功出口**：items 排序后（`:266`）、返回前。新增私有方法 `reconcileRegister(scopeKey: string, scanned: ReadonlyArray<{name: string}>): Promise<ReadonlySet<string>>`（表无 valid 列，diff 只看名字），返回该范围的禁用名单供 `enabled` 拼装：

1. 事务外 `listScopeRows(scopeKey)` 读现行行集（一次 SELECT）。
2. 内存 diff，只有两类差异：`toInsert` = scanned 有而表没有（插新行，enabled=1）；`toDelete` = 表有而 scanned 没有（删消失行）。
3. **无差异 → 不开事务、不写**，直接用第 1 步的行集算禁用名单返回（稳态写 = 0；diff 本身是内存操作）。
4. 有差异 → `this.deps.conn.transaction(async (tx) => { … })`：事务内用 tx 现造 `SqliteSkillRegisterRepository` 重读行集、重算 diff，然后**对 toInsert / toDelete 候选逐个做 VFS 目录存在性复核**（tx 现造 `SqliteVfsEntryRepository` 走 `listEntriesUnderPrefix`，形态同 `skills.service.ts:576-579` 的 `skillDirExists`；查的是 `vfs_entry` 表、tx 直通不经 mutex，§9.2 的死锁红线仍守）：toInsert 候选的目录已不存在（扫描后被删）→ 跳过不插；toDelete 候选的目录仍存在（`renameByName` 刚把行迁到新名）→ 跳过不删。复核通过才逐条 apply（`insertScanRow` / `removeRow`）。**scanned 清单来自事务外的扫描、事务内不重采——重读行集只能修正行侧，插回/误删必须靠存在性复核收口**（窗口分析见 §9.2 第 2 条）。技能数正常规模（几十）、候选通常 0~几个，逐条幂等键操作 + 每候选一次目录行查询即可；若想走批量，`TdbcTemplate.insertMultiValues`（`template-helper.ts:56`，900 变量分块）配 `<foreach collection="rows">` 语句是现成先例（`legacy-table-rebuild.ts:125`）。
5. 用 apply 后的行集（或重读一次）算 `disabledNames` 返回；`listSkills` 把 items 映射成 `{...item, enabled: !disabledNames.has(item.name)}`。

**失败分支（不上抛，降级返回；覆盖读写两处）**：对账给 `listSkills` 引入了旧实现没有的 DB 失败面（旧 `listSkills` `:178-268` 只碰 VFS），共两处——第 1 步事务外的 `listScopeRows` 读、第 4 步事务写。两处都必须降级，不得把错误上抛：`listSkills` 的既有契约是已知失败走 `Outcome` 返回值、方法主体不抛（`:190-193`「其余清单读取失败沿返回值接力（五期门⑦），由调用方收口」），`effectiveSkills`（`:270-277`）也不接异常；一旦上抛，注册表的一次失败会把「扫描本身完好」的情形一路打成聊天回合装配失败（`run-agent-turn.service.ts:938-941` 把 Err 交 finishTurnFailure）与两端列表页报错。落地：`reconcileRegister` 整体包 try/catch（含第 1 步读），失败时 `LogFactory.create("skills")` 记 warn 日志、扫描结果照常返回 `Outcome.completed`；`disabledNames` 按失败点分口径——**第 4 步写失败**：用第 1 步事务外读到的行集拼（行集在写前读到，仍是有效快照）；**第 1 步读失败**：取空集，全部条目按 `enabled=true` 显示（读失败时表状态未知，按「无行 = 启用」的默认口径走；不跳过 enabled 字段——`SkillListItem.enabled` 必填，DTO 同构）。注册表由此滞后至多一个刷新周期，由下次扫描对账自愈（与 §9.2 第 3 条同一自愈通道）；读/写失败都不破坏任何已落库状态（失败分支没有写发生），用户已关闭的行仍在表中、下次扫描正常读回。事务里不会有业务 `AppError`（纯 SQL 操作），无需 `unwrapTxDomainError` 解包——`updateSkillInfo` `:540-546` 的解包收口是业务错误透传通道，这里用不上。

### 5.2 明确不写回的分支（防止误清空）

- VFS 根目录不存在（VFS_NOT_FOUND → 空清单，`skills.service.ts:187-189`）：**跳过对账**。保守不删——该范围理论上不该有行（删技能/删项目都有连带清理），真出现孤儿留给有清单的下次扫描。
- 清单读取失败（`Outcome.failed`）：跳过。
- `hooks.checkpoint()` 命中（cancelled/replaced，`skills.service.ts:217-220`）：跳过——半份清单不写。
- 对账失败（第 1 步行集读失败 / 第 4 步写回事务失败）：**降级不上抛**——记 warn 日志、扫描结果照常返回；写失败用第 1 步行集拼 `enabled`，读失败取空集全部按启用显示（详见 §5.1「失败分支」）。

### 5.3 为什么这样能守住一致性（R4 的「顺手维护」口径）

每次 listSkills 本来就遍历每个技能并解析 SKILL.md，「有哪些技能」在那一步是现成的（valid 同样在那一步现算，供列表条目使用）；写回只维护行集（有哪些技能），挂在同一次扫描的出口，VFS 直改 / ZIP 落盘 / LLM 工具改动的可见时机不变（改动发生 → 下次扫描对账）。**不引入新的扫描时机、不设后台对账任务**。`effectiveSkills`（聊天热路径）每次调两域 listSkills，各自触发一次对账——稳态（无差异）下只多两 SELECT，写为零。

---

## 6. 加载阶段判断逻辑怎么改（EffectiveSkills.compute 及其输入）

- `skills.service.ts:270-277` `effectiveSkills`：`Promise.all` 从三路改四路——`listSkills("global")`、`listSkills({projectId})`、`listDisabledNames("global")`、`listDisabledNames(\`project:${projectId}\`)`；后两路**不并集**，作为两份名单传入 `EffectiveSkills.compute({global, project, globalDisabledNames, projectDisabledNames})`。
- 判定按条目范围分走（`compute` 仅判定分支改动，`:63` 一带）：**project 条目** disabled = `projectDisabledNames.has(name)`，只看项目行；**global 条目** disabled = `globalDisabledNames.has(name) || projectDisabledNames.has(name)`。第二条的理由：会话技能页对全局条目拨开关写的是当前项目的行（只在本项目关掉），这个既有行为必须继续生效——global 条目若不看项目名单，面板拨了开关页面却纹丝不动。其余不动：global ∪ project、同名 project 覆盖（标 overridden）、`effective = valid && !disabled`；函数仍是纯函数、不做 IO（拍板记录见 §15 第 1 条）。
- **R5 语义后果（拍板口径）**：全局关闭技能 X = `('global', X)` 行 enabled=0 → X 的全局条目在所有项目里标 disabled（各项目里 X 关闭）；若某项目有同名项目副本，副本只看项目行、**照常加载**，并按同名覆盖规则把全局条目顶掉——「关闭全局只关全局那份」。会话面板对全局条目拨开关写 `(project:{pid}, X)` 行 → 只本项目里 X（含其全局条目）关闭，其它项目不受影响。
- 关闭技能从运行时链路消失的位置不变：skillsIndex（`agent-runner.service.ts:156-162`）、`$` 引用（`attachment-hydrator.manager.ts:251`）、skill 工具 load（`skill-tool.manager.ts:114`）全部消费 `effectiveSkills` 结果或 `resolveRef`，下游零改动。

---

## 7. 全量调用方改造清单（逐文件）

### 7.1 核心层 packages/core

| # | 文件 | 改造 |
|---|---|---|
| 1 | `resources/sql/schema/skills.sql` | DDL 整文件换新表（§2.1），删旧建表语句与旧注释 |
| 2 | `resources/sql/mapper/skill-register.mapper.xml` | 新建（§4.1 语句集）；删除 `skill-disabled-rule.mapper.xml` |
| 3 | `scripts/gen-sql-mapper.mjs` | `NAMESPACE_TARGETS`：`skill_disabled_rule` → `skill_register`（同落点 `generated/sql/skills`）；跑 `npm run gen:sql-mapper` 重生成两处生成物 |
| 4 | `src/generated/schema/schema.generated.ts`、`src/generated/sql/skills/*` | 只随脚本重生成，不手改 |
| 5 | `src/domain/repo/skills/port/skill-register.port.ts` | 新建（§4.1）；删 `skill-disabled-rule.port.ts` |
| 6 | `src/domain/repo/skills/impl/sqlite-skill-register.repository.ts` | 新建（参照旧 impl 的 TdbcTemplate + parser 形态）；删 `sqlite-skill-disabled-rule.repository.ts` |
| 7 | `src/service/skills/impl/skills.service.ts` | deps/getter 换 register（`:50`、`:123-125`）；`skillScopeKey(scope)` 取代 `disabledScopeKeyOfProject`（`:88-94`）；`listSkills` 出口接 `reconcileRegister` + enabled 拼装（§5）；`effectiveSkills` 四路两名单（§6）；**`updateSkillInfo` 内的展示名查重门（`:457`）也调 `EffectiveSkills.compute`**——入参换成两份名单后这里传两个空集（查重只关心合并后的条目，与关闭名单无关）；`setDisabled` 换 scope 签名 + `setEnabled`（`:363-373`），**入口补 project 域空 projectId 校验（`SKILL_MISSING_PROJECT_ID`，先例 `skillRootOfDomain` `:75-83`）**；`deleteSkill`（`:397-405`）与 `updateSkillInfo`（`:487`、`:532-538`）事务内换新仓储；头注释「负清单」表述改注册表 |
| 8 | `src/service/skills/port/skills.port.ts` | `setDisabled` 签名（§4.2）、`SkillListItem` 再导出自动带 enabled、`@remarks` 表名表述 |
| 9 | `src/domain/model/skills/skill-service-types.ts` | `SkillListItem` 增 `readonly enabled: boolean`（`:13-16`） |
| 10 | `src/domain/component/effective-skills/effective-skills.ts` | 输入改两份名单 `globalDisabledNames` / `projectDisabledNames`，判定按条目范围分走（§6）；同名覆盖与 `effective` 公式不动，函数仍为纯函数 |
| 11 | `src/domain/manager/chat/project-lifecycle.manager.ts` | `:21` import、`:104` `copyScopeRules` 换 `SqliteSkillRegisterRepository`（调用形态不变） |
| 12 | `src/domain/manager/maintenance/purge-deleted.manager.ts` | `:26` import、`:150` `removeScope` 换新仓储 |
| 13 | `src/bootstrap/novel-master-bootstrap.ts` | `SCHEMA_BOOT_VERSION` 24→25 + v25 版本注释段（§10.2）；`SKILLS_SCHEMA_STATEMENTS` import 名不变 |
| 14 | `src/bootstrap/schema-migrations/index.ts` | `SCHEMA_MIGRATIONS` 增 `SkillRegisterV1`（排在 `VfsUnifiedPathV1` 之后） |
| 15 | `src/bootstrap/schema-migrations/skill-register-v1.ts` | 新建迁移体（§10.3） |
| 16 | `src/public/skills.ts` | 零改动（无新增公开符号；`SkillListItem` 已导出，enabled 随类型走） |

不碰：`src/generated/migration/vfs_unified_path_migration.mapper.generated.ts`、`vfs-unified-path-v1/*`（§4.4）。

### 7.2 桌面端 apps/desktop

| # | 文件 | 改造 |
|---|---|---|
| 18 | `shared/ipc-types.ts` | `SkillListItemDto` 增 `readonly enabled: boolean`（`:1708-1718`）；`SkillsToggleRequest` 改为 `{domain: SkillDomainDto; projectId?: string; name: string; disabled: boolean}`（`:1780-1784`，镜像 `SkillsListRequest` 形态，全局开关走 `domain:"global"`）；`:1779` 注释同步；`EffectiveSkillDto`（`:1721-1735`）增 `readonly disabledByGlobal: boolean`（§4.3） |
| 19b | `src/main/ipc/handlers/skills.ts` | `effective`（`:80-90`）映射增 `disabledByGlobal` 透传（§4.3）——漏了不报编译错，只有桌面端 `test/skills-handlers.test.ts` 的 effective 用例能拦，执行时补一条断言 |
| 19 | `src/main/ipc/handlers/skills.ts` | `list`（`:61-69`）映射增 `enabled`；`toggle`（`:121-129`）改传 scope：`req.domain === "global" ? "global" : {projectId: req.projectId ?? ""}`。空 projectId 的拦截归 core（setDisabled 入口返回 `SKILL_MISSING_PROJECT_ID`，§4.2）——与 list handler 的 `?? ""` 透传、core `skillRootOf` 拦截（`handlers/skills.ts:44` 同款形态）一致；DTO 的 projectId 改 optional 后（#18）「domain==='project' 时必带」仅是注释约定、编译不联动，**handler 不得把空 projectId 兜底成合法行为**，由 core 拒绝即可 |
| 20 | `renderer/ipc/invoke-registry.ts` | `ipcSkillsToggle` 的请求类型随 DTO（`:341` 附近） |
| 21 | `renderer/features/chat/SessionSkillPanel.tsx` | `:64-69` toggle 调用补 `domain: 'project'`（**固定 project 域，不传 `row.domain`**）。理由（§15 第 1 条拍板）：会话面板是项目上下文视图，现状对合并视图里 global 域条目的开关写的是 `(project:{pid}, name)` 行 = 仅当前项目禁用（`SessionSkillPanel.tsx:61-77` 只传 projectId）；新判定下该写法正好生效——本项目里该全局条目关闭（§6 判定的项目名单第二条），其它项目不受影响。全局范围的开关入口只在手机端技能管理页的全局页签；桌面管理页全局页签的启停 UI 归下游界面方案（衔接 §15 第 4 条）。将来界面方案接桌面全局开关时传 `domain: 'global'` 并补 IPC/service 层断言（T-R5-1/2/5/6 已锁 core 侧两域分野，desktop 的 test 目录是 main 层与结构断言形态、无 renderer 组件 toggle 测试基建，renderer 侧行为靠本条代码形态约束） |
| 22 | `test/skills-handlers.test.ts` | `toggle` 用例两处请求字面量（`:137-140`、`:164-167`）补 `domain: "project"`——#18 把 `SkillsToggleRequest.domain` 改必填后缺字段 TS 编译必红；断言语义不变（该用例「toggle 写当前项目负清单、其他项目不受影响」恰是 #21「desktop toggle 写 project 域」的现成回归锁） |
| 23 | 其余 renderer 消费 | 类型驱动，无逻辑改动：`SkillsManageView.tsx`（list/delete）、`SkillDetailView.tsx`、`NewSkillModal.tsx`、`SkillInfoEditModal.tsx`、`ChatComposer.tsx:195`、`SkillPicker.tsx:36` |
| 24 | `src/main/services/prompt-preview.service.ts` | `effectiveSkills` 调用不变，零改动 |

### 7.3 手机端 apps/mobile

| # | 文件 | 改造 |
|---|---|---|
| 25 | `screens/skills/SkillPanelScreen.tsx` | `:104` `setDisabled(projectId, …)` → `setDisabled({projectId}, …)`（其余逻辑、乐观更新、无效行禁点全部不动）。**同批改测试** `apps/mobile/__tests__/skill-panel-screen.test.tsx:172`：参数断言改为 `toHaveBeenCalledWith({projectId: 'p1'}, 'alpha', true)`——该 mock 是 `(...args: unknown[])` 透传形态（`:26`），typecheck 拦不住、只有跑 mobile jest 才会红。其余技能测试（settings/detail/form 等）grep `__tests__` 无技能侧 `setDisabled` 命中（其余命中均为聊天 bridge 测试），不受影响 |
| 26 | `screens/skills/SkillsSettingsScreen.tsx` | 数据侧零改动即受益（`SkillListItem` 已带 enabled，`:106/112` 的 listSkills 返回即可拼行尾开关）；行模型加 enabled、开关接线归下游界面方案（`skill-list-interaction/spec.md`），本方案不接管 UI。**口径冲突提示（已拍板）**：下游 spec :237-240 曾以「`SkillListItem` 无 disabled 字段」为前提新增 `disabledNames(scope)` 读出口——本方案落地后该前提失效；core 口径按 §15 第 1 条拍板为 `enabled` 直供（条目 enabled 只看本范围行），下游 spec 的 `disabledNames(scope)` 段由下游任务删除对齐、`SkillRow.disabled` 直接取 item.enabled，执行者不得两边各接各的 |
| 27 | `SkillDetailScreen.tsx` / `SkillFormScreen.tsx` / `components/skills/SkillPicker.tsx` / `lib/service/chat/prompt-preview.service.ts` | 零改动（listSkills/effectiveSkills/updateSkillInfo 签名不变或只增字段） |
| 28 | `lib/service/skills/skills.service.ts` | 零改动（透传 core 端口） |

### 7.4 测试与守卫（逐文件）

| # | 文件 | 改造 |
|---|---|---|
| 29 | `test/skills/skills.service.test.ts` | `setDisabled(project.id, …)` 调用改 scope 形态；`:360,583,588,714,719,751` 直查 SQL 表名换 `skill_register`；增 §12 的 R4/R5 用例。**同批处理 `test/skills/skills-dual-name.test.ts:166`**：`setDisabled("proj-x", "old-name", true)` 改 `setDisabled({projectId: "proj-x"}, "old-name", true)`（语义不变，新签名下字符串 projectId 编译报错）；其 T-SK3（`:162-178`）的「改名后负清单跨域跟随」断言点名进 T-REG-1 回归锁 |
| 30 | `test/skills/project-copy-skills.test.ts:119`、`test/skills/skill-relocate.test.ts:123`、`test/chat/chat.services.test.ts:509,528` | 查表断言换新表（断言语义不变：复制携带 / 改名跟随 / purge 清零） |
| 31 | `test/bootstrap/skills-schema.test.ts` | 整体重写（§12 T-R1/R2/R3）：新表存在、旧表在新装库不存在、三列形态、PK UNIQUE、重复 bootstrap 幂等 |
| 32 | `test/bootstrap/helpers/legacy-db-fixtures.ts:505-511,661` | **保持旧形态**（迁移体的输入）；可在种入行里补一行 global 域记录备用 |
| 33 | `test/bootstrap/vfs-unified-path-migration.test.ts:72,273,275` | **`:72` 的 counts 表清单把 `skill_disabled_rule` 换成 `skill_register`**——v25 迁移已 DROP 旧表，继续 `COUNT(*)` 旧表会抛 `no such table`（不是返回 0），五域老库全链路用例必炸；`:273,275` 断言对象挪到 `skill_register`（改名映射搬行后的键值不变） |
| 34 | `test/vfs-migration-verify.perf.ts:139` | 导出比对表清单换 `skill_register`（或两边对照按迁移阶段区分——该脚本核对 v23 迁移，若其 bootstrap 现在会连带跑 v25 迁移，比对基线取搬行后状态） |
| 35 | `test/package-exports/snapshots/public-skills-allowlist.json` | 零改动（无新公开符号）；`main-entry-allowlist.json:33` 亦零改动——本方案不动备份链路，不更名 `ProviderTableSnapshotIo`（§15 第 2 条） |
| 37 | `test/skills/effective-skills.test.ts` | 入参改两份名单（§4.3）；按 §12 新增 compute 级用例（T-R5-7） |
| 36 | `test/architecture/domain-layer-direction.test.ts` | 零改动预期（新仓储住 `repo/skills/{port,impl}/`、对账逻辑住 service 层，全部合法）；跑一遍确认 |

---

## 8. 各写路径下注册表怎么跟随

### 8.1 改名（`updateSkillInfo`，`skills.service.ts:427-548`）

事务内目录迁移后照旧走 `renameByName`（新仓储同名方法，UPDATE OR IGNORE + 清旧行）：project 域迁 `(project:{pid}, from→to)` 单行；global 域迁所有域（含 `'global'` 域自身——旧口径 `renameByName(null,…)` 本来就是全 scope）。`skills.service.ts:529-531` 文档化的孤儿边界（global X 与 project P 的 X 并存时改 global 名连带迁 (P,X) 行）**原样继承**，注释保留。改名只迁行、不改任何列值。**目标行已存在时的行为（新表与旧表不同，必须写进代码注释）**：UPDATE OR IGNORE 保留目标行及其 `enabled`、删掉源行，源行的 `enabled` 随之丢弃。旧端口注释「禁用行无附加数据，两行等价，合并不丢信息」在新表不成立，注释随代码改写。触发前提很窄：改名前的事务内目录查重只查目录不查注册表行（`skills.service.ts:491`），所以只有「目标名的目录已不在、但它的注册表行还没被下一次扫描清掉」这个窗口里（§9.2 第 3 条）才会撞上；撞上时改名后的技能沿用残留行的开关状态。主路径由目录查重门拦住，此边界接受并记录。

### 8.2 删除技能（`deleteSkill`，`skills.service.ts:375-412`）

事务内：project 域 `removeRow(project:{pid}, name)`；global 域 `removeAllScopesByName(name)`（含 `'global'` 行自身，`WHERE skill_name=?` 天然覆盖）。防孤儿语义与旧表一致。

### 8.3 删除项目（软删 + purge）

软删不动表；物理清除 `purge-deleted.manager.ts:150` `removeScope(project:{pid})` 连带清行——与旧口径相同。**注意**：purge 删行的同时项目技能目录也被删（`:155-161`），两边同步消失，不会产生「扫描发现目录没了」的对账窗口。

### 8.4 项目复制（`project-lifecycle.manager.ts:104`）

`copyScopeRules(from, to)` 整域复制，enabled 随行带——复制出的项目保留源项目的启停状态（D1 语义原样保留，`test/skills/project-copy-skills.test.ts` 锁住）。源范围有而副本扫描时没有的技能不存在（整树都拷了），对账不会误删。

### 8.5 导入（三条通道）

- **新建 / 编辑**（`writeSkillFile` / `updateSkillInfo`）：不碰注册表——目录出现/消失由下一次 listSkills 扫描对账（R4 口径；新建后各端列表页都会立刻刷新，无需写路径插手）。**内置技能 seed 是同款通道**：启动段经 `writeSkillFile` 的 `builtinSeed` 通道种入 global 域（`skills.service.ts:348` 豁免门、`novel-master-bootstrap.ts:423-432` 事务后公共路径），同样只写 VFS、不碰注册表，被删内置技能补种后由下次扫描建行。
- **ZIP 导入**（mobile `SkillFormScreen.tsx:242` `vfsIo.import` 直写 VFS）：同上，落盘不经 SkillService，靠下次扫描对账。
- **文件浏览器 / LLM 工具直改**：同上。
- 对账延时的一致性代价：改动发生到下一次列表刷新之间，注册表短暂滞后；所有读方（列表页、effectiveSkills）都以「扫描结果 ∪ 注册表 enabled」为准，滞后窗口内 `enabled` 仍按旧行走——技能刚建出来时无行 = 启用，符合直觉。

### 8.6 云同步落盘 / 备份导入（整库替换）

替换进来的库文件自带它自己版本的 `skill_register`（若来自 v25+ 快照）——注册表是普通业务表、随整库文件一起被替换，启用状态随库走（R6 拍板口径，§15 第 2 条）。若替换进来的是 v24 旧库文件：慢路径 canonical DDL 建出空 `skill_register` → runPending 里 `skill-register-v1` 未登记 → 执行搬行（旧表行 → enabled=0）→ DROP 旧表 → user_version 升 25。**旧备份导入后负清单状态不丢**（§10.1 场景推演）。

---

## 9. 并发与事务边界

### 9.1 互斥模型（为什么不会交错损坏）

每进程一条活动连接、每连接一把 FIFO `AsyncMutex`（`packages/core/src/infra/tdbc/logic/async-mutex.ts`；better-sqlite3 驱动 execute/query/transaction 全部 `mutex.run` 包裹，事务持锁横跨 BEGIN→COMMIT）。所以两端所有 DB 操作天然串行，不存在两条语句真并发，只有「请求粒度的交错」。tx 句柄（TransactionalConnection）的操作**不再进 mutex**（`connection.ts` 注释「Runs execute without mutex」）。

### 9.2 红线与边界

1. **死锁红线**：`reconcileRegister` 的事务回调内**只能用 tx 现造的仓储**（注册表仓储 + 存在性复核用的 `SqliteVfsEntryRepository(tx)`）；复用捕获根 conn 的 `this.deps.vfs` 或缺省 getter 的仓储会与外层事务互等死锁（`ARCHITECTURE.md:65` 事务纪律；先例注释 `skills.service.ts:419-421`、落地样板 `:487,499`——事务内 tx 现造 VFS 正是该先例的形态）。
2. **交错窗口的真实边界**：窗口 = 「listSkills 读完 VFS（scanned 已固定在内存）」到「对账事务拿到连接 mutex」之间。事务持锁横跨 BEGIN→COMMIT（`packages/tdbc-driver-better-sqlite3/src/connection.ts:43-69`，`transaction` 整体在 `mutex.run` 内执行）——**拿锁之后不可能再有写者插进重读与提交之间**，「重读之后、提交之前被删」这类窗口不存在。落在窗口内的写者分三类，防线各不相同：
   - **开关写**（setDisabled 只 UPDATE enabled）：防线①（写回只插删行，绝不写 enabled）+ INSERT OR IGNORE 对它有效——与插删行正交，互不打回。
   - **删除**（deleteSkill 删目录 + 删行）：scanned 仍含该技能、重读行集已无该行 → diff 判 toInsert。**事务内重读重比对 toInsert 方向无效**（scanned 不重采，重读的只是行集）——不复核就会把行插回。防线 = §5.1 步骤 4 的目录存在性复核（目录已不存在 → 不插）。
   - **改名**（updateSkillInfo 事务：目录迁移 + renameByName 迁行）——**窗口里最重的一种**：scanned 含旧名、重读行集含 `(scope,new)` → diff 判 toInsert=旧名、toDelete=`(scope,new)`。不复核就会把 renameByName 刚迁来的行（可能 `enabled=0`）删掉、插回旧名 `enabled=1` 孤儿行；下次扫描 VFS 只有新名 → 删孤儿行、重建 `(scope,new)` 且 `enabled=1`——**用户已关闭的开关被静默重置，不可自愈**。防线 = 同一处存在性复核：toDelete 候选 `(scope,new)` 目录仍在 → 不删；toInsert 候选旧名目录已不在 → 不插。
   - 复核落在锁内执行、锁后无交错，锁前落窗的删除/改名都被复核拦下——**复核落地后对账写回的交错窗口收口**。残余只剩「对账提交之后、listSkills 返回之前」的写者，那影响的是本已陈旧的扫描快照本身（listSkills 的既有快照语义），不是注册表问题。
3. **孤儿行的真实后果（对账不复核时的兜底认知）**：listSkills 的 items 来自 VFS 扫描（`skills.service.ts:196-214` 的 filesBySkill），孤儿行不在 VFS 就不进 items——**列表不会出现「可开关的幽灵行」**；且对账插回的孤儿行恒 `enabled=1`（insertScanRow 的语句形态），不进 `listDisabledNames`（只取 `enabled=0` 行），也不会误伤 effectiveSkills 的禁用判定。孤儿行只脏表，由下一次有清单的扫描删除。至于「目录被文件浏览器绕过 service 直删、`enabled=0` 行暂留」：这是负清单时代就存在的既有路径（直删不经 deleteSkill 的连带清理），同样由下次扫描自愈，不是本方案引入的窗口。
4. **两个并发列表请求**（mobile 设置页 global+每项目并行、desktop 管理页同款）：不同 scope 的对账互不相干（scope_key 隔离）；同 scope 两个对账串行执行后第二个 diff 为空，零写。
5. **对账事务持锁代价**：稳态零事务；有差异时一个短事务（SELECT + 少量候选的存在性查询 + 几条幂等写），技能数几十的库持锁微秒~毫秒级，期间排队的 IPC 请求顺延执行，可接受。这是「只在有差异时写」的价值：`effectiveSkills` 在每次主回合 + 每个子代理装配各跑两域对账（`run-agent-turn.service.ts:938-941,1358-1366`），若每次都开写事务，写放大会落在聊天热路径上——diff 门把它归零。
6. **`listSkills` 返回的 enabled 的轻微滞后**：禁用名单取自对账读取的行集；并发开关发生在读取之后、返回之前的窗口内，本次返回的 enabled 可能差一拍，UI 下次聚焦刷新即校正（mobile 面板本身是乐观更新 + 聚焦静默刷新，`SkillPanelScreen.tsx:89-113`）。不为此加锁。
7. **`effectiveSkills` 四路并发的先后顺序**：两域 `listSkills`（含对账写回）与两域「列关闭名单」是 `Promise.all` 并发，名单可能在某域对账写回之前读出。这不产生条目与表的可见错配：被对账删掉的行对应的技能必然不在本次扫描的条目里，被插回的行恒 `enabled=1`、不进关闭名单；剩下的只有「四个读之间被别的请求写入」造成的一拍滞后，与第 6 条同类、下次调用自愈。不要为排序加锁或改成串行。

---

## 10. 迁移方案（SCHEMA_BOOT_VERSION 24 → 25，R7）

### 10.1 编排与场景推演

按「bump 走慢路径 + canonical DDL 建新表 + schema-migrations 迁移体搬行」三件套（v23 形态，`novel-master-bootstrap.ts:174-182` 注释同款）：

- **全新库**：user_version=0 → 慢路径跑 canonical DDL（直接建出新表、不建旧表）→ runPending 执行 `skill-register-v1` → 自检发现旧表不存在 → no-op → 升 25。
- **存量库（user_version=24）**：慢路径 DDL（旧表已在、新表 IF NOT EXISTS 建出空表）→ runPending：`vfs-unified-path-v1` 已登记跳过 → `skill-register-v1` 搬行 + DROP 旧表 → 升 25。**已在 v23/v24 走过改名的负清单键（新 name 窄名）原样搬入。**
- **恢复旧备份 / pull 旧快照（user_version=24 的库文件）**：替换后 bootstrap 走慢路径，同存量库路径——旧表的禁用行被搬进新表。用户回滚到旧备份不会丢「已关闭」状态。
- **已升级到 25 的库再跑 bootstrap**：快路径 → runPending 里 `skill-register-v1` 已登记跳过。
- **重跑 / 失败重入**：迁移登记与 up 同事务（`schema-migrations/index.ts:60-79`），失败登记不落库、下次重启重跑；迁移体开头自检 no-op 双保险。

### 10.2 版本号与注释

`novel-master-bootstrap.ts:188` `SCHEMA_BOOT_VERSION = 24` → `25`，并在版本注释链（`:64-187`）追加 v25 段：

> v25（skill-register 迭代）：技能负清单 `skill_disabled_rule` 退役，换技能注册表 `skill_register (scope_key, skill_name, enabled)`。老库（v24）靠本轮 bump 走慢路径：新表由 DDL 建出，存量禁用行由 skill-register-v1 迁移体搬入（只插 `scope_key, skill_name`，enabled=0——行存在=禁用的旧语义映射为显式列），搬完 DROP 旧表；全新库直接建新表、迁移体自检 no-op。R7：已关闭技能迁移后保持关闭。

若与并行迭代撞号，以主干现值为准递增顺延（v9/v10 纪律，`novel-master-bootstrap.ts:137-139`）。

### 10.3 迁移体 `src/bootstrap/schema-migrations/skill-register-v1.ts`

单文件型（stem 断言：id 必须等于文件名 stem `skill-register-v1`，守卫在 `test/bootstrap/bootstrap-no-migrate.test.ts:78-102` 的已注册断言）；登记进 `SCHEMA_MIGRATIONS` 数组、排在 `VfsUnifiedPathV1` 之后（数组序 = 执行序，老库先走 v23 的负清单改写、再搬行）。`up(tx, hooks)` 五步：

1. **自检 no-op**：查 `sqlite_master` 里 `skill_disabled_rule` 是否存在；不存在（新装库/已迁移/重入）直接 return。查询异常/空结果的保守方向：表不存在才跳过，存在就继续（误判 true 会漏搬）。
2. `hooks?.onStep?.("1")`——测试失败注入点（vfs-unified-path-v1 的 T-MIG3 同款，hooks 只供测试）。
3. **搬行**：`SELECT scope_key, skill_name FROM skill_disabled_rule ORDER BY scope_key, skill_name` 读全量 → `TdbcTemplate.insertMultiValues(tx, parser, <mapper 语句>, rows)` 批量插 `skill_register (scope_key, skill_name, enabled=0)`（迁移只写这三列）。**不用无 LIMIT 的整表 INSERT SELECT**——quick-sqlite（op-sqlite 底层）async execute 对它会永久 pending（退役迁移 workplace-dir-rule-smart-field-v1 的真机教训）；本表行数极小（负清单只有被关过的技能），读后批量插是安全形态，`insertMultiValues` 分块通道现成（`template-helper.ts:56`，先例 `legacy-table-rebuild.ts:125`）。搬行语句进迁移专用 mapper `resources/sql/mapper/skill-register-v1.mapper.xml`（namespace `skill_register_migration`，`NAMESPACE_TARGETS` 登记 `generated/migration` 落点，与 `vfs-unified-path-v1.mapper.xml` 同款），不混进业务表 mapper。
4. **行数对账（DROP 前置核对，不可省）**：`COUNT(*)` 旧表与 `skill_register` 各一次，两数不等即抛错——整个 bootstrap 事务回滚、迁移登记不落库（`schema-migrations/index.ts:60-79` 失败语义）。DROP 旧表是不可逆点（§13），搬行若被 INSERT OR IGNORE 静默吞掉部分行，DROP 后无任何补救；一行 SQL 的廉价双保险把「静默吞行 + DROP 掩盖」堵死在迁移阶段。
5. **DROP 旧表**：`DROP TABLE IF EXISTS skill_disabled_rule`，走 DDL 常量 + `TdbcTemplate.execute`（DDL 通道豁免 mapper 的先例：`migration-ddl.ts:4-7`）。

整个迁移跑在 bootstrap 单事务内，任何一步抛错 → 整个 bootstrap 事务回滚 → 数据库保持迁移前完整状态（`vfs-unified-path-v1/index.ts:9-14` 的失败语义）。`INSERT OR IGNORE` 兜重复执行；迁移不写任何扫描派生值，首次 listSkills 对账负责把行集跟上现实（§5）。

### 10.4 退役路线（记录在案，本轮不做）

tag 升过基线后，`skill-register-v1` 按第五轮退役同款退役：源文件物理删除、id 进 `BASELINE_MIGRATION_IDS`、最低支持版本抬到其首发 tag+1（`schema-migrations/index.ts:16-41`；`novel-master-bootstrap.ts:227-232`）。

---

## 11. 备份导入导出与云同步

（本章已删除：启用状态随整库走，备份与云同步链路零改动——拍板记录见 §15 第 2 条。旧库文件替换后的搬行属迁移场景，见 §8.6 与 §10.1。）

---

## 12. 测试计划（每条行为一条可测断言）

运行方式：`cd packages/core && npm run test`（全量）或 `node scripts/run-tests.mjs <文件>`；生成一致守卫 `npm run gen:sql-mapper -- --check`。临时库样板：`test/helpers/novel-master.ts:34-42`（better-sqlite3 内存库 + bootstrap）。

### R1 退役旧表

- **T-R1-1**（`test/bootstrap/skills-schema.test.ts` 重写）：空库 bootstrap 后 `skill_register` 存在、`skill_disabled_rule` 不存在、`idx_skill_disabled_scope` 不存在。
- **T-R1-2**（同文件）：`PRAGMA table_info(skill_register)` 列集恰为 `[scope_key, skill_name, enabled]`、PK 复合序正确。
- **T-R1-3**（`npm run gen:sql-mapper -- --check` + typecheck）：生成物与 mapper 一致；全仓无 `SkillDisabledRule` 残留 import（架构守卫测试全绿）。

### R2 唯一键

- **T-R2-1**（`skills-schema.test.ts`）：重复 `(scope_key, skill_name)` 插入被拒（`UNIQUE constraint failed`）；同 name 不同 scope 两行共存。
- **T-R2-2**（`test/skills/skills.service.test.ts` 新增）：global 域与某项目域同名技能各占一行，互不干扰（listSkills 两 scope 的 enabled 各自独立）。

### R3 最少字段

- **T-R3-1**（并入 T-R1-2 的列集断言）：表中不存在 displayName/description/path 类列；`SkillListItem` 的展示元数据在直接改 SKILL.md 后的下次 listSkills 立即变化（证明列表元数据走实时读，不来自表）。

### R4 扫描顺手维护

- **T-R4-1**（`skills.service.test.ts` 新增）：绕过 service 直写 VFS 建一个技能目录（`vfs.write(/meta/skills/x/SKILL.md)`），首次 `listSkills("global")` 后注册表出现 `('global','x',enabled=1)` 行。
- **T-R4-2**（同上）：直删该目录后再次 listSkills，行被删除；直改 SKILL.md 使 front matter 无效后再次 listSkills，**行仍在**（对账按名字 diff，与有效性无关；表无 valid 列，无效只体现在返回条目的 `SkillListItem.valid` 上）。
- **T-R4-3**（同上，防吞开关）：`setDisabled({projectId}, x, true)` 后重写该项目 SKILL.md 并再次 listSkills（触发一次对账），该行 `enabled=0` 保持不变（写回只插删行，不碰 enabled）。
- **T-R4-4**（同上，稳态零写）：连续两次 listSkills，第二次不产生任何写（可用行集快照/写计数断言，或以「重复执行幂等」的最弱断言兜底：第二次后行集与第一次相同）。
- **T-R4-5**（同上，不误清空）：技能根目录不存在（fresh 项目未建目录）时 listSkills 返回空且注册表行不被清（先手工插一行再断言行仍在）。
- **T-R4-6**（`skills.service.test.ts` 新增，**改名/删除落在扫描后、对账拿锁前的行为锁**）：用 deps 注入缝（`SkillsServiceDeps.register?: SkillRegisterRepository`）包一层带闸门的仓储——`listScopeRows` 首次调用时挂起，放行前先执行 `updateSkillInfo` 改名（或直删 VFS 目录），精确复现「scanned 含旧名、行集已迁为 (scope,new) / 已删」的交错；放行后断言：① renameByName 迁来的 `(scope,new)` 行仍在且 `enabled=0`（不被对账当「扫描没有」删掉，关闭状态不被重置）；② 旧名行不被插回；③ 删除交错下被删技能的行不被插回。没有存在性复核（§5.1 步骤 4）时 ①② 必红。
- **T-R4-6 实现提示**：闸门必须挂在向外层仓储委托**之前**——第 1 步读行集经根连接的 mutex，挂起点若落在委托期间，mutex 被占住，随后注入的 `updateSkillInfo` 事务会等自己而死锁。
- **T-R4-7**（`skills.service.test.ts` 新增，写回失败降级）。**注入点注意**：第 4 步 apply 用的是「tx 现造 `SqliteSkillRegisterRepository`」（§5.1），不走 deps 注入缝，所以在缝上让 `insertScanRow` 抛错注不进故障、测试会空转变假绿。可用的注入点二选一：连接层故障注入（先查 `test/helpers/` 下有没有现成的失败注入样板，有就用）；没有的话让 `SkillsServiceDeps` 提供一个「事务内注册表仓储工厂」的可覆盖项（生产缺省值就是 `tx => new SqliteSkillRegisterRepository(tx)`），测试覆盖它返回 `insertScanRow` 必抛的仓储。做法：先直写 VFS 建新技能使 diff 非空，再调 `listSkills`——断言返回仍是 `Outcome.completed`、条目齐全（新技能的 `enabled` 按第 1 步行集拼出 = true），**错误不向调用方抛**；随后一次正常 `listSkills` 把漏写的行补齐（自愈，§5.1「失败分支」）。
- **T-R4-8**（`skills.service.test.ts` 新增，行集读失败降级）：deps 注入缝让 `listScopeRows` 抛错，调 `listSkills`——断言返回仍是 `Outcome.completed`、条目齐全且 `enabled` 全为 true（空集口径，§5.1「失败分支」），**错误不向调用方抛**（旧 `listSkills` 不碰 DB，这条失败面是本方案新增的，必须锁死）；随后一次正常 `listSkills` 恢复 enabled 真值。

### R5 全局范围

- **T-R5-1**（`skills.service.test.ts` 新增）：`setDisabled("global", g, true)` 后（g 无任何项目副本），任意两个项目的 `effectiveSkills` 中 g 都 `disabled=true, effective=false`；`setDisabled("global", g, false)` 恢复。
- **T-R5-2**（同上）：`setDisabled({projectId:p1}, x, true)` 只影响 p1 的 effectiveSkills，p2 不受影响（现成行为回归锁）。
- **T-R5-3**（同上）：global 与 p1 同名技能 y，`setDisabled("global", y, true)` 后：p1 的**项目条目** y 不受影响（`disabled=false`、`effective=true`，并按同名覆盖标 `overridden`；全局原件被剔除、不出现在输出里，`effective-skills.ts:64`）——「关全局只关全局那份」；没有项目副本的项目里，全局条目 y `disabled=true`；`setDisabled("global", y, false)` 恢复（同名覆盖顺序回归锁）。
- **T-R5-4**（`skills-schema.test.ts` 或 service 测试）：scope_key 值域 `'global'` 的行与 `project:{pid}` 行按 PK 隔离（`listScopeRows("global")` 不含项目行，反之亦然）。
- **T-R5-5**（`skills.service.test.ts` 新增，空 projectId 拒绝）：`setDisabled({projectId: ""}, x, true)` 返回 `Result.err(SKILL_MISSING_PROJECT_ID)`，且注册表**无 `scope_key='project:'` 的脏行**（校验发生在构造 scopeKey 之前，§4.2）；`setDisabled("global", x, true)` 不受该校验影响。
- **T-R5-6**（`skills.service.test.ts` 新增，会话面板写法的现状锁）：y 只存在于 global 域时，`setDisabled({projectId: p1}, y, true)`（会话面板对全局条目拨开关的写法，§7.2 #21）后：p1 的 effectiveSkills 中全局条目 y `disabled=true`（判定第二条：global 条目也看项目名单，§6），p2 的 y 不受影响；`setDisabled({projectId: p1}, y, false)` 恢复。
- **T-R5-7**（`test/skills/effective-skills.test.ts` 新增，compute 纯函数级，入参直接构造）：① 项目条目只看项目名单——名字只在全局名单里时，项目条目 `disabled=false`；② 全局条目两份名单并查——名字只在项目名单里时 `disabled=true`；③ `disabledByGlobal`：全局条目命中全局名单为 true，仅命中项目名单为 false，项目条目恒为 false。

### R7 迁移

- **T-R7-1**（新 `test/bootstrap/skill-register-migration.test.ts`，样板 `vfs-unified-path-migration.test.ts`）：legacy 夹具库（`legacy-db-fixtures.ts` 旧表 + `('project:{pid}','翻译技能')` 等禁用行）bootstrap 后：`schema_migrations` 含 `skill-register-v1`；旧表行以 `(scope_key, skill_name, enabled=0)` 出现在新表；**新表行数 = 夹具旧表行数**（搬入行数全量对账，锁 §10.3 第 4 步的 COUNT 核对——INSERT OR IGNORE 静默吞行在此必红）；旧表已 DROP；**已关闭技能在迁移后 `listDisabledNames` 仍返回该名**（R7 的「不得重新打开」直查断言）。
- **T-R7-2**（同文件）：全新空库 bootstrap 后迁移 id 已登记、迁移体 no-op（新表为空）、`user_version=SCHEMA_BOOT_VERSION`。
- **T-R7-3**（同文件）：重复 bootstrap 幂等（行集不变、不报错）；两个独立夹具库迁移结果一致。
- **T-R7-4**（同文件，回滚锁）：hooks 在步骤 1 后注入抛错 → bootstrap 整体失败 → 整库快照（`snapshotDb` 样板，`vfs-unified-path-migration.test.ts:44-53` 同款）与迁移前相等、迁移 id 未登记。
- **T-R7-5**（`test/bootstrap/vfs-unified-path-migration.test.ts` 改造）：**`:72` 的 counts 表清单把 `skill_disabled_rule` 换成 `skill_register`**（v25 迁移已 DROP 旧表，继续 COUNT 旧表抛 `no such table` 而非得 0，不换则五域老库全链路用例必炸）；`:273,275` 断言改名映射后的键值出现在 `skill_register`（enabled=0）、旧中文名键不存在。

### 回归锁

- **T-REG-1**：`skills.service.test.ts` 既有用例（setDisabled 联动 `:244-267`、改名迁移 `:574-588`、删除连带 `:360` 等）全部改写为 scope 签名 + 新表名后语义保持；`project-copy-skills.test.ts:119`（复制携带 enabled）、`skill-relocate.test.ts:123`（改名跟随）、`chat.services.test.ts:528`（purge 清零）同；**`skills-dual-name.test.ts` T-SK3（`:162-178`）的「改名后负清单跨域跟随」断言点名纳入**（`:166` 调用改 scope 形态，断言语义不变——它锁的正是 §8.1 声明原样继承的改名迁移行为）。
- **T-REG-2**：`effectiveSkills` 判定改按范围分走——`test/skills/` 既有断言里「只关 project 行」的用例不受影响（项目条目只看项目名单；global 名单为空时，全局条目与项目条目的判定和旧语义等价）。

---

## 13. 回滚方案（迁移不可逆）

- **不可逆点**：迁移体 DROP 旧表后，v24 代码在新表上无法工作（旧代码的 SQL 全部打在 `skill_disabled_rule` 上，表没了就是 `no such table`）；新表带显式 enabled 列，旧表的负清单表形态没有就地还原通道。**不存在就地降级**。
- **发版前验证清单**（全部本会话已验证过命令形态，执行者照跑）：
  1. `cd packages/core && npm run test` 全量绿（重点 §12 的 R7 四条 + R1–R5）。
  2. `cd apps/desktop && npm test`（含 `test/skills-handlers.test.ts` 的 toggle 用例——#18 DTO 改动 + #22 的 `domain` 补字段在这里接住）与 `cd apps/mobile && npm test`（jest，含 `skill-panel-screen.test.tsx:172` 的参数断言——#25 的 scope 形态在这里接住；该 mock 是透传形态，typecheck 拦不住、只有跑 jest 才红）。
  3. `npm run gen:sql-mapper -- --check` 通过（生成一致）。
  4. 真机/桌面真库升级演练：用一份 v24 真实库备份（含若干禁用行）走一遍「替换 → bootstrap → 升 25 → 技能管理页/面板/聊天回合」——禁用状态保持、开关可写、列表 valid 正确。真机包一律 Metro dev server + `adb install -r -d`（versionCode=1），禁 uninstall/清数据（AGENTS.md 硬规则）。
- **发版后回滚**：唯一安全路径是**整库回退**——恢复升级前的备份/云快照（v24 库文件原样带回旧表），再装旧版应用。升级前无自动备份的用户会丢「升级窗口内的新数据」，这是 SQLite 整库迁移的既有代价（与 v23 同级），不是本方案新增风险。代码层回滚（revert） alone 不可用，必须连库一起回。
- **降低爆炸半径**：迁移体单事务、失败保持旧状态（§10.3）；bootstrap 失败 = 应用打不开数据库并报错，不会出现半迁移状态。

---

## 14. 风险

| # | 风险 | 缓解 |
|---|---|---|
| 1 | 对账写回落在聊天热路径（effectiveSkills 每回合两域各跑一次）造成写放大/持锁 | diff 门：无差异零写零事务（§5.1 第 3 步）；稳态只剩每域一 SELECT。风险剩余量：技能数极大（数百）时单次 diff 与 SELECT 变长——目前规模不成立，方案不为其加缓存（R4 拍板口径） |
| 2 | 「扫描→写回」窗口与开关/删除/改名交错 | 窗口 = 「扫描读完 VFS」到「对账事务拿锁」（锁后 mutex 串行无交错，`connection.ts:43-69`）。开关交错由「写回不碰 enabled」防住；删除/改名交错由 toInsert/toDelete 候选的 VFS 目录存在性复核收口（§5.1 步骤 4、§9.2 第 2 条）——不复核的后果是改名场景下用户关闭状态被静默重置（不可自愈），属必修防线不是可选优化；T-R4-6 行为锁兜底 |
| 3 | listSkills 的 VFS_NOT_FOUND 早退分支漏对账造成孤儿行滞留 | 保守跳过（§5.2）+ 删技能/删项目均有连带清理，孤儿只可能来自极端路径，且有清单的下次扫描自愈 |
| 4 | 桌面 `SkillsToggleRequest` DTO 变更漏改 renderer 调用 | 编译期必红（shared 类型）；调用点唯一（SessionSkillPanel.tsx:64），§7.2 #21 已列 |
| 5 | mobile 逐项目 N+1 列表在对账加读后请求数翻倍感知 | 每域只多一 SELECT（内存 diff），且 mobile 设置页 N+1 的收口归下游界面方案，不归本表 |
| 6 | 迁移撞号（并行迭代同时 bump） | 以主干现值为准顺延的既定纪律（§10.2） |
| 7 | `vfs-migration-verify.perf.ts` 等校验脚本对新旧表清单的假设漂移 | §7.4 #34 已列入改造；跑该脚本核对 |

---

## 15. 已确认的取舍（记录在案）

前三条为负责人 2026-12-07 拍板，随本版落进全文口径；后两条为前轮已定事项，一并记录在案。

1. **R5 全局关闭按「范围 + 名」判定，不取并集**（负责人拍板）：关闭全局技能只关全局那一份，各项目里的同名副本不受影响——按名并集会让全局关闭 X 连带关掉所有项目里的同名副本，这个后果被否决。判定细则见 §6：项目条目只看项目行；全局条目看全局行，且若当前项目有同名关闭行也判关闭，专为保住会话技能页「对全局条目拨开关写当前项目行」的现状行为。配套定案：`setDisabled` 签名维持 `scope: SkillListScope`（复用既有类型，不另造判别类型）；`listSkills` 条目的 `enabled` 直供列表页行尾开关，含义是「该范围内这一行是否启用」、只看本范围行；桌面会话面板固定写项目行（§7.2 #21），全局范围的开关入口只在手机端技能管理页的全局页签。审查员提的「并集 + 项目级入口开关转只读」折中**不采纳**；下游 `docs/Iterations/skill-list-interaction/spec.md` §4.1 的旧口径（单一名单 + `disabledByGlobal` 标记 + `disabledNames(scope)` 读出口）以本文档为准收敛，其 spec 文本的同步对齐归下游界面任务。遗留的界面死角（主代理定，归下游界面任务实现）：全局行已关闭时，会话面板对该全局条目拨「开」只写项目行，条目仍关闭、开关会弹回——处理方式是面板里「因全局关闭而关闭」的条目，其开关置为不可拨；除此之外面板不动。
2. **R6 启用状态随整库走，备份/云同步零改动**（负责人拍板）：注册表的启用状态随整个数据库文件走——手动备份、云同步 push/pull 照常携带，不进 dump/scrub/restore 表集，也不更名 `ProviderTableSnapshotIo` 系列（根 barrel 公开面零改动）；原第 11 章的「本机保留表」方案整体废弃（本章以占位行保留编号）。选它的理由：负清单时代启停状态本就随整库走，保持现状是改动最小、且不碰备份公开面的路线。
3. **表不设 valid 列，只存是否启用**（负责人拍板）：新表三列 = 唯一键两列 + enabled。列表页的有效/无效来自每次 listSkills 实时扫描（`SkillListItem.valid`），表里的 valid 列没有任何读方，按「不存可实时读出的字段」同一口径去掉；「迁移后存量行 valid 初值」之问随之消失（搬行只插 `scope_key, skill_name, enabled=0`，§10.3）。
4. **桌面 `SkillsToggleRequest` DTO 形态（前轮已定）**：扩 `domain` + 可空 `projectId`（镜像 `SkillsListRequest`，§7.2 #18/#19）——一个通道一个语义，桌面管理页全局页签将来接开关时零新增通道；桌面会话面板固定传 `domain: 'project'`（§7.2 #21），桌面全局开关 UI 入口何时接、是否接，归下游界面方案定。
5. **mobile 设置页 N+1 列表的收口（前轮已定）**：本方案只在每域补一 SELECT；「global 一次 + 每项目一次」合并成单请求属查询面优化，归下游界面方案，不在本表方案扩 API。
