# 技能注册表技术方案（skill_register 替代 skill_disabled_rule）

> 负责人需求 R1–R7 已拍板，本方案只负责忠实落地；执行者照第 4/7/10 章的清单与签名级变更编码即可。
> **修订（2026-12-07，负责人拍板）**：扫描后对账机制整体去除——注册表降格为纯「范围 + 技能名 → 是否启用」的开关表，只在用户拨开关时写入；应用内改名的单条 UPDATE 行迁移保留；agent 直改目录名留下的孤儿行不清理不报错，由手动「数据清理」链新增的 skill-register-gc 步骤低频清走。涉及对账的章节（§0 R4 行、§3、§4.1、§5、§7.1、§8、§9、§10.3、§12 R4、§14、§15）已按本修订同步改写。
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
| R4 列表实时读 VFS；注册表不维护与目录的一致性（修订：对账机制整体去除） | 注册表只回答「哪些名字被关了」；listSkills 扫描目录 + 一次 `listDisabledNames`，读失败降级全启用显示；目录里技能的出现/消失不需要行，孤儿行由手动清理链的 skill-register-gc 低频清走 | §5、§8.7、§9 | §12 R4（修订后） |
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
- **VFS 直改绕过 SkillService**：文件浏览器直改 SKILL.md / 增删目录、LLM 工具直写（`agent-allowed-paths` 把 `/meta/skills` 与 projectMeta 放进 LLM 可写前缀）、ZIP 导入落盘走 `vfsIo.import`——这些路径只有等下一次 listSkills 才被看见。修订后注册表不再维护与目录的一致性（对账已去除），这些直改留下的孤儿行由 skill-register-gc 兜底（§8.7），不需要也不应该另起同步机制。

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
| `scope_key` | 身份的一部分；`'global'` 或 `'project:{pid}'`，不随 VFS 路径改写（继承 `skills.service.ts:88-94` 注释口径） | 随行写入（开关 / 改名迁移 / 项目复制） | 一切按范围读的查询 |
| `skill_name` | 身份的一部分；= 技能目录名。应用内改名时由 renameByName 跟随 | 随开关落行；`updateSkillInfo` 改名时迁移 | 同上 |
| `enabled` | **真数据**；用户开关。1=启用，0=关闭；**无行 = 启用**（默认启用口径与旧负清单「无行=启用」一致，迁移语义无缝） | 仅 `SkillService.setDisabled`（行尾开关）写入/修改 | ① `effectiveSkills` 取两域 `enabled=0` 名单、按条目范围分走判定（§6）；② `listSkills` 出口拼 `SkillListItem.enabled`（只看本范围行） |

行的生命周期（修订后）：只在用户拨开关时落行/改列（`setDisabled`）；应用内改名 → 行随 renameByName 迁移一次（单条 UPDATE，用户显式操作，值得保留状态）；删技能/删项目 → 连带删行（deleteSkill / purge 事务内，保留不动）；项目复制 → 行整域复制（enabled 随行带）；agent 直接改目录名不经上述任何一条路 → 旧行自然成为孤儿行、新名字无行 = 开启（预期行为），孤儿行不清理不报错，由手动「数据清理」链的 skill-register-gc 低频清走（§8.7）；云同步/备份 → 零改动，本表随整库文件走（R6 拍板记录见 §15 第 2 条）。

---

## 4. 核心层接口的签名级变更

### 4.1 仓储：`SkillRegisterRepository` 替代 `SkillDisabledRuleRepository`

新端口 `packages/core/src/domain/repo/skills/port/skill-register.port.ts`（旧 port 文件删除）；新实现 `packages/core/src/domain/repo/skills/impl/sqlite-skill-register.repository.ts`（旧 impl 文件删除）。签名（全部一行式，遵循 nm-code-style §2）：

```ts
/** 注册表行（全表枚举用）。 */
export interface SkillRegisterRow { readonly scopeKey: string; readonly skillName: string; readonly enabled: boolean; }

export interface SkillRegisterRepository {
    /** 列某域已关闭的技能名（enabled=0 行；listSkills / effectiveSkills 用）。 */
    listDisabledNames(scopeKey: string): Promise<string[]>;
    /** 列全表行（跨 scope；孤儿行清理 skill-register-gc 用）。 */
    listAllRows(): Promise<SkillRegisterRow[]>;
    /** 开关：落关闭/开启（行不存在时兜底插行，INSERT OR REPLACE）。 */
    setEnabled(scopeKey: string, skillName: string, enabled: boolean): Promise<void>;
    /** 删一行（deleteSkill project 域连带 / 孤儿行清理）。 */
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

旧 7 方法 → 新方法的对应：`upsert(scopeKey, name)`（落禁用行）→ `setEnabled(scopeKey, name, false)`；`remove` → `removeRow`（deleteSkill 用）——注意 `setEnabled(…, true)` 在行存在时走 UPDATE enabled=1，与旧 `remove` 的「无行可删=保持无行」不同：开关路径必须允诺「开 = 表里这行明确 enabled=1」，两种状态（无行 / 有行 enabled=1）在所有读方（`listDisabledNames` 只看 enabled=0）下等价，无行为差异。`listDisabledNames`、`removeScope`、`removeAllScopesByName`、`renameByName`、`copyScopeRules` 语义同名保留。修订（2026-12-07）：原方案的 `listScopeRows`（扫描 diff 用）与 `insertScanRow`（扫描写回插行）随对账机制一并去除，改设 `listAllRows()`（全表枚举，孤儿行清理专用读口）。

mapper 语句集（`skill-register.mapper.xml`，全部经 `gen-sql-mapper.mjs` 生成）：`listDisabledNames`（SELECT skill_name WHERE scope_key=? AND enabled=0 ORDER BY skill_name）、`listAllRows`（SELECT scope_key, skill_name, enabled 全表 ORDER BY scope_key, skill_name）、`setEnabledUpdate` + `setEnabledInsert`（两语句形态，镜像 `renameByNameUpdate/Delete` 先例：先 `UPDATE skill_register SET enabled=? WHERE scope_key=? AND skill_name=?`，再 `INSERT OR REPLACE INTO skill_register (scope_key, skill_name, enabled) VALUES (?,?,?)`——OR REPLACE 无条件执行即可，行存在时被整行替换为 enabled=目标值 的行，行不存在时兜底插行；表只有三列，无被替换掉的旁列）、`removeRow`、`removeScope`、`removeAllScopesByName`、`renameByNameUpdate`、`renameByNameDelete`、`copyScopeRules`（INSERT OR IGNORE SELECT，enabled 随行带）。模板能力 `<if test>` / `<foreach>` 均为 `SqlTemplateParser` 现成能力（`chat-project.mapper.xml:28` 的 foreach 先例）。

### 4.2 SkillService 端口（`service/skills/port/skills.port.ts`）

| 方法 | 变更 | 说明 |
|---|---|---|
| `listSkills(scope, hooks?)` | 返回类型不变（`Outcome<SkillListItem[]>`），条目增字段 | `SkillListItem` 增 `readonly enabled: boolean`（`domain/model/skills/skill-service-types.ts:13-16`）：**该范围内此技能是否启用（注册表 enabled；无行 = 启用）**。实现见 §5——扫描结束后一次读本范围关闭名单拼出，这就是下游「一次拿到全部技能 + valid + enabled」的接口，不另设新方法 |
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

## 5. 注册表读路径与写入点（修订：对账去除后的口径）

### 5.1 读路径（不变的部分）

`listSkills` 扫描目录拼条目（front matter 元数据与有效性照旧实时现算）后，一次 `listDisabledNames(scopeKey)` 取本范围关闭名单拼 `enabled`（无行 = 启用）；读失败降级为空集——warn 日志、按全启用显示、不上抛（`listSkills` 的既有契约是已知失败走 `Outcome` 返回值、方法主体不抛，上抛会把「扫描本身完好」的情形一路打成聊天回合装配失败）。`effectiveSkills` 同理：两域 `listSkills` + 两域 `listDisabledNames` 四路并发、两份名单不并集（§6）。读路径不依赖「表里有全部技能的行」——条目集合来自 VFS 扫描，表只提供关闭名字；孤儿行不在 VFS 就不进清单。

### 5.2 写入点（只有三类）

1. **用户拨开关**：`setDisabled` → `setEnabled`（无行 = 开启，行 enabled=0 = 关闭；对外签名与语义不变）。
2. **应用内改名迁行**：`updateSkillInfo` 事务内 `renameByName` 一次（UPDATE OR IGNORE + 清旧行）——用户显式操作、值得保留状态，且它是一句 SQL，不是同步机制。agent 直接改目录名不经这条路，旧行自然成为孤儿行，新名字无行 = 开启——预期行为。
3. **连带清理**：删技能（deleteSkill 事务内 `removeRow` / `removeAllScopesByName`）、删项目（purge 事务内 `removeScope`）保留不动；项目复制 `copyScopeRules` 保留不动。

### 5.3 孤儿行（对账去除后的残留物）

目录里已没有对应技能的行（agent 直删目录 / 直改目录名）不清理、不报错：列表条目来自 VFS 扫描，孤儿行不进清单（不会出现「可开关的幽灵行」）；`listDisabledNames` 只取 enabled=0 行，孤儿 enabled=0 行的唯一可见效果是「同名技能再次出现时保持关闭」——这是修订后设计的明确行为（T-REG-3 锁住，见 §12）。悬空孤儿行由手动「数据清理」链的 `SkillRegisterGc.purgeOrphanRows` 低频清走（§8.7）：删「目录里已没有对应名字的行」与「范围已不存在的行」，只删行、绝不改 enabled，无孤儿零写入。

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
| 7 | `src/service/skills/impl/skills.service.ts` | deps/getter 换 register（`:50`、`:123-125`）；`skillScopeKey(scope)` 取代 `disabledScopeKeyOfProject`（`:88-94`）；`listSkills` 出口一次 `listDisabledNames` 拼 enabled + 读失败降级（§5；修订后无 `reconcileRegister`）；`effectiveSkills` 四路两名单（§6）；**`updateSkillInfo` 内的展示名查重门（`:457`）也调 `EffectiveSkills.compute`**——入参换成两份名单后这里传两个空集（查重只关心合并后的条目，与关闭名单无关）；`setDisabled` 换 scope 签名 + `setEnabled`（`:363-373`），**入口补 project 域空 projectId 校验（`SKILL_MISSING_PROJECT_ID`，先例 `skillRootOfDomain` `:75-83`）**；`deleteSkill`（`:397-405`）与 `updateSkillInfo`（`:487`、`:532-538`）事务内换新仓储；头注释「负清单」表述改注册表 |
| 8 | `src/service/skills/port/skills.port.ts` | `setDisabled` 签名（§4.2）、`SkillListItem` 再导出自动带 enabled、`@remarks` 表名表述 |
| 9 | `src/domain/model/skills/skill-service-types.ts` | `SkillListItem` 增 `readonly enabled: boolean`（`:13-16`） |
| 10 | `src/domain/component/effective-skills/effective-skills.ts` | 输入改两份名单 `globalDisabledNames` / `projectDisabledNames`，判定按条目范围分走（§6）；同名覆盖与 `effective` 公式不动，函数仍为纯函数 |
| 11 | `src/domain/manager/chat/project-lifecycle.manager.ts` | `:21` import、`:104` `copyScopeRules` 换 `SqliteSkillRegisterRepository`（调用形态不变） |
| 12 | `src/domain/manager/maintenance/purge-deleted.manager.ts` | `:26` import、`:150` `removeScope` 换新仓储 |
| 13 | `src/bootstrap/novel-master-bootstrap.ts` | `SCHEMA_BOOT_VERSION` 24→25 + v25 版本注释段（§10.2）；`SKILLS_SCHEMA_STATEMENTS` import 名不变 |
| 14 | `src/bootstrap/schema-migrations/index.ts` | `SCHEMA_MIGRATIONS` 增 `SkillRegisterV1`（排在 `VfsUnifiedPathV1` 之后） |
| 15 | `src/bootstrap/schema-migrations/skill-register-v1.ts` | 新建迁移体（§10.3） |
| 16 | `src/public/skills.ts` | 零改动（无新增公开符号；`SkillListItem` 已导出，enabled 随类型走） |
| 16b | `src/domain/manager/maintenance/skill-register-gc.manager.ts`（修订后新增） | 孤儿行清理管理器 `SkillRegisterGc.purgeOrphanRows(conn)`（§8.7）；挂进 `db-maintenance.manager.ts` 的 `runDatabaseMaintenance` 第一步 |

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
| 36 | `test/architecture/domain-layer-direction.test.ts` | 零改动预期（新仓储住 `repo/skills/{port,impl}/`、孤儿行清理管理器住 `manager/maintenance/`，全部合法）；跑一遍确认 |

---

## 8. 各写路径下注册表怎么跟随

### 8.1 改名（`updateSkillInfo`，`skills.service.ts:427-548`）

事务内目录迁移后照旧走 `renameByName`（新仓储同名方法，UPDATE OR IGNORE + 清旧行）：project 域迁 `(project:{pid}, from→to)` 单行；global 域迁所有域（含 `'global'` 域自身——旧口径 `renameByName(null,…)` 本来就是全 scope）。`skills.service.ts:529-531` 文档化的孤儿边界（global X 与 project P 的 X 并存时改 global 名连带迁 (P,X) 行）**原样继承**，注释保留。改名只迁行、不改任何列值。**目标行已存在时的行为（新表与旧表不同，必须写进代码注释）**：UPDATE OR IGNORE 保留目标行及其 `enabled`、删掉源行，源行的 `enabled` 随之丢弃。旧端口注释「禁用行无附加数据，两行等价，合并不丢信息」在新表不成立，注释随代码改写。触发前提很窄（修订后口径）：目标名的残留行只可能来自 agent 直接改目录名留下的孤儿行（没有扫描对账去清它，§5.3）；撞上时改名后的技能沿用残留行的开关状态。主路径由目录查重门拦住，此边界接受并记录。

### 8.2 删除技能（`deleteSkill`，`skills.service.ts:375-412`）

事务内：project 域 `removeRow(project:{pid}, name)`；global 域 `removeAllScopesByName(name)`（含 `'global'` 行自身，`WHERE skill_name=?` 天然覆盖）。防孤儿语义与旧表一致。

### 8.3 删除项目（软删 + purge）

软删不动表；物理清除 `purge-deleted.manager.ts:150` `removeScope(project:{pid})` 连带清行——与旧口径相同。**注意**：purge 删行的同时项目技能目录也被删（`:155-161`），两边同步消失，不会产生孤儿行。

### 8.4 项目复制（`project-lifecycle.manager.ts:104`）

`copyScopeRules(from, to)` 整域复制，enabled 随行带——复制出的项目保留源项目的启停状态（D1 语义原样保留，`test/skills/project-copy-skills.test.ts` 锁住）。源范围有而副本扫描时没有的技能不存在（整树都拷了），副本行集与目录天然一致。

### 8.5 导入（三条通道）

- **新建 / 编辑**（`writeSkillFile` / `updateSkillInfo`）：不碰注册表——修订后注册表无行 = 启用，目录出现不需要行（新建后各端列表页都会立刻刷新）。**内置技能 seed 是同款通道**：启动段经 `writeSkillFile` 的 `builtinSeed` 通道种入 global 域（`skills.service.ts:348` 豁免门、`novel-master-bootstrap.ts:423-432` 事务后公共路径），同样只写 VFS、不碰注册表。
- **ZIP 导入**（mobile `SkillFormScreen.tsx:242` `vfsIo.import` 直写 VFS）：同上，落盘不经 SkillService、不碰注册表（无行 = 启用）。
- **文件浏览器 / LLM 工具直改**：同上；直删 / 直改目录名留下的孤儿行见 §5.3 / §8.7。
- 一致性口径：注册表里没有「目录里有哪些技能」的信息，也不需要——所有读方（列表页、effectiveSkills）都以「扫描结果 ∪ 注册表关闭名单」为准；同名技能再次出现时沿用残留行的关闭状态（预期行为，T-REG-3）。

### 8.6 云同步落盘 / 备份导入（整库替换）

替换进来的库文件自带它自己版本的 `skill_register`（若来自 v25+ 快照）——注册表是普通业务表、随整库文件一起被替换，启用状态随库走（R6 拍板口径，§15 第 2 条）。若替换进来的是 v24 旧库文件：慢路径 canonical DDL 建出空 `skill_register` → runPending 里 `skill-register-v1` 未登记 → 执行搬行（旧表行 → enabled=0）→ DROP 旧表 → user_version 升 25。**旧备份导入后负清单状态不丢**（§10.1 场景推演）。

### 8.7 孤儿行清理（修订后新增：手动「数据清理」链的一步）

`domain/manager/maintenance/skill-register-gc.manager.ts` 的 `SkillRegisterGc.purgeOrphanRows(conn)` 挂在 `DbMaintenance.create(conn).runDatabaseMaintenance()` 的第一步（缓存 GC 之前、`before` 存储采样之前）。算法：`listAllRows()` 列全表 → global 行探测 `/meta/skills/{name}`、`project:{pid}` 行按在用项目集合（`ProjectRepository.list()` 只出未删行）探测 `/projects/{pid}/meta/skills/{name}`（根换算复用 `VfsRoots.skillRoot`，不自己拼路径；存在性直接查 `vfs_entry` 前缀，无注入缝）→「目录里没有该名字」「范围已不存在（项目已删/软删，无恢复通道）」「scope 形态未知」三类按孤儿收走 → 单事务批量 `removeRow`。只删行、绝不改 enabled；无孤儿零写入。

**执行时机**：用户点「存储配置 → 数据清理 → 清理数据库空间」按钮（mobile `lib/service/storage/storage.service.ts` 的 `maintenance.run`、desktop `db-maintenance.service.ts`），以及启动期收尾的 `DbMaintenance.runStartupOnce`（同一条链、进程内至多一次的既有去重闸）。**与 purge-deleted 的关系**：删技能/删项目在删除事务内的 `removeRow` / `removeAllScopesByName` / `removeScope` 是主清（同步、随删除走），skill-register-gc 是兜底扫（只兜 agent 直改不经 service 的残留与历史遗留），两者并存、职责不重叠。不进 BackgroundPurge 调度、不新增设置项、不改按钮文案（现有「回收缓存冗余并压缩数据库文件」的描述足以覆盖）。

---

## 9. 并发与事务边界

### 9.1 互斥模型（为什么不会交错损坏）

每进程一条活动连接、每连接一把 FIFO `AsyncMutex`（`packages/core/src/infra/tdbc/logic/async-mutex.ts`；better-sqlite3 驱动 execute/query/transaction 全部 `mutex.run` 包裹，事务持锁横跨 BEGIN→COMMIT）。所以两端所有 DB 操作天然串行，不存在两条语句真并发，只有「请求粒度的交错」。tx 句柄（TransactionalConnection）的操作**不再进 mutex**（`connection.ts` 注释「Runs execute without mutex」）。

### 9.2 红线与边界（修订后）

1. **死锁红线**：事务回调内**只能用 tx 现造的仓储**（`updateSkillInfo` / `deleteSkill` 事务内的注册表仓储与 VFS 仓储照旧）；复用捕获根 conn 的仓储会与外层事务互等死锁（`ARCHITECTURE.md:65` 事务纪律）。`skill-register-gc` 跑在事务外的根连接上（单事务批量删），不经 mutex 嵌套。
2. **原对账窗口分析整体失效**：没有扫描写回，就不存在「扫描读完 VFS 到对账拿锁」的窗口；原第 1~5 条（候选存在性复核、diff 门、持锁代价、并发列表对账互不相干）随对账机制删除一并作废。
3. **孤儿行的真实后果**：listSkills 的 items 来自 VFS 扫描，孤儿行不在 VFS 就不进 items——**列表不会出现「可开关的幽灵行」**；孤儿 enabled=0 行只影响「同名技能再次出现时保持关闭」（预期行为，T-REG-3 锁住），悬空行由 skill-register-gc 低频清走（§8.7）。
4. **`listSkills` 返回的 enabled 的轻微滞后**：关闭名单取自读取时的行集；并发开关发生在读取之后、返回之前的窗口内，本次返回的 enabled 可能差一拍，UI 下次聚焦刷新即校正（mobile 面板本身是乐观更新 + 聚焦静默刷新，`SkillPanelScreen.tsx:89-113`）。不为此加锁。
5. **`effectiveSkills` 四路并发的先后顺序**：两域 `listSkills` 与两域「列关闭名单」是 `Promise.all` 并发，四路读之间被别的请求写入只造成一拍滞后，与第 4 条同类、下次调用自愈。不要为排序加锁或改成串行。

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

整个迁移跑在 bootstrap 单事务内，任何一步抛错 → 整个 bootstrap 事务回滚 → 数据库保持迁移前完整状态（`vfs-unified-path-v1/index.ts:9-14` 的失败语义）。`INSERT OR IGNORE` 兜重复执行；迁移不写任何派生值，迁移后可能的孤儿行无害——读路径只取 enabled=0 行、无行 = 启用（§5），悬空行由 skill-register-gc 低频清走（§8.7）。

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

### R4 注册表读路径与孤儿行（修订后）

- **T-R4-8**（`skills.service.test.ts`，注册表读失败降级）：deps 注入缝让 `listDisabledNames` 抛错，调 `listSkills`——断言返回仍是 `Outcome.completed`、条目齐全且 `enabled` 全为 true（空集口径，§5.1），**错误不向调用方抛**；随后一次正常 `listSkills` 恢复 enabled 真值。
- **T-REG-3**（`skills.service.test.ts`，新设计行为锁）：`setDisabled` 落关闭行后 agent 直删目录——目录消失后行仍在（孤儿行 enabled=0 不动、不报错、不进清单）；同名技能再次出现（直建目录）仍是关闭状态（无行才启用，残留关闭行继续生效）。
- **T-SKGC**（`test/maintenance/skill-register-gc.test.ts`，孤儿行清理）：孤儿行被删；在用技能行保留（enabled=0 / enabled=1 两种显式行都不被碰）；范围已不存在（项目软删）的行被删、global 范围行不受影响、scope 形态未知的行收走；无孤儿零写入（`total_changes` 不变）；手动清理链 `runDatabaseMaintenance` 全链跑通并清掉孤儿。
- 原 T-R4-1…7（扫描插行 / 消失删行 / 对账不碰 enabled / 稳态零写 / VFS_NOT_FOUND 跳过对账 / 闸门交错 / 写回失败降级）随对账机制删除一并失去意义，用例已删除；其中「fresh 项目 listSkills 返回空清单」由既有 `empty-state.test.ts` 覆盖，「无效技能保留条目」由清单侧既有用例覆盖，无覆盖损失。

### R5 全局范围

- **T-R5-1**（`skills.service.test.ts` 新增）：`setDisabled("global", g, true)` 后（g 无任何项目副本），任意两个项目的 `effectiveSkills` 中 g 都 `disabled=true, effective=false`；`setDisabled("global", g, false)` 恢复。
- **T-R5-2**（同上）：`setDisabled({projectId:p1}, x, true)` 只影响 p1 的 effectiveSkills，p2 不受影响（现成行为回归锁）。
- **T-R5-3**（同上）：global 与 p1 同名技能 y，`setDisabled("global", y, true)` 后：p1 的**项目条目** y 不受影响（`disabled=false`、`effective=true`，并按同名覆盖标 `overridden`；全局原件被剔除、不出现在输出里，`effective-skills.ts:64`）——「关全局只关全局那份」；没有项目副本的项目里，全局条目 y `disabled=true`；`setDisabled("global", y, false)` 恢复（同名覆盖顺序回归锁）。
- **T-R5-4**（`skills-schema.test.ts` 或 service 测试）：scope_key 值域 `'global'` 的行与 `project:{pid}` 行按 PK 隔离（直查表断言：global 行不含项目行，反之亦然）。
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
| 1 | 孤儿行悬空（agent 直删/直改名后 enabled=0 行滞留） | 读路径天然免疫：孤儿行不进清单（条目来自 VFS 扫描），唯一可见效果是「同名技能再次出现时保持关闭」（预期行为，T-REG-3 锁住）；悬空行由手动「数据清理」链的 skill-register-gc 低频清走（§8.7） |
| 2 | 桌面 `SkillsToggleRequest` DTO 变更漏改 renderer 调用 | 编译期必红（shared 类型）；调用点唯一（SessionSkillPanel.tsx:64），§7.2 #21 已列 |
| 3 | mobile 逐项目 N+1 列表的请求耗时感知 | listSkills 每域只多一 SELECT（读关闭名单），且 mobile 设置页 N+1 的收口归下游界面方案，不归本表 |
| 4 | 迁移撞号（并行迭代同时 bump） | 以主干现值为准顺延的既定纪律（§10.2） |
| 5 | `vfs-migration-verify.perf.ts` 等校验脚本对新旧表清单的假设漂移 | §7.4 #34 已列入改造；跑该脚本核对 |

---

## 15. 已确认的取舍（记录在案）

前三条为负责人 2026-12-07 拍板，随本版落进全文口径；后两条为前轮已定事项，一并记录在案。

1. **R5 全局关闭按「范围 + 名」判定，不取并集**（负责人拍板）：关闭全局技能只关全局那一份，各项目里的同名副本不受影响——按名并集会让全局关闭 X 连带关掉所有项目里的同名副本，这个后果被否决。判定细则见 §6：项目条目只看项目行；全局条目看全局行，且若当前项目有同名关闭行也判关闭，专为保住会话技能页「对全局条目拨开关写当前项目行」的现状行为。配套定案：`setDisabled` 签名维持 `scope: SkillListScope`（复用既有类型，不另造判别类型）；`listSkills` 条目的 `enabled` 直供列表页行尾开关，含义是「该范围内这一行是否启用」、只看本范围行；桌面会话面板固定写项目行（§7.2 #21），全局范围的开关入口只在手机端技能管理页的全局页签。审查员提的「并集 + 项目级入口开关转只读」折中**不采纳**；下游 `docs/Iterations/skill-list-interaction/spec.md` §4.1 的旧口径（单一名单 + `disabledByGlobal` 标记 + `disabledNames(scope)` 读出口）以本文档为准收敛，其 spec 文本的同步对齐归下游界面任务。遗留的界面死角（主代理定，归下游界面任务实现）：全局行已关闭时，会话面板对该全局条目拨「开」只写项目行，条目仍关闭、开关会弹回——处理方式是面板里「因全局关闭而关闭」的条目，其开关置为不可拨；除此之外面板不动。
2. **R6 启用状态随整库走，备份/云同步零改动**（负责人拍板）：注册表的启用状态随整个数据库文件走——手动备份、云同步 push/pull 照常携带，不进 dump/scrub/restore 表集，也不更名 `ProviderTableSnapshotIo` 系列（根 barrel 公开面零改动）；原第 11 章的「本机保留表」方案整体废弃（本章以占位行保留编号）。选它的理由：负清单时代启停状态本就随整库走，保持现状是改动最小、且不碰备份公开面的路线。
3. **表不设 valid 列，只存是否启用**（负责人拍板）：新表三列 = 唯一键两列 + enabled。列表页的有效/无效来自每次 listSkills 实时扫描（`SkillListItem.valid`），表里的 valid 列没有任何读方，按「不存可实时读出的字段」同一口径去掉；「迁移后存量行 valid 初值」之问随之消失（搬行只插 `scope_key, skill_name, enabled=0`，§10.3）。
4. **桌面 `SkillsToggleRequest` DTO 形态（前轮已定）**：扩 `domain` + 可空 `projectId`（镜像 `SkillsListRequest`，§7.2 #18/#19）——一个通道一个语义，桌面管理页全局页签将来接开关时零新增通道；桌面会话面板固定传 `domain: 'project'`（§7.2 #21），桌面全局开关 UI 入口何时接、是否接，归下游界面方案定。
5. **mobile 设置页 N+1 列表的收口（前轮已定）**：本方案只在每域补一 SELECT；「global 一次 + 每项目一次」合并成单请求属查询面优化，归下游界面方案，不在本表方案扩 API。
6. **扫描后对账机制整体去除（2026-12-07 负责人拍板，本文档 §5/§8/§9/§12/§14 已按此修订）**：技能列表本来就是每次实时扫描 VFS 得到的，注册表只该回答「哪些技能被用户关了」，对账（扫描插删行 + 存在性复核 + 双失败降级）是多余的同步逻辑。注册表降格为纯开关表：写入点只剩用户拨开关、应用内改名的单条 UPDATE 迁行（一句 SQL 不是同步机制）、删除/复制连带；agent 直接改目录名的旧行为孤儿行——新名无行 = 开启是合理行为，孤儿行由手动「数据清理」链的 skill-register-gc 兜底清走（§8.7），不进后台调度。

---

## 16. 跨范围移动（moveSkill，2026-12-07 增补）

手机端技能编辑页「范围」可编辑所需的底层能力：把一个技能在范围之间移动（全局 ↔ 项目、项目 A → 项目 B），名字不变。

**接口**：`SkillService.moveSkill(from: SkillLocation, to: SkillMoveTarget)`（`SkillMoveTarget = {domain, projectId?}`，住 `skill-service-types.ts`）。已知失败走 `Result.err`：源目录不存在（`SKILL_NOT_FOUND`）、目标已有同名目录（`SKILL_ALREADY_EXISTS`，descriptor 为新文案键 `error.skill.move_target_exists`「目标范围已存在同名技能：{skill_name}」，不占新错误码号）、project 域缺 projectId（`SKILL_MISSING_PROJECT_ID`）、非法名（`SKILL_INVALID_NAME`）；源与目标同范围（同域同项目）为 no-op 成功。

**实现（`service/skills/impl/skills.service.ts`）**：单事务（updateSkillInfo 同层先例）。VFS 是单树（统一路径模型，域归属由路径前缀编码），两域技能根只是同一棵树上的不同前缀——整目录搬移（含 SKILL.md 与附属文件）直接复用 `renamePrefix` 跨根改写 entry 的 path/parent_path（updateSkillInfo 改名的同一原语），entry_id 连续，无需求给 VFS 层加新的移动子树函数。目标技能根尚无目录行时（该项目还没建过技能）先 `ParentDirs.ensure` 补目标父链的目录行（只补父链、不含技能目录自身——技能目录行由 renamePrefix 改写源目录行而来，先建会撞 `vfs_entry.path` UNIQUE）。事务内一律 tx 现造 scoped vfs 与注册表仓储（死锁红线同 §9.2）；事务回调内业务错误 throw 驱动回滚，事务边界解包还原错误码——任何一步失败整体回滚，不会留下半个技能。

**注册表口径**：仓储新增 `SkillRegisterRepository.moveRow(fromScopeKey, toScopeKey, skillName)`（mapper 语句 `moveRowInsert` / `moveRowDelete`，namespace 仍 `skill_register`）：`INSERT OR IGNORE … SELECT` 单行跨范围迁移（enabled 随行带）+ 无条件清源行——目标行已存在时保留目标行及其 enabled、丢弃源行，与 `renameByName` 的撞行口径一致（目标残留行只可能来自 agent 直改留下的孤儿行，§8.1 同款边界）。迁移只动源范围的单行；另一范围的同名行不受影响（区别于 global 改名走 `renameByName(null, …)` 的全 scope 迁移口径）。

**历史记录（文件历史）**：沿用 renamePrefix 的既有契约（§3.2 改名语义）——受影响文件按改名契约发同内容 active 版本行（source='rename'），**旧路径的历史版本行留在原地不迁移**（「改名视为新文件的开始」）。即：新路径从搬移时刻起新历史，旧路径的历史仍可经旧路径版本行追溯；entry_id 与全局版本号连续。这是 rename 语义的自然结果，不做历史重写。

**透出**：桌面端 IPC 增 `nm:skills/move`（`SkillsMoveRequest = SkillRefDto & {to: {domain, projectId?}}`，`shared/ipc-types.ts`），handler `Skills.move` 直调 `moveSkill`（错误码与中文文案透传，与 updateInfo 同形态），`handler-registry.ts` 绑一行；renderer invoke-registry 与两端界面归下游界面任务。手机端转发层 `lib/service/skills/` 是 core 端口纯透传（`service()` 直返 SkillService），零改动即受益，界面侧调用形态 `Services.get().skills.service().moveSkill({domain, projectId?, name}, {domain, projectId?})`。
