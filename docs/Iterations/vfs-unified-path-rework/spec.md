---
date: 2026-12-05
dependency: []
---

# VFS 统一路径与版本管理重做 · 技术方案

## 设计目标与需求来源

需求来源：`docs/Iterations/vfs-unified-path-rework/prd.md`（产品决策已全部拍板，「已决事项」表不可推翻；本方案修订了 PRD 数处与代码/方案矛盾的表述，见 §10 第 7 条，已确认）。本方案把 PRD 的八项核心需求落到表结构、代码文件与实现步骤上，覆盖：统一路径与三级同构目录、智能体完整路径访问规则、技能与智能体定义文件化、一套版本两种使用方式（会话检查点 / 全库文件历史）、文件历史界面与接口、存量数据单事务迁移、列目录索引与性能、后台维护任务收敛。

调研底稿（结论已回到代码复核，复核方式见各节引用）：`tmp/vfs-spec/explore-store.md`、`tmp/vfs-spec/explore-version.md`、`tmp/vfs-spec/explore-agent.md`、`tmp/vfs-spec/explore-surface.md`。迁移验证基准为真机库副本 `tmp/device-db/novel_master_vfs`（本会话 `ls tmp/device-db/` 实测存在）。

本会话逐条核证过的关键现状（行号以当前工作区为准）：

- 五域并存与两套地址：`packages/core/src/domain/vfs/logic/vfs-path-mapper.ts:167-180`（scopeKey 五键）、`:66-104`（toPhysical 拼前缀）；物理树临时合成：`packages/core/src/service/vfs/impl/physical-vfs.service.ts:82,101,105`。
- 表结构：`packages/core/resources/sql/schema/vfs.sql:7-17`（含死列 `content`，`:4-5` 注释自述暂留）；`vfs-revision.sql:3-12`（`(entry_id,version)` PK + 手工 `ref_count`）；`message-checkpoint.sql:14-21`（每文件一行指针表 + path 快照列，`:2-5` 注释明说该列为「entry 已删时反解」存在；快照是**会话域内相对路径**，如 `/大纲.md`、`/tmp/x`）。
- 手工计数账本：`packages/core/src/domain/vfs/logic/write-with-revision.ts:106,117`（transferLive）等十余处 ±1（全量清单见 explore-version.md §3.3）。
- 列目录前缀扫描走 LIKE：`packages/core/resources/sql/mapper/vfs-entry.mapper.xml:10,124,152`；调研报告在内存库上的 EXPLAIN 实测：LIKE 形态默认 PRAGMA 下只吃 scope_key，范围形态（`path >= x AND path < y`）可走 `UNIQUE(scope_key,path)` 索引。
- 检查点体积：PRD `prd.md:26` 引真机库 92076 行 / 10.9 MB。
- 规则表 scope 键不一致：`packages/core/src/domain/workplace/logic/workplace-scope.ts:23`（会话键 `session:{sid}` 缺 pid）对 `vfs-path-mapper.ts:174`（`session:{pid}:{sid}`）；技能负清单第三套 `project:{pid}`（`packages/core/src/service/skills/impl/skills.service.ts:86-91`）。规则行字段名是 `path` 且 `workplace_file_rule` 的键是**文件路径**不是目录路径（`workplace-types.ts:52,59,77`、`workplace.port.ts` 的 findFileRule 语义）。
- 访问规则壳三处硬写不启用：`packages/core/src/domain/tool/logic/tool-path-policy.ts:13-15`（注释自述）、`:28,37`（路径字段清单）、`:72-77`；`Path.hasPrefix` **已按路径段比对**（`packages/core/src/common/path.ts:40-44`：`path === prefix` 或以 `prefix + "/"` 开头，段边界不会让 `s1` 放行 `s11`），真正的缺口只有「不解析 `..` 段」。
- 迁移机制：`packages/core/src/bootstrap/schema-migrations/index.ts:48`（`SCHEMA_MIGRATIONS` 现为空阵列）、`:53-78`（runPending 在 bootstrap 事务内执行、以登记表判重）；`novel-master-bootstrap.ts:166`（`SCHEMA_BOOT_VERSION = 22`）、`:350-379`（单事务主流程：基线检查 → DDL 循环 → runPending → align → 索引收口 → seed → user_version；快路径 `:352-355` 也会跑 runPending）、`:371-374`（`idx_chat_session_parent` 不能放 DDL、align 后幂等建的先例注释）、`:414`（启动完整性修复只注册 EntrySequenceRepair + RefCountReconcile）；`schema-column-alignments.ts:37-45`（afterAdd 建索引先例）。
- 与现行纪律的冲突点：`docs/apm/RULE.md:129`「schema_migrations 只登记不搬运，数据搬运一律走谓词驱动后台任务」。
- **旧表 `vfs_entry.path` 存的是域内逻辑路径**（真机库实测：session 域行 `/大纲.md`、`/故事/000-楔子.md`；project 域行 `/故事`；project-meta 域行 `/meta`、`/meta/skills`——不含 pid 段；域内根行 path 为空串 `''`，全域无 `path='/'` 行）。同一路径字符串跨域共存（`/meta` 实测 3 行分属 global:meta 与两个 project:meta）——迁移映射必须按 `scope_key` 解析域后拼接目标绝对路径，不能做表内字符串前缀替换。
- 真机库副本脏数据（本会话只读实测，命令：`cp` 三件到 `tmp/dbcr-verify/` 后 `sqlite3 "file:...?mode=ro"` 查询）：`message_checkpoint_file` 有 **32 行指向已不存在的 (entry_id, version) revision 行**；`vfs_entry` 有 **2 个 file 行 head_version 悬空**；`path IS NULL` 的指针 **76 行且全部属于 entry 已删**；**孤儿版本（entry 已删）2298 行中 2138 行无任何指针引用**；会话域总行数 **483**（其中根自身行 1 行、形态 path=''）；`global:meta` 域根行为 path='/meta' 目录行 1 行；active 且 blob 缺失 896 行（全部在 pack 内，双缺 0 行）。迁移体必须对这几类脏数据给出清洗口径（§6.1），否则迁移在基准库上结构性失败。

## 总体方案

### 3.1 统一路径与三级同构目录

**现在如何**：文件按五域存表（scope_key + 域内路径），界面路径由 `PhysicalVfsService` 启动时拼树，projects / sessions 两层目录是查项目表、会话表临时合成的目录行（`physical-vfs.service.ts:82-134`），域内逻辑路径与物理路径之间靠 `LogicalPath.toPhysical/toLogical` 双向换算（`vfs-path-mapper.ts:66-160`）。

**改成如何**：`vfs_entry` 只存一棵全局树，表里的 `path` 就是用户与智能体看到的绝对路径（`/projects/{pid}/sessions/{sid}/workplace/大纲.md`），`scope_key` 列删除，路径全局唯一即主键约束。目录结构按 PRD `prd.md:83-95`：每层都是 `meta/ + workplace/`，`projects`、`sessions`、各级 `meta`、`workplace` 全部落成**真实目录行**（`entry_kind='directory'`），不再临时合成。项目、会话的显示名仍由 `chat_project` / `chat_session` 提供（`packages/core/resources/sql/schema/chat.sql:12-14`），不在 VFS 行上存名称，改名不影响路径。

新 `vfs_entry` 形态（迁移走重建表，见 §6.0）：

```sql
CREATE TABLE IF NOT EXISTS vfs_entry (
  entry_id INTEGER PRIMARY KEY AUTOINCREMENT,   -- 内部行号，迁移后仅仓储层内部使用，不再被检查点/历史引用
  path TEXT NOT NULL UNIQUE,                    -- 全局唯一，就是对外路径
  parent_path TEXT NOT NULL DEFAULT '',         -- 父目录绝对路径 = dirname(path)；唯一特例：根行(/)自身 parent_path 为空串（与 DEFAULT 一致）。
                                                -- 第一层行的 parent_path = '/'（如 /meta → '/'）；根层列目录谓词 = WHERE parent_path = '/'（根行自身不出现在任何列目录结果里）
  entry_kind TEXT NOT NULL DEFAULT 'file' CHECK (entry_kind IN ('file','directory')),
  content_hash TEXT,                            -- 目录行恒为 NULL；文件行在当前版本为删除墓碑时为 NULL（已删状态），其余恒非 NULL
  head_version INTEGER NOT NULL DEFAULT 0,      -- 当前版本号（全局版本）；0 表示该文件行尚无任何版本
  mtime_ms INTEGER NOT NULL
);
```

**三条索引不在 canonical DDL 语句集里**（`idx_vfs_entry_parent ON vfs_entry(parent_path)`、§3.2 的 `idx_vfs_revision_path ON vfs_revision(path, version)`、blob 触发器守卫依赖的 `idx_vfs_entry_content_hash` 部分索引）。原因：bootstrap 慢路径是「DDL 循环 → runPending → align」的固定顺序（`novel-master-bootstrap.ts:366-370`），存量老库走慢路径时 **`parent_path`（重建表新增列）与 `vfs_revision.path` 两列在老库不存在**（旧 `vfs_entry` 本就有 path 列），DDL 阶段建 `idx_vfs_entry_parent` 与 `idx_vfs_revision_path` 会以「no such column」炸掉整个事务（S-6 措辞修正；`idx_vfs_entry_content_hash` 在老库已存在、不受影响）——`novel-master-bootstrap.ts:371-374` 的 `idx_chat_session_parent` 注释与 `schema-column-alignments.ts:37-45` 的 afterAdd 先例正是同一教训。落点契约：① canonical DDL 只含建表语句；② 迁移体在 §6.1 步骤 3/4 重建表后立即创建三条索引（覆盖老库）；③ bootstrap 在 align 之后、`idx_chat_session_parent` 同一收口点追加三条 `CREATE INDEX IF NOT EXISTS`（**覆盖新装库与迁移库**；bootstrap 快路径不经过该收口点——快路径库的索引已由其首次慢路径启动或迁移体建出，快路径缺索引只影响查询性能、不影响正确性，可接受，S-9）。两个入口都幂等，老库迁移建的索引使收口点语句成为 no-op。

两个索引各自有明确职责，缺一不可：

- **`UNIQUE(path)`** 服务点查（`path = ?`）、子树范围扫描（rename 前缀改写、子树删除、ZIP 导出：`path = 前缀 OR (path >= 前缀 || '/' AND path < 后继(前缀 || '/'))`——**必须带上前缀根自身的等值分支**，rename 与递归删除都作用于目录行自身，漏掉会漏改/漏删目录行。**后继的定义：对「前缀 + '/'」整体取末字节 +1**——前缀 `/ch` 的上界是 `/ch0`（`/` 的下一字节），不是 `/ci`（`h` 的下一字节）：`/chapter/1.md` 与 `/ch0` 比较在第 4 字节（`a`(0x61) > `0`(0x30)）落出区间外，若用 `/ci` 则 `a < i` 会把兄弟子树误扫进区间——rename 会把 `/chapter` 下的行改写到错误路径（数据损坏）、删除误删兄弟、回滚乐观锁把兄弟写入误计入。误扫剩余面：前缀同位置的字节恰好是 `'0'` 本身的兄弟（如目录名 `0abc`）落在 `['/ch/', '/ch0')` 之外（更长即更大），同样排除；该形态可走索引（调研 EXPLAIN C）。）、以及按 `entry_kind='directory'` 过滤。
- **`idx_vfs_entry_parent`** 服务「列目录只读直接下级」。这里要对调研结论做一处修正：范围扫描只解决「走索引不落全表扫描」，它读到的行数仍是**整棵子树**（5000 行），不满足 PRD 验收「读取的行数与 10 同量级，而不是 5000」（`prd.md:244`）。真正让列目录开销只与这一层有关的是 `parent_path` 等值查询——`WHERE parent_path = ? ORDER BY path` 读出的行数恰好等于直接下级数（口径：parent_path = dirname(path)，`'/'` 特判为空串仅用于根行自身、第一层行 parent_path = `'/'`，见 DDL 注释——列任何目录时根行都不在结果里）。`parent_path` 在 rename / 子树搬移时随路径前缀改写在同一条 UPDATE 里一起重写（行数与原 `renamePrefixInScope` 相同，成本不新增），写入点只有 entry 插入与路径改写两处，不构成新的手工账本。

`LogicalPath`、`VfsScope` 五域枚举、`ScopedVfsService`、`PhysicalVfsService` 全部退役：不再有第二套地址，也没有「按作用域分派服务」的必要，全库一个 `VfsService`（现 `service/vfs/impl/vfs.service.ts` 的默认实现收编 scoped/physical 的能力后成为唯一入口）。`strip-known-physical-prefixes.ts` 的物理前缀脱敏随五前缀消失而退役。

**为什么**：PRD 目标「一套地址」（`prd.md:39`）要求表内路径 = 界面路径 = 智能体路径；真实目录行同时是「三级同构」与「目录规则键」的载体（规则表直接以树内路径为主键，见 §5 规则表改形），一并消灭三套 scope 键口径（`session:{pid}:{sid}` / `session:{sid}` / `project:{pid}:meta`）。

### 3.2 一套版本、两种使用方式

**现在如何**：版本按 `(entry_id, version)` 寻址、`version` 每文件各自发号（`write-with-revision.ts:106` 走 `nextVersionFor = max(head, MAX(version))+1`，`:128-131`），版本行不带路径；引用计数由应用层十余处 ±1 维护（`ref_count` 列 + `RevisionRefCount`），启动对账兜底（`ref-count-reconcile.ts`）；检查点每文件一行（`message_checkpoint_file`）；blob 回收靠 3 个触发器（`vfs-revision.sql:14-53`）；fork/copy 播种把目标树 live head 以**源会话版本号**原样 append revision 行（`fork-copy-seeder.ts:100-119` 的 `version: head.headVersion` + refCount=1）。

**改成如何**——表结构：

```sql
CREATE TABLE IF NOT EXISTS vfs_revision (
  version INTEGER PRIMARY KEY,            -- 全局递增，全库唯一
  path TEXT NOT NULL,                     -- 版本行直接记路径（PRD 已决）；与 vfs_entry 同一坐标系（含 /workplace 段）
  status TEXT NOT NULL CHECK (status IN ('active','deleted')),
  mtime_ms INTEGER NOT NULL,
  content_hash TEXT,                      -- deleted 墓碑为 NULL
  source TEXT NOT NULL,                   -- 来源贯通（见下）
  CHECK (NOT (status = 'active' AND content_hash IS NULL))
) WITHOUT ROWID;
```

- **全局递增发号**：写入时 `SELECT MAX(version) + 1 FROM vfs_revision`。全仓单连接 + AsyncMutex 串行化写（`message-checkpoint.service.ts:64-66` 注释明示该前提），不会撞号；per-entry 防撞号分配器（`nextVersionFor`）与 `EntrySequenceRepair` 的撞号兜底动机一并消失（`novel-master-bootstrap.ts:405-414` 注释自述其动机是孤儿 revision 占号）。写路径、删除墓碑、导入补种、fork/copy 播种（见下）全部改走这一个入口。`idx_vfs_revision_path ON vfs_revision(path, version)` 按 §3.1 的落点契约创建（迁移体 + bootstrap 收口点，不进 canonical DDL），直接支撑「文件历史按路径查版本序列」——这是新功能文件历史（现状全仓 grep 无任何 file-history 代码，本会话实测无命中）的数据面。
- **来源贯通**：`source` 用小枚举 `agent | user | import | rename | rollback | restore | system`。现在写入层各通道（智能体工具、界面编辑器、ZIP/角色卡导入、回滚恢复）都拿得到身份但没传进写入层（PRD `prd.md:285` 风险项与调研一致）；本方案给 `WriteWithRevision.write`、删除墓碑、导入链、单文件还原统一加 `source` 参数。回滚恢复中「把指针拨回」的那一半不产生版本所以不落 source；**回滚中「删除 targetTree 之外的 live 文件」发墓碑版本行、落 `source='rollback'`**（删除也是版本，PRD `prd.md:133/153`；`'rollback'` 枚举值由此获得唯一使用场景）；**单文件还原按 PRD `prd.md:151`「作为一次新的修改记入历史」，实现为「取所选版本内容走一次普通写入」，落 `source='restore'`**——这是与回滚的有意区别：回滚动整个工作区且截断消息，还原只动一个文件且对话继续。**`restore` 不走同文短路**（与 rename 同构）——即使还原目标内容与当前 head 相同（中间改过又改回的场景）也发新版本，保证还原动作在历史中可见、`source='restore'` 有处可落。
- **rename 的版本行契约**（现状 `vfs-rename-primitive.ts:4-6,29` 是「entry_id 不变，revision/checkpoint 零操作」，新模型版本行带 path，零操作会让 head 指向的版本行停在旧路径、与 entry.path 永久脱钩）：rename（单文件 renamePath / 目录 renamePrefix）= entry 行 path + parent_path 前缀改写（含子树范围扫描的根自身等值分支）**+ 为每个受影响文件走统一全局发号入口新建版本行**（path = 新路径、content_hash 复用该文件 head 的 hash、status = 'active'、source = `'rename'`），`entry.head_version` 推进到新号。**head_version=0 的文件行（迁移可产生，见 §6.1 步骤 12 ③）rename 时不发版本行**——无 head 可复用，仅改 entry 的 path / parent_path，head_version 保持 0，待下次写入再入历史。**历史版本行 path 不改写**——旧路径的历史保留在旧 path 下，与 PRD `prd.md:171`「改名视为新文件的开始、按路径断开」一致；改名的副作用可控：旧锚点 record 条目（旧相对路径, 旧版本号）与版本行仍按版本号匹配，已建检查点的保护不破；文件历史按旧路径查得到改名前的序列、按新路径从「改名那一刻的当前内容」开始（`source='rename'` 的首条），改名处断开的语义由数据自然呈现。同文短路不适用于 rename（即使内容相同也要发新号——版本行的 path 变了，这是内容之外的变更）。
- **引用现算，账本全删**：`vfs_revision.ref_count` 列、`RevisionRefCount` 全部方法、十余处 ±1 维护点、`RefCountReconcile`、墓碑「停放引用」期望值全部删除（清单见 explore-version.md §3.3、§5.2）。判定一个版本是否仍被引用，只有两条真源：① 它是该路径的当前版本（`vfs_entry.head_version`）；② **它出现在至少一个「仍被 `message_checkpoint` 锚点引用」的 record 的 payload 中**——口径必须精确到锚点存活：回滚/截断只删锚点行（`truncate-tail-in-transaction.ts:66` 现状即删锚点），被撤销轮次的 record 行会暂时成为孤儿，若把孤儿 record 也算进引用集，被撤销轮次的版本就被挡在「无引用」之外，违背 PRD 已决「不保留被撤销轮次的版本（同 git reset --hard 的预期）」（`prd.md:273`）。孤儿 record 不保护任何版本，交由独立任务 `checkpoint-record-gc` 删行；该任务与 version-cleanup 相互独立、无先后依赖（record 孤儿只是空间占用，不影响版本清理判定）。**引用集以清理执行那一刻的存活锚点为准**——回滚先截断消息与检查点、提交后立刻安排清理，所以被撤销轮次的版本在清理跑的时候已经不被任何存活锚点保护，按「无引用」收走；而仍被存活检查点记着的版本永不清理（`prd.md:156`）不冲突。
- **blob 触发器保留并指向新表**：三个触发器是 `vfs_content_blob` 回收的唯一机制（explore-store.md §9.4，`vfs-content-blob.sql:1-4` 注释明说两层机制并存），重建 `vfs_revision` 时按同名语义重建触发器（INSERT +1、DELETE/UPDATE 转移 −1 并带 `vfs_entry.content_hash` 守卫，守卫依赖 `idx_vfs_entry_content_hash` 部分索引，`vfs-revision.sql:55-56`）。触发器数的是 blob 的引用，与被删除的版本 `ref_count`（引用者计数）是两回事，不能丢。

**检查点紧凑化**：

```sql
CREATE TABLE IF NOT EXISTS message_checkpoint (
  session_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  created_at_ms INTEGER NOT NULL,
  record_hash TEXT NOT NULL,
  PRIMARY KEY (session_id, message_id)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS checkpoint_record (
  record_hash TEXT PRIMARY KEY,   -- 只对 payload 计算，不含任何会话标识
  payload TEXT NOT NULL           -- 紧凑串：\x1E 分隔条目，每条目 version\x1F相对路径，按路径排序
);
```

- **不设 root_path 列**：record 保持会话无关；**去重发生在 payload 完全相同的记录之间——按本方案的 fork/copy 发号契约，目标会话的版本行是全局新号，payload（相对路径 + 版本号）与源会话必不相同，fork 目标不与源共享 record**；共享实际发生在同一会话内树相同的消息之间（真机库 62% 同树的来源）。但「不设 root_path」的结论与此无关、依然成立：若 record 携带「子树根」，同一会话内该字段恒定无信息量、跨会话共享场景（若未来出现）则会把 B 会话恢复到 A 会话的子树；相对路径的基准由**锚点行所属会话在运行时推导**：`session_id → /projects/{pid}/sessions/{sid}/workplace`，恢复一律用「锚点会话前缀 + payload 相对路径」。体积估算（下条）的「639 种不同状态」口径以迁移后按 (相对路径, 新号) 聚合的实测为准。
- **现在如何**：capture 扫会话域全树（`list-session-files.ts:17-19`，含 `/tmp`）→ 每文件插一行指针（92076 行的来源），fork/copy 播种是「消息数 × 文件数」平方级行数（`sqlite-message-checkpoint.repository.ts` 注释自述 200×500=10 万行）。
- **改成如何**：capture 仍做**一次**子树范围扫描拿全部 (相对路径, head_version)——**扫描谓词含 `entry_kind='file'`（目录行不入 payload）**，否则目录增删会漂移 record_hash（建删 tmp 目录也改变「树状态」、虚增去重基数与体积）、回滚链还会对 version=0 的目录条目走多余恢复，拼成 payload、算 `record_hash`，锚点行写 `record_hash`，记录行 `INSERT OR IGNORE`。**同一棵树只存一份记录**——真机库 1698 张检查点里 62% 与前一张完全相同（`prd.md:26`），去重直接把体积压到「不同树状态数 × 每树一行」。按 639 种不同状态 × 平均 54 文件 × 约 48 字节估算约 1.7 MB，满足 ≤ 2 MB 验收（`prd.md:228`）。路径以 `\x1E`/`\x1F` 控制字符分隔；**转义集 = 控制字符 ∪ `%`**（`%` 先编码为 `%25`，`\x1E`/`\x1F` 按字节编码为 `%1E`/`%1F`；**读侧解码为单遍从左到右扫描，命中 `%XX` 才还原对应字节，其余字符原样保留——编码与解码双向均有定义，S-5**）——`%` 是合法文件名字符且 zip 导入链不经过 `EntryNameValidator`（`validate-entry-name.ts` 注释自述「导入链路不走本校验」），不转义 `%` 会让「%41」往返变成「A」，回滚按被静默改写的路径建错文件。capture 对扫描到的每个文件做单次读，扫描本身 O(文件数)——与 PRD 性能条款的口径出入见 §10 第 7 条（快照语义上必须读到每个文件的当前版本号，亚线性不可达；方案保证的是单次扫描、无 per-file N+1 查询、不为建点重复重扫）。
- **「entry 已删时反解回滚目标树」的必答题**，答案是：紧凑记录**本身带路径**，`message_checkpoint_file.path` 快照列的历史职责由 payload 承担，反解链不再依赖 entry_id。回滚到某条消息 = 读该锚点的记录 → 得到 (相对路径 → 版本号) 列表 → 逐条恢复：entry 行在 → `head_version` 拨回（不产新版本，与现状 `resetHeadToVersion` 同语义，`revision-aware-vfs.service.ts:176-227`）；entry 行已被硬删 → **按路径原位重建 entry 行**（`reviveEntryAtVersion` 的按路径版），恢复按路径进行（PRD `prd.md:162`「恢复按路径进行」）。旧链路 `checkpointEntryIdByPath`（`message-rollback.service.ts:70`）随指针表消亡。**version=0 条目的回滚语义（S-4 拍板）**：存量存在没有任何版本行的文件行（迁移后 `head_version=0`，§6.1 步骤 12 ③），capture 会把它记成 (路径, 0)，回滚拨到 0 时目标版本不存在、语义未定——**拍板：version=0 条目按「当时无文件」处理——live 有该文件则以 `source='rollback'` 写墓碑删除，live 也没有则 no-op**：「无版本」即「当时无文件」，与回滚把工作区恢复到记录形态的语义一致。
- **检查点覆盖范围收窄为会话 workplace 子树，回滚侧同步收窄**：现状 capture 扫会话域根（`list-session-files.ts:19` 前缀 `/`，含 `/tmp`）；新模型下 capture 只扫 workplace 子树。**回滚链的全部 live 扫描点（live 快照、指纹、删集合）必须同样收窄到 workplace 子树**——新模型会话子树新增 `meta/` 目录，若 live 扫描仍扫整个会话子树，meta 文件不在 targetTree 中会被判为「需删除」，回滚会删光会话 meta，直接违反 PRD 验收「会话 meta……不受影响」（`prd.md:223`）。`workplace/tmp/` 在覆盖内——临时文件参与回滚的语义等价保留（PRD `prd.md:274` 已决），只是路径改名（见 §3.6）。
- **fork/copy 播种的版本号契约**：现状按源版本号 append（`fork-copy-seeder.ts:100-119`），新模型全局 PK 必撞；也不能让 record 直接引用源版本行——版本行带路径、文件历史按 path 查、按路径整体删除会话，删源会话会收走 fork 会话仍引用的版本行。**拍板：`ForkCopySeeder.prepareTarget` 在复制树后，为每个目标文件走统一全局发号入口新建 revision 行**（path = 目标会话新路径、content_hash 复用源 blob、blob 触发器自动计数），record 的 payload 引用这批新号；树相同的消息共享同一 record。**record payload 范围与复制范围同口径收窄到 workplace 子树**：现状 `seedMessages` 把整个会话域扫描结果全量塞进检查点（`fork-copy-seeder.ts:156-164`）、copyTree 是 `/` 前缀对 `/` 前缀整域复制（`message.service.ts:333`），新模型会话子树新增 `meta/` 目录——拍板 **fork/copy 复制与播种都只针对 workplace 子树，会话 meta/ 不复制、不进 record**（否则 fork 后回滚按 payload 恢复会把会话 meta 一起拨回 fork 时点，违反验收 `prd.md:223`）；变更点 19/25 同口径。
- **文件历史（新功能，PRD `prd.md:63,169-171,230-234`）的服务面**：core 新增按 path 的查询与还原入口（归入 `vfs-revision.repository` 的按 path 查询 + 服务层薄壳）：`listHistory(path)` 返回版本序列（version、mtime_ms、source、**status/删除标记**——删除墓碑参与历史序列、支撑 PRD `prd.md:153`「能看到什么时候被删」，且**墓碑条目不参与相邻同 content_hash 合并**、是否当前版本标记），相邻同内容（content_hash 相同）在展示层合并；`restoreToVersion(path, version)` = 读所选版本内容走一次普通写入（`source='restore'`），消息不动、历史追加一条；**对墓碑版本（status='deleted'）的还原拍板为「恢复」而非报错**（PRD `prd.md:153`「删除也是一个版本……也能恢复已删除的文件」且全局/项目层没有检查点、回滚复活链覆盖不到——文件历史是这类文件的唯一恢复入口）：实现 = 若 entry 行已被硬删则先按路径复活 entry（复用 revive 原语），再取墓碑前最近一个 active 版本的内容走一次 restore 写入、`entry.head_version` 推进到该新号——恢复动作本身成为一次新修改记入历史，被删文件回到删除前内容。**消息维度拍板为不落库**：版本表不带消息号，会话文件历史按 mtime_ms 升序呈现——消息与文件写入天然时序一致（检查点按消息触发 capture），近似满足 PRD `prd.md:169`「在哪些消息 / 哪些时间点」的意图；PRD `prd.md:233` 的「按消息顺序」措辞已同步修订（§10 第 7 条）。**接口与界面落点**：接口在变更点 36 与 Step 13（desktop IPC / mobile service 层）；界面入口在变更点 37/38 与 Step 14/15（desktop 工作区面板文件历史面板、mobile 文件历史屏）。

**清理（回收）**：独立的维护任务 `version-cleanup`（见 §3.5），判定 = 非当前版本 ∧ 未被任何**存活锚点**的记录引用 ∧ 该路径无引用版本数超出保留上限 → 删最旧。**匹配键落死（防止「应用层集合」与「SQL 层再验」两套口径）**：①「被引用」= 版本号出现在任一存活锚点 record 的 payload 条目版本号集合中——**按 version 单键匹配**（version 是全局 PK、全库唯一，record 条目里的相对路径仅用于恢复时的前缀拼接，不参与引用匹配）；②「当前版本」= 版本号命中某 file entry 的 `head_version`（配合 rename 拍板——rename 后 head 推进到新路径新号——等价于 (path, version) 全匹配，按 version 单键实现即可）；③ 风险 4 的 SQL 层再验必须与应用层集合同键实现，禁止两个口径。**现算路线拍板：不加「版本 → 检查点」反向索引，清理时全量解记录**——只解「存活锚点 DISTINCT record_hash」对应的记录（真机库去重后约 639 条，解析是毫秒级字符串操作）；反向索引则要在每次 capture/删除/截断时增量维护一张衍生表，等于把刚拆掉的手工账本换了个地方重盖，正是 PRD 要消灭的形态（`prd.md:42`「结构上不可能泄漏」）。清理按批执行（每批 ≤100 行小事务、批间让步），路径迭代走 `idx_vfs_revision_path`。

**版本保留上限**：全局设置项，落 core `PersistentPreferences` 的通用字符串读写（`persistent-preferences.service.ts:98-109` 已有 `getPreference/setPreference`），键 `vfs.versionRetentionLimit`（沿用现有「域.名」点分键风格），默认 `20`，只数无引用版本。**拍板为单层全局设置、不分「会话 / 全局」两层**：PRD 自己定义清理是「全库一套规则」（`prd.md:155`），分两层会把清理规则劈成两套判定路径，且现有 preferences 无 per-scope 先例（explore-surface.md §9），收益撑不起复杂度；后续真有分层诉求再加键形。设置入口：桌面设置页（IPC 按现有 `PREFERENCE_FEATURES` 表扩展数字槽，`apps/desktop/src/main/ipc/handlers/preferences.ts:25-50`）、手机 ProfileTab（文案走 i18n，受 `settings-copy-static-guard` 约束）；apps/cli 已拍板整体移除（变更点 39 / Step 16），不存在 CLI 设置入口。

### 3.3 完整路径 + 一条访问规则

**现在如何**：会话智能体的 `ctx.vfs` 是 session 单域 `ScopedVfsService`，跨域在 `LogicalPath.validate` 一层硬拒（`scoped-vfs.service.ts` 每方法 resolve→validate）；前缀放行壳 `ToolPathPolicy` 三处装配点硬写 `undefined` 恒放行（`run-agent-turn.ts` 两处、`chat-service-factory.ts` 一处），已知缺陷：`..` 不解析（`Path.hasPrefix` 是字符串比对、不经 normalize，`common/path.ts:40-44` 只做了段边界）、漏 `glob.cwd`/`grep.pathPrefix`、`filePath` 幽灵字段（清单登记于 `builtin-tool-context.ts:212-220`）。

**改成如何**——调研报告把路线分歧摆成「跨域物理树 VFS + allowedPaths」对「多 scope union」，统一路径之后这个分歧**自然消解**：树只有一棵、路径只有一种，不再存在「域内路径还是跨域路径」的选择，实现就是——

1. **单一 VfsService**：智能体工具与两端（desktop / mobile）界面调用同一个树服务，入参即绝对路径。
2. **可见性过滤是唯一实现点**：新 `FilteringVfsService`（包一层 raw service）按 `allowedPaths` 前缀集合过滤——读/写/删越界报 `VFS_FORBIDDEN`，list/glob/grep 的结果先过滤再返回（满足验收「列目录时看不到这些路径」，`prd.md:212`）。六个文件工具的 `ctx.vfs` 统一注入这个过滤服务，工具自身不写任何边界判断。**目录行的过滤细则**：allowedPaths 五个前缀不含父链目录（`/projects`、`/projects/{pid}`、`/projects/{pid}/sessions`），若按「条目命中前缀才保留」实现，会话智能体从根逐级导航到 `/projects/{pid}/meta` 的链路会断——因此目录行在其**自身命中 allowedPaths 或其子树存在命中条目**时保留（等价实现：目录行路径是任一 allowed 前缀的前缀链即保留），文件行仍按前缀严格过滤。这与 PRD「叶子互不可见，但都看得见父节点」（`prd.md:105`）一致。
3. **allowedPaths 按节点位置生成**：新逻辑 `AgentAllowedPaths.build(projectId, sessionId)` 返回
   `['/projects/{pid}/sessions/{sid}', '/projects/{pid}/meta', '/projects/{pid}/workplace', '/meta', '/workplace']`。
   注意第一项是整个本会话子树（含其 meta 与 workplace），后四项是上级项目与全局的两个子目录——**不能**图省事放行 `/projects/{pid}` 整段，否则兄弟会话全部漏进可见范围，违反 PRD「叶子互不可见」（`prd.md:105`）与验收 `prd.md:212`。子代理沿用父会话的集合（装配点 `run-agent-turn.ts:1505` 一带接线时直接透传，不重算）。**项目层面的操作**（PRD `prd.md:110` 第二行「本项目全部；全局全部」）全部是用户界面操作（项目工作区面板、管理页），不经过 FilteringVfsService——allowedPaths 只生成会话形态这一个入口；若未来出现项目层受限智能体场景，再补 `['/projects/{pid}', '/meta', '/workplace']` 形态，本迭代不做。
4. **ToolPathPolicy 加固为防线**（过滤服务是主闸，policy 是第二道）：路径字段抽取补充 `options.cwd`（glob）与 `options.pathPrefix`（grep）；删除没有任何工具声明的 `filePath` 幽灵字段；前缀比对前先过 `PathNormalizer.normalize` 消化 `..`——**现有 `Path.hasPrefix` 的段边界逻辑保留不动**（它已经正确处理 `s1`/`s11` 区分），只补 normalize 这一步。PRD 风险表提到的「只读与可读写区分」本次不实现——PRD 已决访问范围内全部可读写（`prd.md:107` 表格），数据结构留扩展位即可。
5. `skill` 工具减负后只剩「按名加载」，不再有路径参数，与 policy 的误杀问题自动消解（PRD `prd.md:219`）。

**为什么**：PRD 要求「访问限制只有一处实现，所有文件工具共用」（`prd.md:114`）；过滤服务 + 一份 allowedPaths 让「加第八个文件工具」不再需要记得接边界。

### 3.4 技能与智能体文件化

**技能**：技能早已是文件（两域 `meta/skills/{目录}/SKILL.md`，`skill-paths.ts:15-18`），搬迁工作为零；要改的是名字规范与工具面。

- **两个名字，两套正则口径拆开管**：`name` = 身份 = 目录名，校验用新窄正则 `[a-z0-9-]{1,64}`（新建校验 / 迁移校验 / 管理页改名走它，取代 `skill-name.ts:31-51` 的排除式 `SkillName.validate`——现规则允许中文目录名）；**`SKILL_NAME_PATTERN_SOURCE` / `SKILL_NAME_PATTERN`（`skill-name.ts:19-22`）保留为宽字符集口径不动**——它同时是 `$` token 的扫描过滤（`attachment-scanner.ts:69` 逐 token `test`，中文 token 靠它放行）与对外导出（`public/skills.ts:37`、`apps/desktop/shared/logic/skills.ts:12`），若整文件按窄正则重写，「$翻译技能」会在扫描层被 `continue` 掉。实现形态：`skill-name.ts` 内两个命名空间并存（窄正则新函数 + 宽正则原样保留），文件头注释写明两条口径的消费方。**展示名字段拍板为 frontmatter 的 `displayName`**（可选，缺省时展示名 = name；`skill.schema.ts:19` 的 `.strict()` schema 增加这个可选键，继续保持 strict，不放开未知键）；**displayName 字符约束**：管理页保存时校验不得含 `/`、空白与 `.` 开头（与 `$` token 可表达性对齐——含分隔符的展示名在 token 截断处永远无法被 `$` 引用命中）；存量迁移生成的 displayName（原中文名）天然满足。`$` 引用与技能工具 load 参数**先按展示名精确匹配、再按 name 匹配**；**`$` seen 去重集合（`skills.referencedNames`）统一存解析后的最终定位键（name）**——load 无论经展示名还是 name 命中，都先归一到 name 再查 seen，避免同一技能被注入两遍。引用解析失败的口径：统一报「技能不存在」（不区分「名字非法」与「不存在」，避免向模型泄露两套错误语义）。**展示名重名**：管理页保存时拒绝与现存展示名重复——**查重域 = 合并后仍可见的条目**（当前域清单 ∪ 另一域未被同 name 覆盖的条目；被覆盖副本不参与查重，因其本就不生效）；两域同 name 副本的 displayName 在迁移后相同，编辑 global 原件的 displayName 与生效中的 project 副本撞名时拒绝并提示「与项目层生效副本同名」；运行时 `$` 引用命中多个同展示名条目时按 name 兜底（清单排序后取第一个）并在输出标注歧义。
- **命名契约（智能体新建技能必须可稳定生效，验收 `prd.md:217`）**：智能体用通用文件工具在 `meta/skills/` 下新建技能时，约定**用合规 name 建目录、displayName 写进 frontmatter**；这条规范写进六个文件工具的 description 与技能清单说明（`skillsIndex` 渲染处），让模型每轮可见。`listSkills` 把「frontmatter `name` ≠ 所在目录名」纳入 `invalidReason`（PRD `prd.md:122`「name 必须与所在目录名一致」），不合规技能标 invalid 但不阻断其他技能（验收 `prd.md:218`）。**管理页改 name 的最小能力**（PRD `prd.md:278` 已决「之后用户可在管理页里改 name」）：管理页编辑 name 执行目录 `renamePrefix` + frontmatter 重写（现 `updateSkillInfo` 已有同构链，`skills.service.ts:437-536`），沿用双名查找，负清单键同步迁移。
- **存量迁移**（PRD `prd.md:278` 已决）：名称不符合新规范的技能，生成随机编号 `name`（如 `skill-8f3a2c`，与现存目录撞名时重新生成），目录随之改名，原中文名写入 `displayName`；**两域同名（旧 name 相同）的技能映射到同一个新随机 name**——`EffectiveSkills.compute` 靠 name 相同实现「project 副本覆盖 global」（`effective-skills.ts:56-57` 的 `projectNames.has(s.name)`），各自随机改名会让同名技能两个副本并存生效，破坏 PRD `prd.md:121`「项目层同名技能覆盖全局层生效的规则不变」；改名映射按「旧 name → 新 name」建一张表，负清单 `skill_disabled_rule.skill_name` 与 frontmatter 改写共用。**「name 合规但目录名不一致」的存量**（PRD 已决「以技能名为准，目录名迁就技能名」）：目录 renamePrefix 到 name。禁用清单键值同步改写（见 §6.1 步骤 7）。
- **工具面**：`skill` 工具从 5 个 action（`skill-tool.ts:43`）砍到只剩 `load`，参数只有技能名；`read/write/edit/list` 四个动作删除，管理页与智能体改用通用文件工具读写 `meta/skills/`。提示词里技能清单照旧由目录扫描生成（`effectiveSkills`，`skills.service.ts:250-257`），合并规则（project 覆盖 global、负名单禁用）不变。
- **负清单**：`skill_disabled_rule` 表保留（PRD `prd.md:127`「留在应用里」），键值改用新 `name`；名单里指向不存在技能的行忽略（`EffectiveSkills.compute` 本就以实际清单为准，语义已满足）。**内置技能 agent-config 的防删门随统一路径失效并拍板补齐**：现状保留名门全落在 SkillsService 通道（`skills.service.ts:330-333,385,452`），且会话智能体的 `ctx.vfs` 是 session 单域够不到 `/meta`；新模型 allowedPaths 含 `/meta` 后智能体可用文件工具删除 `agent-config`，而 seed 台账快路径（`seed-builtin-skills.ts:175-177`）在 SEED_VERSION 不变时直接返回、无恢复路径。拍板：seed 快路径补「`agent-config` 目录缺失时补种」（与 general 缺失重种同型机制），删除行为本身不再拦（用户与智能体删掉后，**下次启动时**被补种回，也是可感知的自愈——seed 执行点在 bootstrap 启动段，A-6）；T-AG2 锁「删除 agent-config 后启动补种」。**内置名门的拆留口径（三条门逐一交代）**：SkillsService 通道现状的三条门中，**global 域「内置名不可删」门拆除**（删除不再拦，兜底为 seed 补种）；**新建门与改名门保留为管理页口径**（管理页不得新建名为 `agent-config` 的技能、不得把技能改名为内置名）；**文件直写通道不设门属有意**——智能体/用户用文件工具建删 `meta/skills/agent-config/` 不经过任何门，是否补种由 seed 目录存在性判定兜底，不依赖门的存在。
- 每轮成本：`effectiveSkills`（2 域递归列目录 + 逐技能读）与 `agentRegistry.list()` 文件化后成本结构趋同（N 次读 + N 次解析，`run-agent-turn.ts:956-971` 注释自述是前奏实 IO）；`$` 引用 hydration 每请求还会调一次 `effectiveSkills`（`attachment-hydrator.ts:243`）。增量可控，与 PRD 风险项预期一致，本方案不加缓存层（避免引入失效问题，数量级不支撑）。

**智能体**：

- **存储**：`agent_definition` 表（一行一份 JSON，`agent.sql:3-8`）迁到 `/meta/agents/{id}.yaml`（全局）与 `/projects/{pid}/meta/agents/{id}.yaml`（项目层）——**两层本迭代即生效，不做「存储形态预留」的收窄**（PRD 正文「全局与项目两层都可以有」与验收 `prd.md:217`「修改 meta/agents/ 下的定义下一次对话即生效」按两层解释）：registry 清单 = 全局文件 ∪ 各项目层文件，**合并与覆盖规则同技能域同构——项目层条目覆盖全局层的判据是文件内 `name` 展示名相同**（派发按展示名查找，被覆盖的全局条目不进合并清单、不参与展示名匹配与 task 候选；清单内标注条目所在层供管理页呈现）；`resolve-agent-for-project.ts` 的「项目智能体功能已下线」单层逻辑随两层清单恢复为两层解析。存量全部落全局层（现表无项目维度，无项目层存量）。文件格式以现成 `AgentYamlCodec`（`domain/agent/logic/agent-yaml-codec.ts`）为基础。文件化顺带让智能体定义天然获得文件历史与版本。**迁移与运行期落盘都经统一写入口**（`WriteWithRevision` 同款：content_store.put + 全局发号 + revision 行），保证步骤 12 的「head_version 有 revision 行」校验自洽（§6.1 步骤 8）。**文件命名约定需告知模型**：智能体改用通用文件工具新建 `/meta/agents/*.yaml`（项目层为 `/projects/{pid}/meta/agents/*.yaml`），文件名沿用 `agent-{编号}` 形式（现 `agent-tool.ts:251` 的 `agent-{Date.now()}` 生成逻辑随工具退役消失，约定改由文档承载）、文件名即身份需唯一、文件内 `name` 展示名唯一——该约定写进 `AGENT_CONFIG_SKILL_MD` 改写正文（变更点 32）与文件工具 description（变更点 29）。
- **身份与展示名**：文件名即身份，沿用 `agent-{编号}` 形式；文件内 `name` 是展示名，派发子代理按展示名查找（`subagent-tool.ts:158-166` 现逻辑不变），展示名需唯一。唯一性有两层保障与一层运行时兜底：经 registry 写入时撞名校验沿用（`agent-registry.service.ts:105-124`）；**文件直写 `/meta/agents/*.yaml`（智能体用文件工具）可绕过撞名校验，运行时兜底与技能侧同构**——task 按展示名查找命中多个 valid 条目（**同层内**展示名重复；跨层同名已由项目覆盖规则收敛，不产生歧义）时报歧义错误并列出候选文件路径（不做静默取第一个，歧义必须可见），写入变更点 33 并在 T-AG1 落断言。
- **general 落文件**：迁移创建 `/meta/agents/general.yaml`。这里修正 PRD 的一个前提：**全仓没有把字符串 `"general"` 写进会话 agentId 或 state 的代码路径**（general 现为运行时虚拟注入，无 id，`default-subagent-definition.ts:19-20`；会话引用要么是真实 DB id、要么为空且运行时回落 registry 首项，`agent-run-shared.ts:44-51`）。desktop 管理页有两处 UI 哨兵 `GENERAL_AGENT_ID = "general"`（`AgentEditorView.tsx:85`、`SettingsViews.tsx:766`，其注释自述前提是「真实 agent id 均为 agent-<ts> 格式，不冲突」），**mobile 智能体管理面还有两处**（`AgentList.tsx:51-52` 的 `GENERAL_ROW` 合成行——`:191` 以 `[GENERAL_ROW, ...filtered]` 拼接、`:131` 注释「内置 general 走合成、不经本循环」，数据源 `registry.listAgentIds()`；`AgentEditorScreen.tsx:40` 的 `agentId === 'general'` 只读直填分支，不读真实文件）——general 变真实 id 且 listAgentIds 固定含 general 后，mobile 列表会出现合成行 + registry 真实行重复两行、编辑器走哨兵分支读不到真实定义，四处哨兵统一随变更点 37/38 改为按真实 id 走。因此迁移要做的不是「general 字面量替换」，而是：① general 获得真实文件身份；② `listAgentIds()` 把 `general` 固定排在首位——**空值回落机制不变（回落首项），但回落目标自本次起固定为 general**：迁移前 `listAgentIds` 直通 DB 且虚拟 general 不入库（`agent-registry-list-seed.test.ts:43-49` 锁定「不含 general」）、回落的是 DB 排序最前的真实 agent，回落目标变化属**有意拍板**（与 PRD「general 落文件」的意图自洽），验收按新口径；③ 指向真实 id 的旧引用原样可用（文件沿用原 id）。三处虚拟 general 特殊分支（list 合并、upsert 拒同名、delete 用 raw wire 读名字拒删，`agent-registry.service.ts:69-82,101-104,141-158`）拆掉，但**不可删门保留并限定精确口径**：`registry.delete` 只拒绝删除**解析成功（valid）的 general** 文件（防 registry / 管理页通道误删导致空值回落语义漂移）；标 invalid（损坏）的 general 允许 `registry.delete` 删除（否则管理页「删除损坏文件」的修复路径走不通），由启动重种兜回；`fs rm` 直删 general 不经过 registry 门，由「缺失重种」兜底——**缺失重种的执行点在 bootstrap 启动段**（与 seed-builtin-skills 同段，变更点 9；repository 读侧不做写副作用）：启动时若 `/meta/agents/general.yaml` 缺失则按 `DEFAULT_SUBAGENT_DEFINITION` 经统一写入口重种。**general 文件内容不设防（有意行为，一并声明）**：`general.yaml` 的内容可被用户/智能体经文件工具或管理页改写，改写结果即新的默认回落目标；空值回落按**文件名** `general.yaml` 定位、不校验内容形状，内容可改写不影响回落定位（解析失败走 invalid 降级，见下）——这是 PRD「内置 general 落成文件」的自然结果，不做内容保护。**general 文件损坏的两个边界**：按坏文件降级标 invalid 后，`listAgentIds` 排序时让 invalid 的 general 不进入空值回落候选（退到下一个真实 agent；invalid 标记来自 list 的逐文件解析，坏文件内容不会被解析使用——否则旧「毒行终结整轮」退化成单文件版会话打不开）；desktop 管理页显示损坏标记并允许删除后由启动重种恢复。
- **坏定义降级翻转**：现状一行毒行使 `list()` 全失败并终结整轮对话（`sqlite-agent-definition.repository.ts:61-68` → `run-agent-turn.ts:917-928`），测试 `agent-registry-list-decode-error.test.ts` 锁的正是旧行为。文件化后逐文件解析：解析失败的条目跳过、在列表中标 `invalid`（不进 task 候选、不参与展示名匹配、不参与空值回落排序，管理页显示损坏标记并允许删除该文件），其余智能体正常——契约翻转，旧测试改写。
- **工具退役**：`agent` 工具（`agent-tool.ts`，list/get/create/update 四 action）整体删除；管理页（desktop IPC、mobile 服务层）改为经 `AgentRegistryService` 读写文件。desktop 直查表的 `getRawWire` SQL（`handlers/agent-registry.ts:32-39`）重写为文件读取，其上的健康检查（`AgentDefinitionWire.assess`）保留「损坏跳过并标注」语义。

### 3.5 后台维护任务收敛（统一放置与管理，不做通用任务系统）

**现在如何**：五家各写各的——`DeferredBlobGc`（9 处调用）、`DeferredFileCacheGc`（3 处）、`DeferredRevisionOrphanGc`（1 处）、`BackgroundPurge` 排队清理骨架（三端启动 + 删除动作后）、bootstrap 的 `IntegrityRepairRegistry`（只注册 EntrySequenceRepair + RefCountReconcile，`novel-master-bootstrap.ts:414`）。调用点全量清单见 explore-version.md §4。**purge 现状没有进度展示**：`BackgroundPurge.run` 的签名是 `{conn, label, listQueue, processItem}`（`background-purge.ts:56`），无任何进度回调参数；三端触发点全部不等结果（desktop `connection.ts:67-73` `void ...purgeDeleted().then` 记日志、mobile `session-lifecycle.manager.ts:43` / `project-lifecycle.manager.ts:86` / `startup-cleanup.manager.ts:23,51` 仅取 purged 计数、cli `runtime.ts:207` fire-and-forget）。PRD `prd.md:199`「沿用现有做法」的表述与代码不符，已按 §10 第 7 条修订。

**改成如何**：新建 core 域目录 `packages/core/src/domain/maintenance/`，把上述逻辑统一搬进来：

- **任务注册表**：每个任务是一个 `{ id, run(conn, batchBudget, onProgress?): Promise<{done: boolean}> }` 的幂等实现（**签名含可选 `onProgress` 进度位**：purge-deleted 逐批上报「批完成数 + purged 计数」，其余任务可不实现该参数，见下表 purge-deleted 行）。「还有什么要做」随时能从数据库现状查出来，**不建任务表、不做进度持久化、不做重试策略**（PRD `prd.md:193`、`prd.md:277` 已决「收敛 ≠ 通用任务系统」）；中断后再跑一遍即可。
- **调度器**：模块级 in-flight 集合做同名去重（安排多次 = 跑一次，验收 `prd.md:250`）；**`scheduleAfterCommit` 的实现机制照 `DeferredRevisionOrphanGc.schedule` 先例（`deferred-revision-orphan-gc.ts:47-66`）：模块级 in-flight 去重 + `setImmediate` 脱离调用栈 + 驱动 AsyncMutex 串行化**——事务回调内可安全调用、实际执行发生在事务提交之后（现有代码没有事务提交点回调机制，给 TdbcTransaction/双驱动加提交回调是另一项工程，不值得）；任务调度入口收在**锚点删除链的 service 层调用点**（repo 方法运行在事务回调内，不在 repo 层挂调度、避免分层倒挂）。**触发权收进写入层**，安排点枚举：① 凡走共享写入/替换/删除原语的链（`vfs-tree-copy`、删除服务、写入服务）提交后安排 `blob-gc` 与 `version-cleanup`；② **凡删除检查点锚点的链（回滚、截断、单条消息删除、truncateAfter / truncateMessagesAfter、purge-deleted 队列清空后）提交后统一安排 `version-cleanup` 与 `checkpoint-record-gc`**——单条消息删除不走 TruncateTail（`message.service.ts:210-230` 事务内删锚点 + 旧 sweepSession），新模型下这条链产生的孤儿版本同样要有人安排清理，把该职责收进锚点删除链的 service 层调用点最稳；**purge 链同样删除锚点行（变更点 34），队列清空后在本安排点同批安排两项**（version-cleanup 对已删前缀是 no-op，幂等无害；锚点行没了，孤儿 record 必须有人接手）；孤儿 record 随同一批安排回收，不留到下次启动（record 体积小，去重后数量有限，但安排成本为零、不必留启动兜底）；③ ZIP 导入、角色卡导入、技能整目录删除等业务链不再各自记得调 GC（PRD `prd.md:195`）。**接线时序**：安排点的接线统一在 Step 7 落地——Step 4/6 做形态改造时暂保留现有 `DeferredBlobGc` / `DeferredRevisionOrphanGc` 手调，Step 7 统一切换到 maintenance 调度并删除全部手调（避免 Step 4→7 之间出现「安排点指向尚不存在的模块」或「旧回收被提前删除」的中间态）。**「ref_count / entry_id 依赖族」（`revision-ref-count.ts`、`ref-count-reconcile.ts`、`entry-sequence-repair.ts` 及其 `IntegrityRepairRegistry` 注册点，变更点 9 子项）的删除不在此列——提前到 Step 2 / Step 4 同批完成**（mapper 的 ref_count 语句 Step 2 删、全局发号与现算引用 Step 4 落地时依赖族动机即消失，注册点同批删除以保 core 自洽），Step 7 只落新模块、统一接线切换与 purge 链改造。
- **分批执行**：每批小事务、批间让步（沿用 `infra/db-maintenance` 既有骨架纪律，`RULE.md:129` 描述的批处理形态），界面不出现长阻塞（验收 `prd.md:252`）。
- **启动全跑一遍**：bootstrap 事务外段（`novel-master-bootstrap.ts:382-424` 现在放 pack 补建 / seed / 完整性修复的位置）调用 `Maintenance.runAllAtStartup(conn)`，替代 `IntegrityRepairRegistry` 的注册点。

首批任务清单与来源：

| 任务 id | 来源（现状 → 收敛后） |
|---|---|
| `version-cleanup` | **新任务**：§3.2 的引用现算清理 + 保留上限；回滚/截断/删锚点链提交后立即安排（替代 `DeferredRevisionOrphanGc` + 回滚事务内 sweep 的「半截 GC」补丁，`truncate-tail-in-transaction.ts:20-29`） |
| `blob-gc` | `DeferredBlobGc.run`（9 处 → 写入层统一安排 + 启动） |
| `file-cache-gc` | `DeferredFileCacheGc.run`（3 处 → 同上） |
| `checkpoint-record-gc` | **新任务**：删除无锚点引用的 `checkpoint_record` 行（紧凑记录的孤儿回收；与 version-cleanup 相互独立、无先后依赖） |
| `checkpoint-backfill` | `BackfillBaselineCheckpoints.createOperation`（`backfill-baseline-checkpoints.ts:325`）——**注意：现状生产未注册**（bootstrap 只注册两个修复，`:414`），收敛时是**新挂**不是搬迁；该操作是 per-session 形态（`name` 带 `session=`、args 需 projectId/sessionId），**任务体内枚举 `chat_session` 全部会话（排除 `deleted_at_ms` 非空的软删会话——purge 队列成员不补点，否则启动期先补点、purge-deleted 又清掉，幂等无害但白做）逐个复用 decideShortCircuit / scanGap / writeGap（游标仍在 session KKV），batchBudget 控制单次处理的会话数**；每轮发送前补点（`run-agent-turn.ts:667`）与导入链补点保持不变 |
| `purge-deleted` | `BackgroundPurge` 骨架连 `SessionDataPurge` 搬入；**末尾双 GC 兜底语义保留**——现状队列清空后无条件跑 `DeferredBlobGc.run` + `DeferredFileCacheGc.run`（`background-purge.ts:72-74`，注释自述兜「标记与清理之间被杀」的项），搬入后改为安排 `blob-gc` / `file-cache-gc` 任务，与启动 `runAllAtStartup` 互为双保险；**进度回调是新增能力不是保留**：定义逐批回调（批完成数 + purged 计数）上报接口，两端（desktop / mobile）接线与 UI 呈现形态见 §10 第 7 条 |
| （退役）`EntrySequenceRepair` / `RefCountReconcile` | 全局发号与现算引用使两者的动机消失，不搬、直接退役 |

**与 PRD §9 的两处现状出入**（spec 按代码事实立论，不沿用 PRD 原句）：

1. PRD 说「ZIP 导入、角色卡导入、技能整目录删除三条链都不触发正文回收」——**与代码不符**：三条链现都在提交后调 `DeferredBlobGc.run`（`vfs-zip-io.service.ts:203`、`character-card-import.service.ts:209`、`skills.service.ts:420`，另有 `template-pull.service.ts:39,62`）。真实的缺口是：`message.service.truncateAfter` / `truncateMessagesAfter` 传 `sweepRevisions:false` 不做任何回收（`message.service.ts:440`、`message-transcript-effects.service.ts:34`）、单条消息删除与导入 shard 失败补偿路径的回收靠各链自记、以及 9+3 处调用点靠人肉记忆维护本身脆弱。收敛后按「写入原语统一安排」立论，上述缺口一并消失。
2. PRD 说启动例行维护含「检查点回填」——**现状未注册**（见上表），方案按新挂处理。

### 3.6 其余行为变化（tmp / ZIP / 复制链 / 提示词 / 刷新协议）

- **tmp**：`OVERFLOW_SINK_DIR = "/tmp"`（`overflow-sink.ts:34`）改为会话 workplace 下的 `/tmp` 段——**常量保留相对段语义，落盘前由工具运行上下文提供会话根**（与 allowedPaths 同源：`ctx` 已携带 projectId/sessionId，子代理沿用父会话根，与 `overflow-sink.ts:6-7` 现状注释一致），拼出 `/projects/{pid}/sessions/{sid}/workplace/tmp/…` 绝对路径再交给单树服务。写后 `file_cache` 键 `full:{path}` 自动跟新路径；`curl-tool.ts`、`search-tool.ts` 提示词硬编码的 `/tmp` 与工具指引同步改名（`to-nm-tool.ts` 落盘路径动态取自 sink 返回值、无 `/tmp` 硬编码，仅核对无需改动；PRD 两端波及面清单未列这条，此处补上）；`file_cache` 存量键与存量 `/tmp/*` 文件路径在迁移中处理（§6.1）。现状 `/tmp` 已在检查点覆盖内（`list-session-files.ts:19` 扫根），参与回滚语义等价，主要是改名。
- **ZIP**：对象明确为「某个 workplace 或 meta 目录下的树」。导入 = `targetDir` 子树整替换（语义不变），新增前置校验：**`targetDir` 必须落在六个合法根之一内**——`/meta`、`/workplace`、`/projects/{pid}/meta`、`/projects/{pid}/workplace`、`/projects/{pid}/sessions/{sid}/meta`、`/projects/{pid}/sessions/{sid}/workplace`（会话 meta 允许导入替换，与「meta 树」口径一致）；匹配方式 = 等于根或以「根 + `/`」为前缀。`vfs-zip-validate.ts:126` 的防误嵌套校验语义重述为「条目不得逃出 targetDir」。条目名是树内相对路径、无域前缀——现状已成立（`vfs-zip-path.ts`、`vfs-zip-validate.ts:68-70` 拒域前缀），不变。**两端缺省 targetDir 映射**（现状「缺省 ≡ /（整域）」的语义删除后，缺省 `/` 会被新校验拒绝）：desktop 全局面板 → `/workplace`、项目面板 → `/projects/{pid}/workplace`、会话面板 → `…/sessions/{sid}/workplace`（`workspace-context.ts:29` 的 `zipDirectoryPathForTarget` blank → `/` 分支改为按所在面板映射——函数定义在此文件，导出侧 `workspace-actions.ts:320`、导入侧 `App.tsx:357`、目标显示 `ImportFormModal.tsx:81` 三个消费方自动跟随）；mobile `useVfsTransfer.ts:115` 的 `targetDir: targetPath` 在根时按所在面板同样映射；技能页（两端）→ `/meta/skills/{name}` 或 `/projects/{pid}/meta/skills/{name}`。角色卡导入同批按「当前面板 workplace 根」取缺省。导出按绝对路径目录取子树。**导入链的目录规则补行**：`ensure-import-dir-rules.ts` 现以「VFS 表与 workplace 表两套 scope 键空间分开算」为前提（`:85-101` 注释自述，`:147` deps 携带 `scope: VfsScope`），被 ZIP 导入（`vfs-zip-io.service.ts:281`）、角色卡导入与文件工具补规则（`vfs-tools.ts:456` → `overflow-sink.ts:92`）消费——改形为按 targetDir 绝对路径派生目录链、以 dir_path 直接 upsert dir_rule（删除 scopeKey 双键与 deps.scope 参数），两个调用点随 setDirRule 新签名跟随。
- **项目 ↔ 会话复制**：`initialize-session-workspace.ts` / `push-session-workspace.ts`（`:34,39` 与 `:30,34`）从「跨 scope + 恒等路径映射」改为「同树前缀替换」：`replaceSubtree(/projects/{pid}/workplace → /projects/{pid}/sessions/{sid}/workplace)`，规则表复制变成目录路径前缀改写（同构目录使两侧行路径形状一致）。行为不变，实现简化。**mobile 的 pull/push 类型 `{kind:'session', sessionId}`（`hooks/vfs/types.ts:85-91`）与 `ChatConversationPanel`、`useVfsTemplateSync` 必须与规则表改形同一批落地**（被 Step 12 的规则域改造依赖，见 Step 编排）。
- **提示词与规则跟随**：workplace 目录规则、提示词 workplace 区、`assemble-workplace-display` 等只做路径坐标系跟随（PRD `prd.md:73` 明确不重写规则语义）。
- **desktop 刷新协议**：`WorkspaceMutatedPayload`（`ipc-types.ts:1208-1213`，现含 workspaceScope/projectId/sessionId）与 `PreviewFileSelection`（`:1294-1299`）以 scope 为键，scope 维度删除后改为 **`{ changedDirs: readonly string[] }`**（受影响目录的绝对路径集合）——单值 `changedDir` 对 rename 与批量写入在结构上不可表达（rename 请求只有 oldPath/newPath 无 path 字段；跨目录 rename `/a/b → /c/d` 后新旧两个父目录都要刷新）。推导规则：write / mkdir / delete 报单目录（path 的 dirname）；rename 报旧父目录与新父目录两项；batchIngest 报涉及目录的去重集合。`forward-workspace-mutated.ts:11` 的 `payloadFromRequest` 按请求类型推导；renderer 八个消费点（`App.tsx`、`ConversationPanel.tsx`、`workspace-actions.ts`、`WorkspaceTree.tsx`、`ipc/client.ts`、`ExplorerPane.tsx`、`PreviewPane.tsx`、`ShellNavProvider.tsx`）按「任一 changedDirs 命中所关心子树前缀」匹配刷新。`PHYSICAL_LIST` / `PHYSICAL_READ` 通道（`ipc-types.ts:55-56`）随物理树退役删除。
- **六个文件工具的路径口径翻修**：`vfs-tools.ts` 六工具的 description 与参数 describe 现以「工作区」为语境、`path` 描述为「工作区内文件的绝对或相对路径」（`:115`）、glob cwd「可选：相对或绝对目录」（`:351`）、write 入口注释「相对路径补 / 后规范化」（`:213`）——统一路径后「相对路径」没有参照系（模型按旧习惯传 `/大纲.md` 会落错层），PRD `prd.md:112` 明确「文件工具统一使用完整路径」。改法：六工具 description 与参数 describe 统一改为完整绝对路径口径并给示例形态（如 `/projects/{pid}/sessions/{sid}/workplace/大纲.md`）；**「相对路径补 /」的宽容入口语义删除**（resolve 只收绝对路径），不在 allowedPaths 的路径由 FilteringVfsService 报 `VFS_FORBIDDEN`。
- **desktop handlers 的 session 专用分支**：`handlers/vfs.ts` 五个 handler 内的 `LogicalPath.isSessionVfsScope(scope) && userVfsUnifiedToolTurnFlag.isEnabled()` 分支（write `:157-178`、mkdir/remove/rename 同构、batchIngest writer `:569-594`）——scope 枚举删除后，session 判据改为**路径前缀匹配 `/projects/{pid}/sessions/{sid}`**（projectId/sessionId 从请求显式携带或从绝对路径解析）；删除/重命名联动的 `deleteRules` / `renameRules` / `VfsEntryOps.deleteEntry` 的 `ruleScope` 参数（`:236,242,274,289`）改为目录/文件绝对路径；`userVfsUnifiedToolTurn` 分支语义保留不变。

## 最终项目结构

改动收敛后与 VFS 直接相关的目录形态（core 侧；`▲` 新增、`✕` 删除、`➜` 移动/重写）：

```
packages/core/
├── resources/sql/schema/
│   ├── vfs.sql                    ➜ 重写（§3.1 新 DDL；三条索引不在 canonical DDL，见落点契约）
│   ├── vfs-revision.sql           ➜ 重写（§3.2 新 DDL；idx_vfs_revision_path 同上；blob 触发器保留、迁移时按新表名重建）
│   ├── message-checkpoint.sql     ➜ 重写（锚点 + record 两表；message_checkpoint_file 删除）
│   ├── workplace.sql              ➜ 重写（dir_rule 以 dir_path、file_rule 以 path 为主键；冗余索引删除）
│   ├── skills.sql                 ➜ 微调（保留 skill_disabled_rule，注释更新；冗余索引 idx_skill_disabled_scope 删除）
│   ├── agent.sql                  ✕ 删除（agent_definition 退役）
│   └── vfs-content-pack.sql       ✕ 删除（打包遗产退役）
├── resources/sql/mapper/
│   ├── vfs-entry.mapper.xml       ➜ 重写（无 scope_key；点查/parent 等值/子树范围含根自身三类语句）
│   ├── vfs-revision.mapper.xml    ➜ 重写（全局版本 PK；按 path 查历史；ref_count 全部语句删除）
│   ├── message-checkpoint.mapper.xml ➜ 重写（锚点 + record；文件行语句删除）
│   ├── workplace-*.mapper.xml     ➜ 重写（dir_path / path 键）
│   ├── agent-definition.mapper.xml ✕ 删除（与 agent.sql 同批，Step 1；生成物 `agent_definition.mapper.generated.*` 随 gen:sql-mapper 再生移除——`find-saved-model-references.ts` 等消费方随变更点 31 改造）
│   ├── content-store.mapper.xml   ➜ 微调（pack member 语句删除）
│   └── skill-disabled-rule.mapper.xml ➜ 微调（值域改 name）
├── src/domain/maintenance/        ▲ 新增域目录
│   ├── maintenance-registry.ts    ▲ 任务注册表 + 调度器（同名去重 / after-commit 触发 / 分批 / 进度回调）
│   └── tasks/                     ▲ version-cleanup.ts、blob-gc.ts、file-cache-gc.ts、
│                                  ▲ checkpoint-record-gc.ts、checkpoint-backfill.ts、purge-deleted.ts
├── src/domain/vfs/
│   ├── logic/
│   │   ├── vfs-path-mapper.ts     ✕ 删除（LogicalPath/VfsScope 退役；normalize-path.ts 升入通用路径工具）
│   │   ├── strip-known-physical-prefixes.ts ✕ 删除
│   │   ├── agent-allowed-paths.ts ▲ 新增（§3.3 allowedPaths 生成）
│   │   ├── file-history.ts        ▲ 新增（按 path 列版本序列 + 单文件还原入口）
│   │   ├── write-with-revision.ts ➜ 重写（全局发号 + source 参数 + 同文短路保留）
│   │   ├── vfs-tree-copy.ts       ➜ 重写（同树前缀替换；提交后安排维护任务）
│   │   ├── revision-ref-count.ts / ref-count-reconcile.ts / deferred-blob-gc.ts ✕ 删除（职责入 maintenance）
│   │   ├── entry-sequence-repair.ts ✕ 删除
│   │   └── pack-codec.ts          ➜ 保留至 Step 18（真机库迁移验证）通过、随 Step 20 cleanup 删除——迁移体步骤 9 的打包抽回依赖读侧解出明文（content-store put 的 wasPacked 抽回路径，sqlite-vfs-content-store.ts:56-77）
│   │   # 注：deferred-revision-orphan-gc.ts 实际位于 domain/message-checkpoint/logic/，
│   │   #       deferred-file-cache-gc.ts 实际位于 domain/session-kkv/logic/，两处标注 ✕ 删除（职责入 maintenance）
│   ├── ports/vfs-io.port.ts / vfs-service.port.ts ➜ 收缩（参数去 scope、类型收缩，变更点 12）
│   ├── repositories/
│   │   ├── vfs-entry.port.ts / vfs-revision.port.ts ➜ 收缩（scope 参数消失；ref_count 方法删除；新增按 path 历史）
│   │   └── impl/sqlite-vfs-entry.repository.ts / sqlite-vfs-revision.repository.ts ➜ 重写
│   │   #   impl/scope-prefix-helpers.ts ✕ 删除——实际位于 repositories/impl/（G-27 勘误，原树误列在 logic/ 段）；
│   │   #   range 后继计算内联进 mapper 语句构造；normalize-path.ts 同在此目录（升入通用路径工具，见 logic 段注）
│   └── content-store/impl/sqlite-vfs-content-store.ts ➜ 微调（member 分派与抽回逻辑删除，纯 blob）
├── src/domain/message-checkpoint/ ➜ capture 紧凑记录 / rollback 按路径恢复 / 指针表 repo 删除；
│   │   #   deferred-revision-orphan-gc.ts ✕ 删除；
│   └── logic/backfill-baseline-checkpoints.ts / detect-missing-revisions.ts / resolve-reconcile-paths.ts
│                                   ➜ 适配（指针表 API 改 checkpoint_record 读侧；per-session 操作形态保留）
├── src/domain/session-kkv/logic/deferred-file-cache-gc.ts ✕ 删除（职责入 maintenance）
├── src/service/vfs/
│   ├── internal-vfs.port.ts / impl/vfs-io.service.ts ✕ 删除（由 vfs.service.ts 收编，变更点 12）
│   ├── impl/scoped-vfs.service.ts ✕ 删除
│   ├── impl/physical-vfs.service.ts ✕ 删除
│   ├── impl/physical-vfs.port.ts  ✕ 删除
│   ├── impl/filtering-vfs.service.ts ▲ 新增（§3.3 可见性过滤）
│   ├── impl/vfs.service.ts        ➜ 成为唯一树服务
│   └── impl/vfs-zip-io.service.ts / vfs-batch-io.service.ts / revision-aware-vfs.service.ts ➜ 适配绝对路径
├── src/domain/workplace/          ➜ 规则键改 dir_path / path；workplace-scope.ts 删除；port/types/create-workplace-service 同步
├── src/domain/skills/             ➜ skill-name.ts 双口径（窄正则新函数 + 宽正则保留）+ skill.schema.ts 加 displayName
├── src/domain/agent/
│   ├── repositories/impl/sqlite-agent-definition.repository.ts ✕ 删除
│   └── repositories/impl/file-based-agent-definition.repository.ts ▲ 新增（读 meta/agents/*.yaml，坏文件降级，general 不可删门）
├── src/domain/tool/builtin/
│   ├── agent-tool.ts              ✕ 删除
│   ├── skill-tool.ts              ➜ 缩减为仅 load
│   └── overflow-sink.ts           ➜ OVERFLOW_SINK_DIR 改 workplace/tmp 相对段 + 会话根拼装
├── src/bootstrap/
│   ├── schema-migrations/vfs-unified-path-v1.ts ▲ 新增迁移
│   ├── skills/seed-builtin-skills.ts ➜ AGENT_CONFIG_SKILL_MD 改写为文件管理指南（含 frontmatter description）、AGENT_CONFIG_SEED_VERSION 3→4
│   └── novel-master-bootstrap.ts  ➜ SCHEMA_BOOT_VERSION bump、align 后索引收口三条、启动维护段改 Maintenance.runAllAtStartup、启动段补 general.yaml 缺失重种、pack 补建段删除（Step 1 同批）
└── test/                          ➜ 见 §8
```

两端（desktop / mobile；改动面，文件级清单见 §5；完成判据：scope 类型删除后全仓 tsc 清零）：

```
apps/desktop/src/main/ipc/
├── resolve-vfs-scope.ts           ✕ 删除（含 session→project 陷阱映射 :28-30）
├── handlers/physical.ts           ✕ 删除（真实树后无只读拼接域；PHYSICAL_LIST/PHYSICAL_READ 通道同删）
├── forward-workspace-mutated.ts   ➜ 载荷改 {changedDirs}
├── handlers/vfs.ts                ➜ 单树 handler；session 判据改路径前缀；规则联动参数改绝对路径
├── handlers/workplace.ts          ➜ 去.ResolveVfsScope 分派，改路径参数
├── handlers/agent-registry.ts     ➜ 直查表 SQL 改文件读取
└── shared/ipc-types.ts            ➜ VfsScopeRequest 家族改 {path}；WorkspaceMutatedPayload / PreviewFileSelection 改形
apps/desktop/src/main/runtime/      # types.ts（:42-43,82-83）六个域工厂 + physicalVfs() + workplace(scope) 收敛为单一 vfs()（与 mobile 同构）；
│   └── create-desktop-runtime.ts   #   create-desktop-runtime.ts（:20,209-220）五个 createScoped + createPhysical + WorkplaceServiceFactory.create 跟随（A-2）
apps/desktop/src/main/services/     # vfs-zip.service.ts（:9,35）/ vfs-character-card.service.ts（:8,23）/ vfs-batch.service.ts（:10,123）
│                                   #   scope: VfsScope 参数改绝对路径；user-vfs-turn-execute.service.ts（:6）转出 LogicalPath 改形（A-2）
apps/desktop/shared/logic/vfs.ts    # 再导出 VfsScope 与 formatVfsErrorForUser(scope)（:14,17,19）➜ 随 VfsScope 退役改形（A-2）
apps/desktop/renderer/             # scope 消费面 14 文件（grep WorkspacePanelScope|workspaceScope 实测，
│   #   本会话复核命中 14：chat-link-route / SkillDetailView / SkillsManageView / NewSkillModal /
│   #   WorkspaceHeaderActions / WorkspaceTree / preview-tab-sync / workspace-context / ipc/client /
│   #   ExplorerPane / PreviewEditorTabs / PreviewPane / preview-tab-utils / ShellNavProvider；
│   #   state/nav-workspace.ts 不命中该 grep，其 WorkspaceScope 联合类型随面板合一在本节一并改形）：
├── ExplorerPane.tsx / PreviewPane.tsx（:45-48 第二份陷阱映射同删）/ WorkspaceTree.tsx
│   / preview-tab-utils.ts / ShellNavProvider.tsx ➜ 三棵树并成一棵，tab 键改纯路径
├── chat-link-route.ts / SkillsManageView.tsx / NewSkillModal.tsx / preview-tab-sync.ts /
│   workspace-context.ts / WorkspaceHeaderActions.tsx / ipc/client.ts / PreviewEditorTabs.tsx /
│   features/settings/SkillDetailView.tsx ➜ 同批适配
├── features/settings/AgentEditorView.tsx:85 / SettingsViews.tsx:766 ➜ GENERAL_AGENT_ID 哨兵改真实 id 语义
└── state/nav-workspace.ts         ➜ WorkspaceScope 联合类型退役（面板合一）
apps/mobile/src/                   # VfsScope/scopeKind 消费面（grep 实测 27 文件，见下）：
├── runtime/types.ts               ➜ 六个域工厂（globalVfs/projectVfs/sessionVfs/globalMetaVfs/projectMetaVfs/physicalVfs，
│   │   #   :77-84）收敛为单一 vfs()
├── screens/stack/FileEditorScreen.tsx ➜ scopeKind 五分支删除，绝对路径
├── screens/stack/GlobalTemplateScreen.tsx ➜ 改为通用文件浏览器入口
├── lib/repository/port/vfs.port.ts（ruleScope 删除）/ vfs-io.port.ts（scope 删除）及其 impl、
│   lib/manager/vfs-entry.manager.ts、lib/manager/user-vfs-turn.manager.ts、lib/service/files/files.service.ts、
│   lib/service/skills/skills.service.ts、lib/components/chat/{ChatConversationPanel,ChatTabProvider,WorkspaceVfsBrowser}.tsx、
│   lib/hooks/chat/useChatTabScope.ts、lib/hooks/vfs/types.ts、lib/hooks/vfs/useVfs{DirNavigation,EntryActions,Transfer,TemplateSync}.ts、
│   components/vfs/{FileMarkdownPreview,file-annotate-gate}.ts*、navigation/types.ts:59（scopeKind 类型）、
│   FileReferencePicker、NewSkillModal、SubagentSessionScreen、VfsMoveDirPicker
│   # 以上与本节其余 mobile 条目合计 = grep "VfsScope|scopeKind" apps/mobile/src 实测 27 文件，全部同批适配
└── screens/stack/SkillDetailScreen.tsx:101 / SkillsSettingsScreen.tsx:210
│   #                              ➜ 写死 /meta/skills 两处 + components/skills/NewSkillModal.tsx:175（ZIP targetDir），
│   #                                共三处改绝对路径（字符串相同，域语义消失）
apps/cli/                         ✕ 整体删除（2026-12-05 用户拍板：命令行应用不再维护；77 文件约 8700 行。
                                  #   独立 Step 见变更点 39 / Step 16：删目录 + 清理根 tsconfig.json paths、knip.json、
                                  #   .github/workflows/ci.yml、package-lock.json、tools/nm-style/known-false-positives.json
                                  #   等外部引用 + 更新 README/usage 指引。原「cli 适配」条目全部作废）
```

## 变更点清单

每条一个文件（组），写清「改什么」。标注 ✸ 的条目有配套测试翻修（§8）。

**Schema 与生成物**

1. `packages/core/resources/sql/schema/vfs.sql` — 按 §3.1 重写；删 `content` 死列（验收 `prd.md:240`）、`scope_key`；`idx_vfs_entry_parent` **不进 canonical DDL**（落点 = 迁移体 + bootstrap 收口点，§3.1）；不依赖 `ALTER TABLE DROP COLUMN`（重建表路线，§6.0）。
2. `vfs-revision.sql` — 按 §3.2 重写；`ref_count` 列与 `CHECK` 删除；三个 blob 触发器保留语义、迁移时按新表名重建；`idx_vfs_revision_path` 同样不进 canonical DDL；**原 `idx_vfs_entry_content_hash` 部分索引（现 `vfs-revision.sql:55-56`，建在 vfs_entry(content_hash)）保留语义并并入同一落点契约**——它依附旧 vfs_entry、步骤 4 DROP 旧表即消失，而 blob 触发器 DELETE/UPDATE 分支的守卫 `NOT EXISTS (SELECT 1 FROM vfs_entry WHERE content_hash = …)`（`:39,:50`）依赖它，丢失则守卫每次全表扫。
3. `message-checkpoint.sql` — 锚点表加 `record_hash`；新增 `checkpoint_record`（无 root_path）；`message_checkpoint_file` 从 canonical DDL 删除。
4. `workplace.sql` — `workplace_dir_rule` 主键改 `dir_path TEXT PRIMARY KEY`（目录路径）、`workplace_file_rule` 主键改 `path TEXT PRIMARY KEY`（**文件路径**，真机库实测样例全为文件行；`workplace-types.ts:77` 的 file rule 字段即 `path`）；删除 `idx_workplace_dir_scope` / `idx_workplace_file_scope`（与主键重复，`:22,24`）。
5. `skills.sql` — 删除 `idx_skill_disabled_scope`（`:10`，同样与 PK 前缀重复）；表结构与列名不动，值域语义改 `name`；`skill-disabled-rule.mapper.xml` 的语句值域同步改 name（本变更点无独立 Step，归 Step 9 认领，G-6）。
6. `agent.sql`、`vfs-content-pack.sql` — 从 canonical DDL 删除（迁移负责抽回与删表；pack **读侧**代码保留至 Step 18；**bootstrap 的 pack 幂等补建段（`novel-master-bootstrap.ts:382-394` 与其 `:40,:173` 的 import）随本步同批删除**——生成物不再导出 `VFS_CONTENT_PACK_SCHEMA_STATEMENTS` 后 bootstrap 三处引用编译红，违反「Step 3 起 core 自洽」纪律；补建段删除不影响迁移验证：老库 pack 表已由历史版本建出、迁移体步骤 9 的 DROP 用 `IF EXISTS` 兜底，步骤 9 抽回依赖的是 pack 读侧 codec 而非建表段）。
7. `SCHEMA_BOOT_VERSION` bump（现 22 → 23，`novel-master-bootstrap.ts:166`）+ `assertMinimumBaseline` 探测更新——**五域形态（存在 `vfs_entry.scope_key` 列）不再触发 fail-fast，放行至其后 runPending 里的迁移**（该函数现有探测分支全部 fail-fast（`:264-327`），「需走迁移」的意图与现有行为模式相反，照旧实现会把五域库拦死）；仅保留更老形态（探测组按 `assertMinimumBaseline` 现状实际清点，现为 7 组，S-10 修正表述）的 fail-fast。配套 T-MIG5。
8. 新增 `packages/core/src/bootstrap/schema-migrations/vfs-unified-path-v1.ts` 并登记进 `SCHEMA_MIGRATIONS`（现空阵列，`index.ts:48`）；新装库（新 DDL 直接建出新形态）迁移自检为 no-op 并登记（幂等，§6.1）。
9. `novel-master-bootstrap.ts` — align 后收口点追加三条 `CREATE INDEX IF NOT EXISTS`（idx_vfs_entry_parent / idx_vfs_revision_path / idx_vfs_entry_content_hash，照 `:371-374` 先例；**本子项由 Step 3 认领**——与其 core 自洽同批，新装库与内存测试库的索引靠它建出，T-LS1a 的 EXPLAIN 断言随之可绿）；启动维护段改挂 `Maintenance.runAllAtStartup`；**启动段补 `/meta/agents/general.yaml` 缺失重种（与 seed-builtin-skills 同段，§3.4 拍板）**；**种子段补根行 `/`（path='/'、entry_kind='directory'、parent_path 空串、head_version=0）——canonical DDL 只建表不插行，新装库的根行由本种子段创建，与迁移体步骤 4 的补种同口径（迁移库同样补根行）；T-LS1b 断言随本子项在本步（Step 7）可绿**；pack 幂等补建段删除（`:382-394` 与 `:40,:173` import——**由 Step 1 与 canonical DDL 删除同批认领**，见变更点 6）；`IntegrityRepairRegistry` 装配删除（`:414`——**由 Step 4 认领**：全局发号与现算引用在 Step 4 落地，EntrySequenceRepair / RefCountReconcile 的动机即消失，类与其注册点同批删除以保 core 自洽，M1-35）。
10. 全部受影响 mapper xml 重写后跑 `npm run gen:sql-mapper -w @novel-master/core` 再生 `src/infra/sql-template/generated/*`（**`agent-definition.mapper.xml` 已随 Step 1 删除的，其生成物 `agent_definition.mapper.generated.*` 在本步再生时移除，消费方见变更点 31**）。

**core 路径与服务**

11. `vfs-path-mapper.ts`、`scoped-vfs.service.ts`、`physical-vfs.service.ts`、`vfs-service-factory.ts`、`scope-prefix-helpers.ts`、`strip-known-physical-prefixes.ts` — 删除；`VfsScope` 类型从公共端口全部撤除（`test/package-exports/snapshots/public-vfs-allowlist.json`、`public-workplace-allowlist.json`、`public-message-checkpoint-allowlist.json` 同步更新——快照测试锁导出面，漏改 CI 红）。
12. `vfs.service.ts`（默认实现）— 收编为唯一树服务；`filtering-vfs.service.ts` 新增；**消费文件认领口径从「`LogicalPath.` 调用面 30 文件」（explore-store.md §2.2 的口径）扩为「core 内全部 import vfs-path-mapper 的文件」——本会话实测 44 个（含 `.js` 后缀与相对路径 import 语句），其中 17 个为 type-only / 导出壳形态（无 `LogicalPath.` 值调用，`grep -L "LogicalPath\."` 实测；均为调用面清单之外的文件，如 `workplace-types.ts`、`restore-path-model.ts`、`agent-runner.ts`、`run-agent-turn.ts`、`internal-vfs.port.ts`、`vfs-io.service.ts`、`vfs-io.port.ts`、`vfs-service.port.ts`、`format-vfs-error-for-*.ts`、`vfs-entry-ops.ts`、`public/vfs.ts` 等），适配同样是删 import / 改类型标注的机械工作；`internal-vfs.port.ts` 与 `vfs-io.service.ts` 在 scoped-vfs 退役后由 `vfs.service.ts` 收编（scoped 壳的内部端口随之合并）；`domain/vfs/ports/` 的 `vfs-io.port.ts` / `vfs-service.port.ts` 参数去 scope、类型收缩**；**`workplace-types.ts` 的 `WorkplaceScope = VfsScope` 别名过渡形态**：Step 3 本地定义同名过渡类型（键位助手 `workplace-scope.ts` 同批本地化），Step 12 随规则表改形删除——文件在两步间的分工是「Step 3 解除对 mapper 的 import、Step 12 做键形语义改造」；以上全部**由 Step 3 认领**（Step 3 删除 mapper 后这批文件编译红，机械替换不依赖后续 Step 的语义改造，随 Step 3 同批完成使 core 自洽——workplace 规则域除外，见 Step 3 边界）；六个文件工具的 description / 参数 describe 同批翻修为完整绝对路径口径并删「相对路径补 /」宽容入口（§3.6，本条同样在 Step 3 认领）。**不 import vfs-path-mapper 但消费 scope 的文件一并改形（点名，防漏网）**：`WorkplaceScope` 别名（`workplace-types.ts` 的 `= VfsScope`）的直接消费方中不经 mapper 的 9 个文件——`workplace-file-tree.ts`、`workplace-rule-engine.ts`、`workplace-tree.ts`、`workplace-scope.ts`、`public/workplace.ts`、`initialize-session-workspace.ts`、`push-session-workspace.ts`、`create-workplace-service.ts`、`workplace.port.ts`——均属 workplace 规则域或其调用方，随 Step 12 / 变更点 35、17 的键形改造同批改形（两个复制链调用方与 `ensure-import-dir-rules.ts` 已分别在变更点 35 / 17 点名），`public/workplace.ts` 的导出壳随 allowlist 快照同步。**另有四个不 import mapper、以 scopeKey 字符串位消费 scope 的文件一并改形（M3-15 补充点名）**：`domain/vfs/logic/ensure-parent-dirs.ts`（`findByPath` / `insertDirectory` 的 scopeKey 首参随 Step 3 port 重写去除）、`domain/vfs/logic/parent-dir.ts`、`domain/message-checkpoint/logic/backfill-missing-revision.ts`（deps.scopeKey 去除）、`domain/vfs/model/vfs-entry.ts`（模型字段 scopeKey 删除，path 即身份）。**`ParentDir.isStorageRoot` 的物理挂载形态豁免改写为 `/` 判定**（`parentPath === '/'` 即存储根；现实现 `parent-dir.ts:47-59` 匹配 `/template`、`/projects/{pid}/template`、会话挂载三组正则）——取舍：改写而非删除，消费方（`ensure-parent-dirs.ts:25`、`vfs.service.ts:38,71`）仍需「到根为止」的判定；三组物理挂载正则随新模型删除（新模型各级均为真实目录行、全树仅一个根 `/`，无虚拟挂载父目录可匹配，保留即死代码）；ensure-parent-dirs 的逐级建目录链随之在 `/` 处停止（根行由 bootstrap 种子段 / 迁移体步骤 4 补种，见 M3-15③）。
13. `sqlite-vfs-entry.repository.ts` + `vfs-entry.port.ts` — 点查/等值 parent 列目录/范围子树（含根自身等值分支）三类语句；`reviveEntryAtVersion` 改按路径复活；`renamePrefixInScope` / `renamePathInScope` 改同树前缀改写（path + parent_path 双列同 UPDATE，规则表改写与 §3.2 的 rename 版本行发号在同一事务）；**parent_path 不作调用方参数**——insert 语句内按 dirname 表达式派生、rename/子树搬移在同一条 UPDATE 内随 path 前缀改写派生（§3.1「不构成新的手工账本」口径的落点），写入点之外无人手工维护该列。
14. `write-with-revision.ts` — 全局发号、`source` 参数（含 `rename`）、同文短路保留（`write-same-content-shortcircuit.test.ts` 的语义平移；rename 不走短路，见 §3.2 契约）；`seed-live-head-revisions.ts` 改纯版本播种且**职责收窄为只服务 replaceSubtree 链**（ZIP / 角色卡 / 项目复制）——fork/copy 的版本行唯一执行主体是 `ForkCopySeeder.prepareTarget`（变更点 19），现「`(entryId,version)` 已存在跳过」的防双建去重（`seed-live-head-revisions.ts:49-53`）在全局发号下天然失效，靠单一执行点保证同一链上不双建版本行。
15. `revision-aware-vfs.service.ts` — 删除墓碑 / resetHead / hardDelete / rename 各链去 ref 维护；hardDelete 的「删 ref_count≤0 行」步骤改为「**按路径范围删无引用版本行**——引用判定与 version-cleanup 同口径（非当前版本 ∧ 不被存活锚点 record 引用，按 version 单键），**被存活锚点引用的版本行保留**」：hardDelete 的生产消费方是工具轮次失败补偿链（删「快照外路径」），其路径的历史版本可能仍被早期检查点引用，无脑按路径删全部版本会把仍可回滚到的内容连带 blob 一起回收，违反验收 `prd.md:227`（blob 触发器接管回收）；**rename 链按 §3.2 契约改为「entry 前缀改写 + 受影响文件全局发号新建 active 版本行（source='rename'）+ head 推进」**（现状「revision 零操作」，`vfs-rename-primitive.ts:4-6,29`）。
16. `vfs-tree-copy.ts` — replaceSubtree / sweep 改同树前缀形态；`:380-384` 的「三条链从不调 blob GC」注释与其前提一起消亡（提交后由原语安排 `blob-gc`）。
17. ZIP / 批量 / 角色卡导入三服务（`vfs-zip-io.service.ts`、`vfs-batch-io.service.ts`、`character-card-import.service.ts`）+ `vfs-zip-validate.ts` + **`ensure-import-dir-rules.ts`**（绝对路径 targetDir、六根白名单校验（§3.6）、防嵌套语义重述；提交后安排维护的接线统一在 Step 7 切换，本步暂保留现有 DeferredBlobGc 手调）。**该文件的目录规则补行拆两段落地**：Step 4 只做 targetDir/白名单/防嵌套，upsert 形态暂维持旧签名（**仅 workplace 半边**；deps.scope 与 scopeKey 双键保留，G-7）；「补行改 dir_path 直 upsert + 删 deps.scope 参数」依赖 Step 12 的 setDirRule 新签名，**归 Step 12 认领**（两个调用点 `vfs-tools.ts:456` 与 `overflow-sink.ts:92` 的 ensureDirRulesForNewPath 随新签名跟随，Step 3 对 overflow-sink 只动常量与拼装、不动其补规则调用）。**Step 3～11 过渡期形态（G-33）**：Step 3 撤除 `VfsScope` 类型并删 mapper 后，deps.scope 以本地过渡类型承载（同 `workplace-types.ts` 的 `WorkplaceScope` 别名先例），workplace 侧键（`WorkplaceScope.key`）随键位助手本地化保留；VFS 侧 scopeKey（`vfsRepo.listDirectoryPathsUnderPrefix` 首参）随 Step 3 的 vfs-entry.port 重写一并去除——**「旧签名保留」仅指 workplace upsert 一半**；本文件因此归入 Step 3 的暂红豁免面，随 Step 12 收口。
18. `overflow-sink.ts` — 常量改 `workplace/tmp` 相对段 + 会话根拼装（§3.6）；`curl-tool.ts`、`search-tool.ts` 的提示词 / 指引同步（`to-nm-tool.ts` 无 `/tmp` 硬编码、落盘路径动态取自 sink 返回值，仅核对）。
19. `fork-copy-seeder.ts` — prepareTarget 改为「复制树后按全局发号为每个目标文件新建 revision 行（content_hash 复用源 blob），record 引用新号」（§3.2 契约）；现有 `version: head.headVersion` 的源号沿用与 refCount=1 播种删除。

**检查点与回滚** ✸

20. `message-checkpoint.service.ts`（capture）— 一次子树扫描（workplace 子树）+ payload 构建 + 去重落库；空树不建点语义保留。
21. `sqlite-message-checkpoint.repository.ts` — insertCheckpoint / seedCheckpoints / deleteCheckpoints* 全部重写；ref 聚合 SQL 删除；新增 record 存取与「存活锚点 DISTINCT record_hash」查询。
22. `backfill-baseline-checkpoints.ts`、`detect-missing-revisions.ts`、`resolve-reconcile-paths.ts` — 三个消费指针表 API 的文件适配（改读 checkpoint_record；per-session 操作形态保留，任务化见 §3.5）。
23. `message-rollback.service.ts` + `resolve-target-tree.ts` + `restore-path.ts` + `revive-deleted-entry.ts` — plan 段不再做 live 全树扫描（目标树来自记录）；**文件面乐观锁改用版本号快照，比对面收窄为锚点会话 workplace 子树**——plan 段单行查询记录 `SELECT MAX(version) FROM vfs_revision WHERE path >= 子树根||'/' AND path < 后继(子树根||'/')`（后继定义见 §3.1，走 `idx_vfs_revision_path` 仍是单行查询），事务内重读比对：子树内任何写入/删除/rename 都会推高该子树 MAX（同文短路不产生新版本故不误报）；**不取全库 MAX**——其他会话的写入与本会话回滚无冲突，全局号会把并发会话的正常写入误报成冲突、让回滚在多会话并行时反复放弃重试。**消息面观测量**：plan 段记录 `afterSeq` 与其后消息 **id 序列**（`listIdsAfterSeq` 同款），事务内重读**逐 id 比对**——只比行数挡不住「间隙删一条又新增一条（行数不变、id 漂移）」，现状 tailIds 断言（`:223-241`）正是为此存在，逐 id 才能把这类间隙判为冲突放弃重试、避免把用户新发的消息静默截断。文件级 diff 基于事务内单次扫描的 live 快照，扫描范围同为锚点会话 workplace 子树（`SessionFiles.listHeads` 的前缀 `/` 改为锚点会话的 workplace 根，按 §3.2 的运行时推导口径，会话 meta 不参与任何回滚集合）；恢复按路径；**回滚中「删除 targetTree 之外的 live 文件」发墓碑版本行、`source='rollback'`**（删除也是版本，PRD `prd.md:133/153`；「回滚恢复不产生版本」特指把指针拨回的那一半，见 §3.2）；提交后安排 `version-cleanup` 替代 `DeferredRevisionOrphanGc.schedule`（`:293`；**接线时序见 Step 6/7**）。
24. `truncate-tail-in-transaction.ts` — `sweepRevisions` / `deferGlobalOrphanGc` 参数删除（截断只删消息与检查点锚点，版本交给清理任务）；`message.service.ts:440` 与 `message-transcript-effects.service.ts:34` 的缺口就此消除；`message.service.ts` 单条删除链（`:210-230`）改为「删锚点 + 提交后安排 version-cleanup 与 checkpoint-record-gc」（与 §3.5 安排点②对齐）。
25. `fork-copy-seeder.ts` — 播种改「prepareTarget 新建目标会话 revision 行（仅 workplace 子树，meta 不复制不进 record）+ 全部锚点指向同一 record_hash」（§3.2 契约与范围拍板）。

**访问规则**

26. `agent-allowed-paths.ts` 新增；`run-agent-turn.ts` 主/子两处装配点（现 `:1057`、`:1505` 附近）接入 FilteringVfsService + allowedPaths；**`chat-service-factory.ts` 不在接入清单**——该处 toolCtx 属 `DefaultUserVfsTurnService`（`:199-214`，现注释自述「默认不限制语义」），是用户界面编辑走工具链的通道而非智能体链路，按 §3.3 拍板维持不限制（allowedPaths 保持 undefined、ctx.vfs 注入 raw 单树服务，不注入 FilteringVfsService）；`builtin-tool-context.ts:212-220` 的缺陷清单注释更新为已修状态、`:202-205` 一带 allowedPaths 字段注释的「相对 session root 前缀」语义同步改写为绝对路径口径；**`error-codes.ts` 登记 `VFS_FORBIDDEN` 新码位（102 段）+ core i18n 文案（现码表无此码；两端错误映射随各端收口步 Step 14/15 跟随）**。
27. `tool-path-policy.ts` — 补 `options.cwd` / `options.pathPrefix` 抽取、删 `filePath`、前缀比对前 normalize（`Path.hasPrefix` 段边界保留）；`tool-runner.ts` 调用点不变。

**技能与智能体** ✸

28. `skill-name.ts` — **双口径拆分**：`SkillName.validate` 及新建/迁移校验换窄正则 `[a-z0-9-]{1,64}`；`SKILL_NAME_PATTERN_SOURCE` / `SKILL_NAME_PATTERN` 宽字符集原样保留（`attachment-scanner.ts:69` 与 `public/skills.ts:37`、`apps/desktop/shared/logic/skills.ts:12` 消费）；`skill.schema.ts` 加可选 `displayName`。
29. `skills.service.ts` — 双名查找（展示名 → name）、listSkills 把「name ≠ 目录名」纳入 invalidReason、管理页改 name = renamePrefix + frontmatter 重写（最小能力，PRD `prd.md:278`）、`skillsIndex`（`agent-runner.ts:156-163`）加展示名字段与命名规范说明；**展示名贯通（M1-38/M1-39）**——`skillsIndex` 条目的展示名直接进 `PromptSkillIndexEntry`（`domain/prompt/model/prompt-render-context.ts:12`，**加必填 `displayName` 字段**，缺省回落 name 由构造侧填实），desktop `apps/desktop/src/main/services/prompt-preview.service.ts` 与 mobile `apps/mobile/src/services/prompt-preview.service.ts` 两个构造点同步（两处均从 `effectiveSkills` 构造索引，随字段必填补值）；**displayName 可编辑（A-1）**——`SkillInfoChanges` 扩 `displayName` 字段、管理页保存链（`updateSkillInfo`，`skills.service.ts:437-536`）的 frontmatter 重写带上 displayName 并落 §3.4 的两条保存校验（不得含 `/`、空白与 `.` 开头；与现存展示名查重）、desktop 与 mobile 管理页表单加 displayName 编辑框；**VFS 访问坐标改形**——`skills.service.ts` import `VfsServiceFactory`（`:36`，该工厂在变更点 11 删除）并直接 new 两个 repository 传字符串 scopeKey（`:401` sweep、`:554-555` skillDirExists），改用单树 VfsService + 绝对路径；`skill-paths.ts` 两域根改绝对路径坐标（global `/meta/skills`、project `/projects/{pid}/meta/skills`）；`create-skills-service.ts` 装配跟随（被 seed-builtin-skills 消费）——该文件不 import vfs-path-mapper、不在变更点 12 的 import 面口径内，**归 Step 9 认领**；文件工具 description 补「新建技能用合规 name 建目录」**与「新建智能体定义文件用 `agent-{编号}` 文件名、文件名即身份、name 展示名唯一」两条命名约定**（`vfs-tools.ts` schema 文案处，§3.4）。
30. `skill-tool.ts` 缩减为只剩 load——**删除 action 字段**（PRD 已决「不再有动作字段」，`prd.md:119,266`；inputSchema 收成仅 `name` 一个参数，`SKILL_TOOL_NAME = "skill"` 工具名不变以免牵连 resolve-agent-tools 摘除逻辑与错误码 toolName 引用）；`attachment-scanner.ts` token 正则不动、解析改为双名匹配、seen 集合统一存 name；`attachment-hydrator.ts` 读取生效副本改绝对路径、**skillNames 集合与 token 匹配按双名归一（归一目标 name，与去重键同键）**——迁移后 `$中文名` 引用先按展示名命中再归一 name，否则 hydration 报「技能不存在」（`attachment-hydrator.ts:242-248`，A-4）。
31. `sqlite-agent-definition.repository.ts` 删除；`file-based-agent-definition.repository.ts` 新增（逐文件解析、invalid 降级、general 不可删门；general 首位排序且跳过 invalid；**清单合并全局与项目两层——读 `/meta/agents/*.yaml` ∪ 各项目 `/projects/{pid}/meta/agents/*.yaml`，项目层条目按展示名覆盖全局层（§3.4 合并规则），`resolve-agent-for-project.ts` 的「项目智能体已下线」单层逻辑随两层清单恢复为两层解析**）；**`list()` 条目形态补 invalid 标记**（如 `{ def, fileName } | { invalid, fileName, reason }`，`agent-definition.port.ts:20` 现签名 `list(): Promise<Result<readonly AgentDefinition[], AppError>>` 无此字段——端口签名变更，`public-agent-allowlist.json` 快照同步）；`agent-registry.service.ts` 拆三处虚拟 general 分支（不可删门改造后保留在 delete）；`agent-run-shared.ts` 回落语义核对（首项 = general）；**`domain/provider/logic/find-saved-model-references.ts` 的 `agent_definition` 扫表段删除（`AgentDefinitionSql.listAgentPrompts` import、`AgentDefinitionRow` 行类型与解析循环，`:11,:19-22,:67-79`）——改为扫描 `/meta/agents/*.yaml` 与 `/projects/{pid}/meta/agents/*.yaml` 文件内的 `model` 字段（YAML 解码后取 `model`，引用位置标注文件路径），逐文件解析失败跳过不炸守卫（沿用本文件 `safeParseRecord` 的「脏数据不炸整个守卫」纪律，守卫不丢）**；**「损坏标记 + 允许删除损坏文件」的管理页契约仅 desktop 承载**（desktop renderer 有 invalid 展示分支可复用；mobile 管理面只读跟随 registry，get 失败按现兜底显示裸 id，不加删除损坏文件的入口）。
32. `agent-tool.ts` 删除；`resolve-agent-tools.ts` 中 agent 工具相关硬规则（mode/depth 摘除）只余 task；相关提示词说明删除（验收 `prd.md:219`）；`seed-builtin-skills.ts` 的 `AGENT_CONFIG_SKILL_MD` 改写为面向「直接编辑 meta/agents/*.yaml 文件」的管理指南——**agent 工具操作段整段删除（含 `tools: { deny: ["agent"] }` 进阶示例与「不提供删除动作」注意事项段；tools 字段说明保留但示例工具名换为现存工具如 `deny: ["curl"]`；删除语义改写为文件化口径：rm 文件即删，general 与 agent-config 的不可删门/重种约束见 §3.4）**；**frontmatter 的 `description` 同步改写**（现文指向「agent 工具 create/update 前先读」，`seed-builtin-skills.ts:50`，经 skillsIndex 每轮进提示词，不改则重种后模型仍看到退役工具指引）；**正文包含文件命名约定**——`agent-{编号}` 格式、文件名即身份需唯一、文件内 `name` 展示名唯一；`AGENT_CONFIG_SEED_VERSION` 3→4 触发重种（`:143` 台账机制）+ seed 快路径补「agent-config 目录缺失时补种」（§3.4 拍板）。
33. `subagent-tool.ts` — run 期候选查找过滤 invalid；**`run-agent-turn.ts` 主/子两处装配点的 `callableAgents` 预算（现 `:941-944` 附近）同样排除 invalid 条目**（否则 invalid 名字仍进 task 的 description 候选文案，模型调用后才报未找到）；**description 的访问范围文案改写**——现文「子代理只能访问当前会话工作区文件（与父会话同一 VFS 视图）」（`subagent-tool.ts:133`）在新规则下是错误指引，改为「与父会话相同的完整路径范围（本会话子树 + 所属项目 meta/workplace + 全局 meta/workplace）」；**按展示名查找命中多个 valid 条目时报歧义错误并列出候选文件名**（文件直写可绕过撞名校验，§3.4 口径）。

**维护收敛**

34. `packages/core/src/domain/maintenance/` 新增（§3.5）；`background-purge.ts`、三个 Deferred*（含 `domain/message-checkpoint/logic/deferred-revision-orphan-gc.ts` 与 `domain/session-kkv/logic/deferred-file-cache-gc.ts`）、`ref-count-reconcile.ts`、`entry-sequence-repair.ts` 删除或搬入；**`db-maintenance.service.ts` 适配**——`:62` 的 `DeferredFileCacheGc.run` 调用改调 maintenance 任务的 file-cache-gc（手动数据清理与启动 VACUUM 链保留，不入任务注册表的仅 VACUUM/PRAGMA 部分），否则 Deferred* 删除后 import 断裂；**purge 链改造**：`SessionFsServiceFactory.deleteData`（`create-session-fs-service.ts:52-66`，现「−checkpoint ref → −live ref → sweep」三步全部建立在 ref 上）与 `SessionDataPurge.clear`（`background-purge.ts:29-44`）、`RevisionGc.sweepSession`（`revision-gc.ts`）去 ref 维护，改为「删 checkpoint 锚点行 + 按会话/项目路径前缀删 vfs_revision 行（范围含根自身、上界按 §3.1 后继公式；整体删除不走保留上限，blob 触发器接管回收）**+ 按会话/项目路径前缀删 `vfs_entry` 行**——现状 `VfsTreeCopy.deletePrefix` 删 entry 子树的职责（`background-purge.ts:40`）以同树前缀形态保留（不含 ref 维护），漏掉这一步会让已删会话的文件残留树中、head 指向已删 revision 行形成永久孤儿（entry 无任何 GC 机制）；改造后清理体全貌 = 删锚点行 + 按前缀删 revision 行 + 按前缀删 entry 行（messages / kkv / workplace 各步不变）」；**core 的 `session.service.purgeDeleted` / `project.service.purgeDeleted` 与 `purgeSlot` 单飞守卫随骨架搬入后删除**（防 purge 双实现），mobile 的 `session-lifecycle.manager.ts:43` / `project-lifecycle.manager.ts:86` 两个删除动作后触发点与两端启动触发点（desktop `connection.ts:67-73`、mobile `startup-cleanup.manager.ts:23,51`）统一改为安排 `purge-deleted` 任务（apps/cli 整体移除见变更点 39，其 `runtime.ts:207-214` 触发点随目录删除消失），mobile session/project port 的 `purgeDeleted` 面同步收编；**purge-deleted 队列清空后提交后安排 `version-cleanup` 与 `checkpoint-record-gc`（§3.5 安排点②同款，G-2）**；进度回调新增（逐批回调 + purged 计数）。

**workplace 规则**

35. `workplace-scope.ts` 删除；`workplace.port.ts`（`:53` 的 readonly scope、`WorkplaceFileRule` 字段）、`workplace-types.ts`、`create-workplace-service.ts`、`workplace.service.ts`、`sqlite-workplace.repository.ts` 改 dir_path / path 键；`copyScope` 改同树前缀复制（删除 `WorkplacePathMap`——**含公共导出壳 `public/workplace.ts:20` 的 re-export 与 `public-workplace-allowlist.json` 快照**，不同批删则编译红 / CI 红）；`load-or-fill-file-cache.ts` 的 file_cache 键随绝对路径；两个复制链调用方 `initialize-session-workspace.ts` / `push-session-workspace.ts` 同步改（§3.6）。

**文件历史（新功能）**

36. 新增 `domain/vfs/logic/file-history.ts` + 端口：`listHistory(path)`（版本序列：version/mtime_ms/source/**status 删除标记**/当前标记；删除墓碑参与序列、不参与同内容合并；**消息维度不落库，按时间序呈现**，§3.2 拍板）与 `restoreToVersion(path, version)`（普通写入落 `source='restore'`；**对墓碑版本 = 恢复已删除文件**：entry 已硬删先按路径复活、取墓碑前最近 active 版本内容走 restore 写入——PRD `prd.md:153` 与全局/项目层无检查点的恢复入口）；数据面即 §3.2 的 `idx_vfs_revision_path` 查询。

**两端（desktop / mobile）**

37. desktop：`resolve-vfs-scope.ts`、`handlers/physical.ts` 删除（PHYSICAL 两通道同删）；`handlers/vfs.ts` 全部 handler 改单树绝对路径 + session 判据改路径前缀 + 规则联动参数改绝对路径（§3.6）；**文件历史接口与界面**——`ipc-types.ts` 加 file-history 通道与 DTO（`listHistory` / `restoreToVersion`）、新增 handler（并入 `handlers/vfs.ts` 或独立 `handlers/file-history.ts`）、renderer 文件历史入口挂 `PreviewPane` / `ExplorerPane` 的文件右键/详情菜单（「历史」项）+ 历史列表与还原对话框组件（验收 `prd.md:232` 的界面承载）；`ipc-types.ts` 的 `VfsScopeRequest` 家族改 `{path}`、`WorkspaceMutatedPayload` / `PreviewFileSelection` 改 `{changedDirs}` / 去 scope；`forward-workspace-mutated.ts` 载荷构造同步；renderer scope 消费面 14 文件同批适配（§最终项目结构清单）；`handlers/agent-registry.ts` 直查 SQL 改文件读取；`AgentEditorView.tsx:85` / `SettingsViews.tsx:766` 的 GENERAL_AGENT_ID 哨兵改真实 id 语义（过滤/禁用逻辑按 §3.4 的不可删门走）；skills handlers 改绝对路径定位；**技能展示名贯通（M1-38/M1-39）——SkillsManageView / SkillDetailView / NewSkillModal 与技能选择器一律显示展示名 displayName（缺省回落 name）**；`handlers/preferences.ts` 扩数字槽；**runtime 与 services 层 scope 消费面（A-2 补点名）**——`main/runtime/types.ts`（:42-43,82-83 六工厂 + physicalVfs() + workplace(scope)，收敛为单一 vfs()，与 mobile 同构）、`main/runtime/create-desktop-runtime.ts`（:20,209-220 五个 createScoped + createPhysical + WorkplaceServiceFactory.create）、`main/services/vfs-zip.service.ts` / `vfs-character-card.service.ts` / `vfs-batch.service.ts`（scope: VfsScope 参数改绝对路径）、`main/services/user-vfs-turn-execute.service.ts`（:6 转出 LogicalPath）、`shared/logic/vfs.ts`（:14,17,19 再导出 VfsScope 与 formatVfsErrorForUser(scope)，随 VfsScope 退役改形）；**desktop 技能管理页 displayName 编辑框（A-1）**。
38. mobile：`runtime/types.ts` 与 `create-mobile-runtime.ts` 六个域工厂收敛为单一 `vfs()`（含 physicalVfs）+ **`workplace(scope)` 工厂（`types.ts:87`）改形为吃 workplace 根绝对路径**（调用方按所在面板传根，与规则表改形同批）；`FileEditorScreen.tsx` scopeKind 五分支删除——**session 专用写入分支判据改为「route.params.sessionId 存在（或 path 以 `/projects/{pid}/sessions/{sid}/workplace` 为前缀）且 `userVfsUnifiedToolTurnFlag.isEnabled()` 时走 userVfsTurn 通道」**（`FileEditorScreen.tsx:173` 现按 scopeKind 分流，语义与 desktop §3.6 对齐；`lib/manager/user-vfs-turn.manager.ts`、`lib/service/files/files.service.ts` 同批适配，入消费面清单）；`GlobalTemplateScreen.tsx` 改通用浏览器；**文件历史**——界面（`FileEditorScreen` 菜单或文件浏览器条目菜单加「历史」入口 + 文件历史列表屏，还原按钮走 `restoreToVersion`）**+ service/repository 层的 file-history 读取与还原通道**；`hooks/vfs/types.ts` pull/push 类型与 `ChatConversationPanel.tsx`、`useVfsTemplateSync.ts` 与规则表改形同批落地；port/repository/manager/hooks/navigation 消费面按口径适配——**口径 = grep `VfsScope|scopeKind` 命中的 27 文件 ∪ 全部 `PhysicalVfsService` / `WorkplaceScope` / 六个域工厂与 `workplace(scope)` 工厂的调用方**（后者不命中上述 grep，点名补进五文件：`lib/manager/vfs-list.manager.ts`（import `PhysicalVfsService`）、`lib/service/service-factory.ts`（globalMetaVfs/projectMetaVfs 装配）、`services/session-prompt-input.service.ts`（`runtime.workplace(scope)` + `runtime.sessionVfs(...)`）、`lib/service/chat/chat-link-nav.ts`（sessionVfs/projectVfs 探测依赖）、`lib/hooks/vfs/useVfsFileManager.ts`（:14,37 WorkplaceScope，A-2 补），S-12/A-2）；grep 命中清单含 `ChatTabProvider.tsx`、`useChatTabScope.ts`、`FileMarkdownPreview.tsx`、`file-annotate-gate.ts`、`lib/service/skills/skills.service.ts`、`SubagentSessionScreen.tsx`；**技能展示名贯通（M1-38/M1-39）——SkillsSettingsScreen / SkillDetailScreen / NewSkillModal 与会话技能选择器一律显示展示名 displayName（缺省回落 name）**；`SkillDetailScreen.tsx` / `SkillsSettingsScreen.tsx` 两处 + `components/skills/NewSkillModal.tsx`（ZIP targetDir）共三处路径改绝对；**mobile general 哨兵两处随变更点 37 同款拍板改真实 id 语义**（`AgentList.tsx:51` 的 GENERAL_ROW 合成行删除、从 registry 读真实文件；`AgentEditorScreen.tsx:40` 哨兵分支改读真实定义——是否维持只读跟随 desktop 口径）；守卫测试 GONE_PATHS 登记。
39. **apps/cli 整体移除**（2026-12-05 用户拍板：命令行应用不再维护；成本已量：77 文件约 8700 行。原「cli 适配」条目——`main.ts` 单通道、`nm project vfs` 退役、`nm file-history` 子命令、`preferences-cmd` 加键、usage 更新——全部作废）：① 删除 `apps/cli/` 目录；② 清理外部引用——根 `tsconfig.json` 的 cli paths、`knip.json`、`.github/workflows/ci.yml` 的 cli job/步骤、`package-lock.json`（workspace 变更后重装再生成）、`tools/nm-style/known-false-positives.json` 的 cli 条目；③ 核对并清理两处疑似引用——`apps/desktop/scripts/run-tests.mjs:83` 的「与 apps/cli 共用同一份」守卫归属注释（守卫本体在仓内 `scripts/lib/zero-collect-guard.mjs`，删 cli 后只需改注释）、`docs/.iteration-state.yaml` 的历史 cli 条目（`impl-cli` / `a1-impl-cli` / `nG-docs-cli` 等为历史迭代留痕，按仓库惯例保留或随档清理，实施时二选一并保持一致）；④ 根 `package.json` 的 workspaces / scripts 中 cli 引用清理；⑤ 文档指引清理——README、usage 等涉及 cli 命令的指引删除，**补点名（A-3）**：`apps/mobile/README.md:135` 的「CLI 对照」段、`docs/monorepo.md:9`、`docs/release.md:9,19`；`.agents/skills/nm-code-style/SKILL.md:295,301` 的两处 cli 引用改写为不再引用 cli（这两个是活文档，不在历史留痕豁免内）。审查意见 M1-40、S-13（cli 相关）因本条作废。
40. mobile 守卫：`chat-sessions-static-guard.test.ts` 的 `GONE_PATHS` / `DEAD_PATH_TOKENS` 登记本轮退役路径（不登记不报错，守卫只认识登记过的旧路径）；新增设置控件文案走 i18n（`settings-copy-static-guard` 禁中日韩）；**mobile 三个 general 相关测试文件随变更点 38 的哨兵改造同批翻修（S-14）**——`agent-list-tabs.test.tsx`（GENERAL_ROW 合成行断言改真实 general 文件条目）、`agent-editor-form-dirty.test.tsx`（general 哨兵只读直填分支改读真实定义）、`agents-settings-screen.test.tsx`（列表含 registry 真实 general 条目后的列表形态断言）。

**设置**

41. `persistent-preferences.service.ts` + `preference-keys.ts` — 新键 `vfs.versionRetentionLimit`（沿用现有「域.名」点分风格，现四键均为该形态，`preference-keys.ts:11-20`）读取（默认 20，非法值回落默认）；desktop `handlers/preferences.ts` 扩数字槽 + **桌面设置页加版本保留上限设置行（数值输入 + 非法值回落默认 20）**；mobile ProfileTab 加设置行。core/mobile/desktop 三处引用同一常量（apps/cli 整体移除见变更点 39）。**键常量与默认值的 core 侧定义提前到 Step 7 随 maintenance 落地**（version-cleanup 运行时读它，见 Step 7），两端设置入口归 Step 17。

## 存量数据迁移方案

### 6.0 落点裁决（与现行纪律的冲突处理）

**以 PRD 为准：迁移走 `SCHEMA_MIGRATIONS` 登记、bootstrap 单事务内同步执行**（`index.ts:53-78` runner 现成可用；快路径也会执行，`novel-master-bootstrap.ts:352-355`，因此不需要 bump 版本号来触发，bump 只因 canonical DDL 变更）。`docs/apm/RULE.md:129`「只登记不搬运」的纪律立论是两条顾虑：空占位禁令（登记了却不干活）与「不可跨 boot 重入」（半成品状态无法恢复）。本迁移不触犯任何一条：① 它不是占位——迁移体在当次 boot 事务内完成全部改写；② 它天然可重入——单事务原子性保证「要么登记成功且数据已全部改写、要么事务回滚连登记一起消失」，重跑从零开始且结果幂等（每步都以「旧结构存在」为前提自检，见 §6.1）；③ 历史先例 `vfs-entry-id-redesign-v1`（同目录 `index.ts:16-39` 退役注释列名）证明大体量数据迁移在单事务形态下长期存在过。谓词驱动后台任务适合「不能在一个事务里跑完」的搬运；本迁移的规模（真机库：文件数千行、版本 7905 行、指针 92076 行）在单事务内是秒级，拆成后台任务反而制造「迁移中途的新旧混合态」，正是 PRD `prd.md:176`「中途断电不损坏数据」要避免的。此裁决**已确认（2026-12-05 用户拍板，§10 第 1 条）**；**开发时同步修订 `docs/apm/RULE.md:129` 为：「小规模、单事务内可完成且幂等的迁移可同步执行；不能在一个事务内完成的才走谓词驱动后台任务」**（该修订动作列为 Step 11 的小项，与迁移体实现同批落盘）。

**关于 PRD `prd.md:177`「原地重写，不重建文件行」**：该句的目的在句内自述——「使现有回滚数据在迁移前后一一对应」。本方案物理上重建表（死列清理不依赖 `ALTER TABLE DROP COLUMN`、op-sqlite 内嵌版本未查证），`entry_id` 换代且迁移后不再被任何结构引用（§3.1）；「一一对应」实现为 rev_map 映射下的**逻辑一一对应**（路径映射 + 版本号映射 + content_hash 不变，T-MIG1 按此断言）。该重释**已确认（2026-12-05，§10 第 8 条）**；PRD 措辞已同步修订（`prd.md:177`，§10 第 7 条）。

### 6.1 迁移体设计（单事务、幂等、失败保持旧状态）

登记 id：`vfs-unified-path-v1`。迁移体执行前置自检：`SELECT COUNT(*) FROM pragma_table_info('vfs_entry') WHERE name='scope_key'` 为 0 即视为已迁移（新装库 / 重跑），直接返回（满足「可重入」）；否则按序执行以下步骤，任何一步抛错 → 整个 bootstrap 事务回滚 → 数据库保持迁移前完整状态 → 启动失败并向用户报错（PRD `prd.md:176`）。**索引创建顺序契约（G-1，与 §3.1 落点契约同源）**：canonical DDL 语句集不含三条新索引（老库 DDL 阶段旧表尚无新列，建索引会炸整个事务）；老库路径由本迁移体在步骤 3/4 重建表后**立即**创建三条索引，新装库由 bootstrap align 之后的收口点幂等创建（变更点 9，Step 3 落地）——两个入口都先于任何依赖这些索引的语句，且互相幂等。**背景事实（真机库副本只读实测）**：32 行悬空指针、2 行悬空 head_version、76 行 NULL 快照（全部 entry 已删）——以下步骤对这几类脏数据按「清洗 + 计入可解释差额」处理，不做 fail-fast，否则迁移在基准库上结构性失败（PRD `prd.md:239`「迁移可重新执行并成功」）。

1. **前置断言**：`SELECT COUNT(*) FROM vfs_entry WHERE content IS NOT NULL` 必须为 0（死列全空的实测前提，explore-store.md §11.7 要求迁移前确认；非 0 说明存在未知写入路径，fail-fast 停在旧状态）。
2. **版本重编号映射（含路径统一映射）**：建临时表 `rev_map(entry_id, old_version, new_version, path)`。遍历 `vfs_revision ORDER BY mtime_ms, entry_id, version`，new_version 从 1 递增。**桥接口径（先读这一段再写映射）**：旧表 `vfs_entry.path` 存的是**域内逻辑路径**（session 域 `/大纲.md`、project 域 `/故事`、project-meta 域 `/meta`——不含 pid 段、域内根行为空串；两 meta 域自带 `/meta` 段），因此映射**按 `scope_key` 解析域后拼目标绝对路径实现，不做表内字符串前缀替换**（否则 project-meta 的 `/meta/skills` 会与 global-meta 的同名行撞新表 `UNIQUE(path)`，真机库 `/meta` 跨 3 域共存 3 行）。path 一律按步骤 4 的同一映射规则改写为统一目标路径（否则文件历史按 path 查、清理按路径算、按路径恢复全部错位）。**分域映射规则**（`{pid}` / `{sid}` 从 scope_key 解析，`x` 为表内域内路径）：global 域 `/x` → `/workplace/x`（根行 `''` → `/workplace`）；global-meta 域 `/meta[/x]` → 原样（表内已自带 /meta 段、即目标形态）；project 域 `/x` → `/projects/{pid}/workplace/x`；project-meta 域 `/meta[/x]` → `/projects/{pid}/meta[/x]`（**前拼项目段，不是原样**）；session 域 `/x` → `/projects/{pid}/sessions/{sid}/workplace/x`（根行 `''` → 对应会话的 workplace 根；`/tmp/x` → `…/workplace/tmp/x`）。**孤儿版本（entry 行已不存在）按两类同口径清洗**：① 有指针行引用的——path 取 `message_checkpoint_file.path` 快照，快照是**会话域内相对路径**（与会话域表内行同款形态），须先 JOIN 锚点行取 `session_id`、再经 `chat_session.project_id` 补 pid，按 session 域规则拼接 `/projects/{pid}/sessions/{sid}/workplace` 前缀（含 `/tmp → workplace/tmp` 换算）；**多锚点引用同一 (entry_id, version) 且各指针快照不同时，rev_map.path 按 (session_id, message_id) 定序取第一条，定序依据与入选条目记入迁移日志；而检查点 payload 反解（步骤 5）按各指针自身的快照换算、不依赖 rev_map.path 单值（M3-18）**；快照 NULL 的丢弃。② **无任何指针行引用的孤儿版本（真机库实测：孤儿 2298 行中 2138 行属此类）**——path 无快照来源、新表 `path NOT NULL` 无法落行，与①的快照 NULL 同口径丢弃，两类合并计入可解释差额（迁移日志分项记数）。**悬空 head 的 entry（head_version 指向不存在 revision，实测 2 行）**：以该 entry 现存最大版本号补头（rev_map 中该 entry 的最大 new_version）；该 entry 无任何 revision 行的置 `head_version=0`，两者都计入可解释差额（迁移日志记录）。**重编号前提（2026-12-05 用户确认）**：版本号按时间全局重编号的前提是**不影响历史回滚**——该前提不由断言自证，由 §6.2 步骤 5 在真机库副本上的**实际回滚比对**实证（T-MIG4 / T-RB1b 承载），未通过不合入。
3. **重建 `vfs_revision`**：建新形态表 → 按 rev_map 批量搬行（source 先统一填 `'system'`，存量无来源信息）→ 删旧表（旧 blob 触发器随表 DROP 消失）→ 创建 `idx_vfs_revision_path`。**三个 blob 触发器不在本步重建，挪到步骤 4 两表改名都完成之后（S-2）**——SQLite ≥3.25 的 ALTER TABLE RENAME 会重新解析全部触发器体，若触发器在步骤 3 已建，步骤 4「删旧表改名」的瞬间触发器体引用的 `vfs_entry` 尚不存在（旧表已 DROP、新表未改名），RENAME 即以 `no such table: main.vfs_entry` 失败。**触发器时序契约（防两类事故）**：① 搬行期间新表上不得存在触发器——若先建新触发器再搬行，每行 INSERT 会对 `vfs_content_blob.ref_count` 多 +1、与旧触发器已计入的值叠加翻倍（该列有 `CHECK (ref_count >= 0)` 但没有上限约束，翻倍后 version-cleanup 删 revision 行时 DELETE 触发器 −1 撞不出零、blob 永不回收）；② 触发器重建必须晚于两表改名、早于步骤 7/8 的统一写入口写入——搬行时两表皆无触发器，删旧表后步骤 4 完成 `vfs_entry` 的重建与改名，再按新表名重建三个触发器，只接管后续增量。**本步不声称 ref_count「随行迁移天然保持、无需重算」（S-1 修正）**：旧 `ref_count` 按含孤儿在内的全部旧版本行累计，而步骤 2 已丢弃无指针引用的孤儿版本（基准库 2298 行孤儿只留 122 行），搬行后计数普遍高于新表实际引用数——重算与无引用 blob 清理由新增步骤 10 统一执行，此处防翻倍论证与重算是两件事。
4. **重建 `vfs_entry`**：建新形态表 → 旧行按步骤 2 的分域映射搬入（**实现按 scope_key 解析域后拼接目标绝对路径，不做表内字符串替换**——旧表行形态为域内逻辑路径，见步骤 2 桥接口径；存量 `/tmp/*` 随 session 域规则进 `…/workplace/tmp/`）→ parent_path 按 dirname 派生（`'/'` 折叠为空串仅用于根行自身，第一层行 = `'/'`，口径见 §3.1 DDL 注释）→ 补种缺失的目录行（**根行 `/`**、`/meta`、`/workplace`、`/projects`、每项目 `/projects/{pid}` 及其 `meta|workplace|sessions`、每会话根及其 `meta|workplace`，目录名从 `chat_project` / `chat_session` 取 id；**根行 `/` 的创建责任定为 bootstrap 种子段（新装库，变更点 9）与本步骤（迁移库）两处、口径一致：path='/'、entry_kind='directory'、parent_path 空串、head_version=0——canonical DDL 只建表不插行**）→ `head_version` 经 rev_map 换成新全局号（悬空 head 按步骤 2 口径补头/置 0；**存量目录行 head_version 一律置 0**——现状 insertDirectory 硬编码 1（mapper `:73` 字面量）且绝大多数无 revision 行，实测 95 目录行仅 2 行有 revision）→ 创建 `idx_vfs_entry_parent` 与 `idx_vfs_entry_content_hash`（部分索引，WHERE content_hash IS NOT NULL）→ 删旧表改名 → **两表改名完成后按新表名重建三个 blob 触发器（INSERT +1、DELETE/UPDATE 转移 −1 并带 `vfs_entry.content_hash` 守卫——重建点在步骤 3 之后、步骤 7/8 写入之前，S-2 时序契约：规避 RENAME 重解析触发器体的 `no such table` 失败）**。**域根自身行的实测形态**（显式覆盖是兜底口径而非搬行主体）：会话域总行数 483，其中根自身行仅 1 行且形态为 path=''（按 session 域规则映射为该会话的 workplace 根）；global:meta 域根行为 path='/meta' 目录行 1 行（原样保留）；全域无 path='/' 行。
5. **重建检查点**：**锚点表自身先重建**（现 `message_checkpoint` 无 `record_hash` 列，canonical DDL 的 CREATE TABLE IF NOT EXISTS 对老库是 no-op，同步骤 3/4 模式：建新形态表 → 旧锚点行搬入 → 删旧表改名；`checkpoint_record` 由 canonical DDL 对新装库建出、老库迁移体内直接 INSERT）。对每个锚点，聚合其 `message_checkpoint_file` 行 → (相对路径, 新版本)。反解规则统一为：entry 行在 → 其映射后新 path 相对「锚点会话 workplace 根」取相对路径、版本经 rev_map 取新号；entry 已删 → 用快照 path 按步骤 2 孤儿口径换算（含 `/tmp → workplace/tmp`）——**快照 NULL 且 entry 已删的指针行（实测 76 行）剔除**，丢弃条目数记入迁移日志；锚点所属会话行（或其项目行）已删、JOIN `chat_session` 不中无法补出 pid 与路径的条目**剔除并计入可解释差额、不抛错（S-10 新增可剔除类，实测数量以迁移日志为准）**；悬空指针（revision 行不存在，实测 32 行）同样剔除并记数。payload 编码（§3.2 转义集）→ `INSERT OR IGNORE checkpoint_record` + 写新锚点行 → 删 `message_checkpoint_file`。
6. **重建规则表**：`workplace_dir_rule` / `workplace_file_rule` 按 `(scope_key, logical_path) → dir_path / path` 映射搬行（file_rule 键是文件路径，键名列用 `path`）。**规则行的 logical_path 与 VFS 域内树行同形态**（匹配契约要求规则行能对上域内文件路径，真机库实测：meta 域规则行自带 `/meta` 段如 `/meta/skills/大纲循环`，global/project/session 域规则行是域内相对路径如 `/正文`、`/故事`）——因此映射与步骤 2 同口径：global → `/workplace{logical}`；project → `/projects/{pid}/workplace{logical}`，**JOIN `chat_project`、join 不中的行（项目已删，真机库实测存在残留 dir_rule 3 行 + file_rule 1 行）同口径丢弃并计入校验⑤差额**；`session:{sid}` **JOIN `chat_session` 补 project_id**（`chat.sql:14` 有 `project_id` 列）→ `/projects/{pid}/sessions/{sid}/workplace{logical}`，join 不中的行（会话已删）丢弃；global-meta 域 **原样**（表内自带 /meta 段即目标形态）；project-meta 域 **前拼 `/projects/{pid}`**（如 `/meta/skills/x` → `/projects/{pid}/meta/skills/x`）——按 `/meta{logical}` 拼会写出 `/meta/meta/…` 双前缀错位行，迁移后 meta 域规则全部失效且校验⑤的行数对账发现不了路径错位。
7. **技能名迁移**：扫描两域 `meta/skills/`，建「旧 name → 新 name」改名映射表。名称不符合 `[a-z0-9-]{1,64}` 的技能生成随机 `skill-xxxxxx` 名（与现存目录撞名时重新生成），**两域同名的技能映射到同一个新随机 name**（`EffectiveSkills.compute` 按 name 实现覆盖合并，`effective-skills.ts:56-57`，各自随机会破坏 PRD `prd.md:121` 的覆盖关系），目录随之改名；name 合规但目录名不一致的存量 → 目录迁就 name（PRD 已决「以技能名为准」）；`skill_disabled_rule.skill_name` 经映射表更新。**目录改名必须同步改写该子树的 `vfs_revision` 行 path**（renamePrefix 的 entry 前缀改写 + rev_map 中 path 前缀落在该目录下的行同批 UPDATE）——这是迁移期数据映射，与运行期「改名断历史」的语义无关：真机库基准存在中文技能目录（`/meta/skills/` 下实测 9 个一级目录），若只改 entry 不改 revision，步骤 12 ③「head 指向的 revision path 与 entry.path 一致」必炸、事务回滚启动失败。**frontmatter 改写的落库契约**（与步骤 8 智能体定义同型）：改写内容 = frontmatter 的 `name` 字段同步改为新随机 name + 增补 `displayName` 行（原中文名）——只增 displayName 不改 name 会让迁移后中文技能全部 name ≠ 目录名、listSkills 全标 invalid，违背 PRD `prd.md:122` 与验收 `prd.md:217`；改写后的 SKILL.md **经统一写入口落盘**（content_store.put + 全局发号 + revision 行 `source='system'`）并推进 `entry.head_version`、更新 content_hash，新增版本行数计入迁移日志供校验①另账——不发新版本只改 entry 会造出「entry.content_hash ≠ head revision.content_hash」的新模型从未有过的形态。迁移后的库中，改名技能的历史版本行 path 已统一为新目录路径（迁移期没有「断开」诉求——文件历史语义从本次迁移后才按 §3.2 的 rename 契约运行）。
8. **智能体文件化**：读 `agent_definition` 全部行 → **清洗 tools.allow / tools.deny 中对退役 `"agent"` 工具名的引用**（deny 摘除 `"agent"`、摘后可留空数组；allow 摘除后为空则整个 tools 字段删除、回落全部可用；清洗数记入迁移日志——不清洗则 deny:`["agent"]` 的定义下次经管理页保存即被 `AgentToolPolicyValidator` 以 AGENT_INVALID_TOOL_POLICY 拒绝「改不动」，allow:`["agent"]` 的定义解析后变零工具）→ YAML 编码 → **经统一写入口落盘**（`WriteWithRevision` 同款：content_store.put + 全局发号 + revision 行，否则步骤 12 的 head 校验即炸）写 `/meta/agents/{agent_id}.yaml` → 同法写 `/meta/agents/general.yaml`（内容 = 现 `DEFAULT_SUBAGENT_DEFINITION`）→ 删 `agent_definition` 表。
9. **打包抽回**：遍历 `vfs_content_pack_member`，**只物化被新表引用的成员哈希——物化范围 = 新 `vfs_entry.content_hash` 命中 ∪ 新 `vfs_revision.content_hash` 命中；零引用成员不物化**（迁移后无任何引用即无正文需求，全量物化会造出 ref_count=0 的 blob 行、打破 §6.2 步骤 8 的存在性等式并可能阻断启动，S-3；若实施偏差产生了零引用 blob 行，由新增步骤 10 的重算与清理兜底，先后关系 = 先物化后清理）（现 content-store `put` 已有同 hash 抽回逻辑可复用，`sqlite-vfs-content-store.ts:56-77`）→ 删 `vfs_content_pack(_member)` 两表与其索引。
10. **blob 计数重算与无引用 blob 清理（S-1 新增步骤）**：步骤 2 丢弃孤儿版本后，blob 的 `ref_count`（按含孤儿在内的全部旧版本行累计）普遍高于新表实际引用数——存储审查者在基准库副本实测：150 个内容哈希计数偏高、323 行违反「blob 行存在 ⟺ `ref_count>0` 或被 `vfs_entry.content_hash` 引用」，且超额计数会让 version-cleanup 删 revision 行时 DELETE 触发器减不到零、blob 永不回收（永久泄漏）。本步在步骤 9 物化之后、步骤 12 校验之前执行：① 按新 `vfs_revision` 表重算——`UPDATE vfs_content_blob SET ref_count = (SELECT COUNT(*) FROM vfs_revision WHERE vfs_revision.content_hash = vfs_content_blob.content_hash)`；② 删除重算后 `ref_count = 0` 且不被 `vfs_entry.content_hash` 引用的 blob 行（修订后实测口径：步骤 9 物化 388 个 pack 成员、本步清理 609 行、另 323 个零引用 pack 成员未物化，两条等式归零；以迁移日志实测为准，第 8 轮勘误替换旧 932 行口径）；③ 完成后 §6.2 步骤 8 的计数精确等式与存在性等式在迁移库上成立（T-MIG1 / T-MIG4 补对应断言）。
11. **清缓存与杂项**：清空各会话 `file_cache` 行（键含旧相对路径，重建成本为一次重读，自愈）；`chat_session` 的 agentConfig 不动（真实 id 引用原样有效，空值回落语义见 §3.4）；**`DROP INDEX IF EXISTS idx_skill_disabled_scope`**——`skill_disabled_rule` 表在迁移中不重建（步骤 7 只 UPDATE 值），workplace 两表的冗余索引随步骤 6 重建消失而这一条不会，不显式 DROP 则老库残留第四个冗余索引、§6.2 步骤 8 的核验必失败。
12. **事务内一致性校验（差额可解释制，任一不可解释即抛错回滚）**：① 文件行数 = 迁移前文件行数 + 步骤 8 新增的智能体定义文件行数（真机库 agent_definition 实测 3 行 + general 1 行 = 4 行）+ 步骤 7 frontmatter 改写发出的新版本行数（另账，迁移日志记录；目录行差额 = 补种行数，另账）；**版本行数对账：新 `vfs_revision` 行数 = rev_map 行数 + 步骤 7 frontmatter 改写新增 + 步骤 8 智能体定义新增；rev_map 行数 = 旧 revision 行数 − 孤儿丢弃行数（快照 NULL 与无指针引用分项记数）**；② 正文可读性——`active` 版本的 content_hash 必须命中 `vfs_content_blob`（`SELECT COUNT(*) FROM vfs_revision WHERE status='active' AND (content_hash IS NULL OR content_hash NOT IN (SELECT content_hash FROM vfs_content_blob))` = 0，NULL 分支理论上被 CHECK 拦、双写防呆）——**校验②通过的前提是步骤 9 先行**：基准库 active 且 blob 缺失 896 行、全部在 `vfs_content_pack_member` 内（实测 blob 与 pack 双缺 0 行），由步骤 9 抽回；**active 且 blob/pack 双缺 = 正文已丢失，同步骤 1 的 fail-fast 先例停在旧状态**；③ `entry.head_version ≠ 0` 的行，指向的 revision 存在且其 path 与 entry.path 一致（防 rev_map 路径错位与步骤 7 改名漏同步；悬空 head 的补头数与无历史置 0 的文件行数均以迁移日志为准、按日志逐项对账，不预设具体数字）；`head_version=0` 的行数 = 目录行数（存量置 0 + 补种，实测存量 95 + 补种约 738）+ 无任何 revision 的文件行数（数量以迁移日志为准）；④ 每条检查点记录的条目数 ≥ 旧锚点文件行数 − 剔除条目数（快照 NULL、悬空指针与锚点会话/项目行已删三类，实测 76 + 32 + 0；差额可解释，迁移日志记录剔除明细）；⑤ 规则表行数 ≥ 迁移前减去被丢弃的孤儿行（**含 project 域 join 不中的已删项目规则行与 session 域已删会话规则行**，差额可解释）。

### 6.2 真机库副本验证步骤

基准：`tmp/device-db/novel_master_vfs`（含 wal/shm，验证一律在**副本**上做，正本只读）。允许的实现路径：写一个一次性 node 脚本（`tmp/` 下，不入库）用 core 的 bootstrap + 迁移对副本执行，或临时起 desktop 指向副本。**复核实测参考值（第 8 轮复核，修订后迁移体在基准库副本上）**：全程约 1.4 秒；步骤 8 的两条等式违例 0；新装库路径成立。步骤：

1. `cp` 副本到 `tmp/device-db-migtest/`（含 wal/shm 三件）。
2. 记录迁移前基线导出：全量 `vfs_entry(path, content_hash)`、`vfs_revision(entry_id, version, content_hash, status, mtime_ms)`、`message_checkpoint(_file)` 全量、规则两表、`skill_disabled_rule`、`agent_definition` 全量 JSON、`vfs_content_blob.ref_count` 全量。
3. 执行迁移（走真实 bootstrap 链路，不手拼 SQL——迁移必须按生产入口跑）。
4. 比对：按 §6.1 步骤 2/4 的映射规则逐项核对（旧域内路径 ↔ 新绝对路径；每文件版本序列经 rev_map 一一对应、内容 hash 不变——**豁免条款：步骤 7 改写 frontmatter 的改名技能，其 head 版本 content_hash = 新 frontmatter 内容 hash，其余版本不变**；每条旧指针 ↔ 新记录条目（剔除条目对账）；**改名过的存量文件的回滚比对口径（M3-17）：检查点条目的相对路径按迁移步骤 5 口径换算（entry 在 → live 映射 path、entry 已删 → 快照换算），与旧指针快照（旧行为 `snapshot_path ?? live_path`）不一致的条目豁免路径比对、只比 (版本号, 内容 hash)**；回滚数据一一对应，PRD `prd.md:177` 的逻辑对应口径）。
5. 回滚可用性抽验（**版本重编号「不影响历史回滚」前提的实证门，必做不可省**）：挑 ≥2 个有工具写入的会话（其中含一个 fork/copy 派生的会话——它检验播种链在新号下的正确性），各取迁移前**多条**消息的检查点（至少含最早一条与最近一条），在新库上逐条执行回滚，比对工作区内容与迁移前该检查点状态一致、文件版本经 rev_map 对应无误；任一失败即迁移体缺陷，修复后重跑全量验证。**比对口径（M3-17）：检查点条目的相对路径按迁移步骤 5 口径换算（entry 在 → live 映射 path、entry 已删 → 快照换算），与旧指针快照（旧行为 `snapshot_path ?? live_path`）不一致的条目豁免路径比对、只比 (版本号, 内容 hash)。**
6. 体积验收：`checkpoint_record` 总字节数 ≤ 2 MB（`prd.md:228`）。
7. 中断恢复验收：迁移事务中强制杀进程的副本重新启动 → 迁移重新执行并成功（`prd.md:239`）；单事务回滚由 SQLite 保证，无需额外日志。
8. 遗留物与一致性核验：`pragma_table_info` 无 `content` 列、无 `scope_key`；`sqlite_master` 无 pack 两表、无 `message_checkpoint_file`、无三个冗余索引、无 `agent_definition`、无 `vfs_revision.ref_count`；**blob 计数精确等式**：对每个 content_hash，`vfs_content_blob.ref_count = COUNT(vfs_revision WHERE content_hash = H)`（触发器的精确不变量——entry head 引用不计入计数，只在 ref_count 归零时充当「不删 blob 行」的守卫，`vfs-revision.sql:37-39`）；且 blob 行存在 ⟺ `ref_count > 0` 或存在 `vfs_entry.content_hash = H`（迁移未翻倍、未漏算的断言）。

## 详细实现步骤

依赖顺序：schema/迁移先立骨架（**迁移体随 Step 11 实现并在该步以夹具自测、Step 18 终验，S-8 修正**）；路径层是所有上层的前置（含 core 内全部 import vfs-path-mapper 的消费文件的同批机械适配，Step 3 认领，变更点 12 口径）；版本 → 检查点 → 维护依次依赖——但「提交后安排维护」的接线统一收在 Step 7 切换，Step 4/6 做形态改造时暂保留旧 Deferred* 手调过渡（避免指向尚不存在的模块或提前拆掉旧回收；`ref_count / entry_id` 依赖族不在此列，随 Step 2/4 同批删除）；访问规则、技能、智能体、workplace 规则域在路径层落地后并行推进（workplace 规则域的 repository/service 编译在 Step 3～11 间允许暂红，Step 12 收口；agent 域在 Step 1～9 间允许暂红——`agent-definition.mapper.xml` 与生成物随 Step 1 删除而 `file-based` 仓储排 Step 10，以 Step 10 收口；vfs-revision 与 message-checkpoint 两仓储在 Step 3～4 / 3～5 间允许暂红，分别以 Step 4 / Step 5 收口，G-1，见风险 6）；workplace 规则域改造（Step 12）必须在 mobile 适配（Step 15）之前——mobile 的 pull/push 类型依赖规则表新键形；文件历史（Step 13）依赖版本层（Step 4）；两端界面最后收口。Step 1-17 与 Step 19（测试）构成同一合入单元（见 §9 风险 6；Step 18 是合入前的真机库验证门，Step 20 是合入后收尾）。

- Step 1 — phase-schema — blocking: yes — qa: auto：重写 vfs.sql / vfs-revision.sql / message-checkpoint.sql / workplace.sql（dir_path + path 双键）/ skills.sql canonical DDL，删 agent.sql 与 vfs-content-pack.sql，SCHEMA_BOOT_VERSION bump，跑 gen:sql-mapper 再生生成物；三条新索引不进 DDL；**同批删除 bootstrap 的 pack 幂等补建段与 import（变更点 6/9——生成物不再导出 VFS_CONTENT_PACK_SCHEMA_STATEMENTS，不删则本步起 core 编译红）**；**同批删除 `agent-definition.mapper.xml`（其生成物随再生移除——`sqlite-agent-definition.repository.ts`、`find-saved-model-references.ts` 等消费方编译红属预期，agent 域暂红至 Step 10 收口，G-34）**；**条件指令（G-1）：本步 gen:sql-mapper 再生时 vfs-entry / vfs-revision / message-checkpoint / workplace 四组旧 mapper xml 尚未重写，若生成器因新旧列集不匹配而失败，则把这四组 mapper xml 的重写（原 Step 2 范围）提前到本步同批完成——实施者按生成器实际行为二选一，不匹配才提前，能过则维持 Step 2**。
- Step 2 — phase-schema — blocking: yes — qa: auto：重写 vfs-entry / vfs-revision / message-checkpoint / workplace 系列 mapper xml 为新表形态（点查、parent 等值、含根自身的范围子树、按 path 历史、锚点+record），删除全部 ref_count 与 scope_key 语句。
- Step 3 — phase-path — blocking: yes — qa: auto：重写 sqlite-vfs-entry.repository / vfs-entry.port（点查、listByParent、range 子树、按路径 revive、path+parent_path 同 UPDATE 的 rename）；删除 vfs-path-mapper / scoped-vfs / physical-vfs / vfs-service-factory / scope-prefix-helpers / strip-known-physical-prefixes，vfs.service 收编为唯一树服务（**internal-vfs.port / vfs-io.service 一并收编**）；**同批认领变更点 12 的消费文件机械适配——口径为 core 内全部 import vfs-path-mapper 的文件（本会话实测 44 个，其中 17 个为 type-only / 导出壳形态、无 `LogicalPath.` 值调用，本会话 `grep -L "LogicalPath\."` 实测；explore-store.md §2.2 的 30 文件是 `LogicalPath.` 调用面口径，小于 import 面；认领以「全部 import 文件」为准、不固定名单）与六个文件工具 description 绝对路径翻修（§3.6）**；**bootstrap align 后收口点追加三条 CREATE INDEX IF NOT EXISTS（变更点 9 子项在本步落地，T-LS1a 随之可绿）**；**overflow-sink 仅动常量与拼装，其补目录规则调用（ensureDirRulesForNewPath → ensure-import-dir-rules）暂维持旧签名到 Step 12（见 G-22 拆分）、curl/search 提示词同步（变更点 18）；`ensure-import-dir-rules.ts` 同批过渡——deps.scope 改本地过渡类型、VFS 侧 scopeKey 随本步 vfs-entry.port 重写去除，workplace upsert 半边维持旧签名到 Step 12（变更点 17 拆分段，G-33）**；公共导出快照同步。**core 自洽承诺的边界**：Step 3 落地后 core 编译自洽，**workplace 规则域、agent 域、vfs-revision 与 message-checkpoint 两个仓储除外（G-1）**——workplace 域的 mapper 语句在 Step 2 已换成 dir_path/path 键而 repository/service/types（`sqlite-workplace.repository.ts`、`workplace.service.ts` 的 LogicalPath 调用点、`workplace-types.ts` 别名）排 Step 12，Step 3～11 之间该域编译与相关测试允许暂红（含 `sqlite-workplace.repository.ts` 对 scope-prefix-helpers 的 import，随 Step 12 键形改造一并移除），以 Step 12 收口（暂红豁免面含 `ensure-import-dir-rules.ts` 的过渡形态，见变更点 17）；agent 域自 Step 1 删除 `agent-definition.mapper.xml` 起（`sqlite-agent-definition.repository.ts`、`find-saved-model-references.ts` 编译红属预期）到 Step 10 file-based 仓储落地前允许暂红，以 Step 10 收口（G-34）；**`sqlite-vfs-revision.repository.ts` 排 Step 4、`sqlite-message-checkpoint.repository.ts` 排 Step 5，两域编译与相关测试分别在 Step 3～4 / 3～5 间允许暂红，以 Step 4 / Step 5 收口**（与 apps 侧同口径，见风险 6）。
- Step 4 — phase-version — blocking: yes — qa: auto：重写 write-with-revision（全局发号 + source 参数含 rename）、revision-aware-vfs（墓碑/resetHead/hardDelete/rename 去 ref 维护；rename 链按 §3.2 契约发新版本行）、vfs-revision.repository（去 ref_count 方法、按 path 历史）、vfs-tree-copy（同树前缀 + blob 触发器顺序不变量保留）、seed-live-head-revisions（职责收窄 replaceSubtree 链）；**fork-copy-seeder 全局发号播种契约（变更点 19）与 ZIP/批量/角色卡三服务 + ensure-import-dir-rules 的绝对路径 targetDir、六根白名单、防嵌套重述（变更点 17）在本步认领；「提交后安排 blob-gc」的接线暂不动——保留现有 DeferredBlobGc 手调，Step 7 统一切换**；**同批删除 `revision-ref-count.ts`、`ref-count-reconcile.ts`、`entry-sequence-repair.ts` 与 bootstrap 的 `IntegrityRepairRegistry` 注册（变更点 9 子项提前至本步，M1-35——全局发号与现算引用本步落地，依赖族动机即消失，Step 7 不再拖尾）**。
- Step 5 — phase-checkpoint — blocking: yes — qa: auto：实现 checkpoint_record 存取与 capture 紧凑化（含 payload 编解码与「控制字符 ∪ %」转义）；insertCheckpoint/seedCheckpoints/deleteCheckpoints* 重写；fork/copy 锚点改同 record 播种；**backfill-baseline-checkpoints / detect-missing-revisions / resolve-reconcile-paths 三个指针表消费方适配（变更点 22）**。
- Step 6 — phase-checkpoint — blocking: yes — qa: auto：重写回滚链（resolve-target-tree 读记录、restore-path 按路径恢复、revive 改按路径、乐观锁改会话子树内 MAX(version) 快照 + afterSeq 后消息计数双观测、live 扫描/删集合收窄 workplace 子树、事务内单次扫描）；truncate-tail 删 sweep 参数；message.service 单条删除与 truncateAfter / message-transcript-effects 适配；**「提交后安排 version-cleanup」暂以保留现有 DeferredRevisionOrphanGc.schedule 过渡，Step 7 统一切换**。
- Step 7 — phase-maintenance — blocking: no — qa: auto：新建 domain/maintenance（registry + scheduler + 六个任务，含进度回调接口与 checkpoint-backfill 的会话枚举形态）；**`vfs.versionRetentionLimit` 的 core 键常量与默认值 20 随本步落 persistent-preferences（version-cleanup 运行时读取；读取语义照变更点 41，两端设置入口归 Step 17）**；**统一接线切换**：写入原语与锚点删除原语的提交后安排（blob-gc / version-cleanup / checkpoint-record-gc，§3.5 安排点枚举）在本步落地，同批删除全部 Deferred* 手调（Step 4/6 保留的过渡）；**purge 链改造（deleteData / SessionDataPurge / RevisionGc.sweepSession 去 ref 维护 + core purgeDeleted/purgeSlot 收编 + mobile 删除动作后触发点改安排任务 + purge 队列清空后安排 version-cleanup / checkpoint-record-gc，变更点 34）**；搬入/改写 BackgroundPurge（含末尾双 GC 兜底）与两端启动触发 + db-maintenance.service 适配；novel-master-bootstrap 启动维护段改造（含 general.yaml 缺失重种与根行 `/` 种子，变更点 9）；删除三个 Deferred* 调度器（`ref-count-reconcile` / `entry-sequence-repair` 已随 Step 4 删除，不在本步）。
- Step 8 — phase-access — blocking: no — qa: auto：新增 agent-allowed-paths 与 filtering-vfs.service（含目录行过滤细则）；run-agent-turn 主/子两处装配（chat-service-factory 为用户通道不接入，变更点 26 口径）；tool-path-policy 补字段抽取与 normalize 比对、删 filePath；**error-codes 登记 VFS_FORBIDDEN + core i18n 文案（变更点 26）**。
- Step 9 — phase-skills — blocking: no — qa: auto：skill-name 双口径拆分、schema 加 displayName、skills.service 双名查找 + invalidReason（name≠目录名）+ 管理页改 name 能力（renamePrefix + frontmatter）、skill-tool 缩减为 load、attachment-scanner/hydrator 适配（seen 存 name）、skillsIndex 加展示名与命名规范、**展示名贯通 PromptSkillIndexEntry（必填 displayName）与两端 prompt-preview.service.ts 构造点（变更点 29，M1-38/M1-39）**、文件工具 description 补新建技能与新建智能体定义两条命名约定（变更点 29，M1-41）；skill-disabled-rule.mapper 值域改 name（变更点 5，G-6）；**displayName 编辑保存链（SkillInfoChanges 扩字段 + frontmatter 重写 + §3.4 两条校验落地，变更点 29，A-1）**。
- Step 10 — phase-agents — blocking: no — qa: auto：file-based-agent-definition.repository（invalid 降级、general 不可删门、general 首位且跳过 invalid；**清单合并全局与项目两层、项目层按展示名覆盖全局层，`resolve-agent-for-project.ts` 恢复两层解析，变更点 31 / §3.4——agent 域暂红以本步收口**；缺失重种归 Step 7/变更点 9 的 bootstrap 启动段，repository 不做写副作用）、agent-registry.service 拆虚拟分支、agent-tool 删除、resolve-agent-tools 与提示词同步、subagent-tool 候选过滤（run 期）+ run-agent-turn callableAgents 预算过滤 + description 文案改写、**find-saved-model-references.ts 的 agent_definition 扫表段改文件扫描（变更点 31，G-34）**、seed-builtin-skills 的 AGENT_CONFIG_SKILL_MD 改写（含 frontmatter description）+ SEED_VERSION +1；**seed 快路径补 agent-config 目录缺失时补种（变更点 32 / §3.4 拍板，T-AG2 断言的执行落点，G-37）**。
- Step 11 — phase-migration — blocking: yes — qa: auto：实现 vfs-unified-path-v1 迁移体（§6.1 十二步，含脏数据清洗口径、索引创建与 blob 计数重算清理）+ 老库夹具扩展（test/bootstrap/helpers/legacy-db-fixtures.ts 造五域旧形态 + 指针表 + pack 行 + **脏行样例：悬空指针 / 悬空 head / NULL 快照**）+ assertMinimumBaseline 五域放行改造；新装库 no-op 自检；**小项：同步修订 `docs/apm/RULE.md:129` 为「小规模、单事务内可完成且幂等的迁移可同步执行；不能在一个事务内完成的才走谓词驱动后台任务」（§6.0 已确认拍板）**。
- Step 12 — phase-workplace — blocking: yes — qa: auto：workplace 规则域改造（变更点 35）：workplace-scope 删除、port/types/service/repository 改 dir_path / path 键、copyScope 同树前缀复制、initialize/push 两个复制链调用方、load-or-fill-file-cache 键形、**`ensure-import-dir-rules.ts` 的补行改 dir_path 直 upsert 与其两个调用点随 setDirRule 新签名跟随（变更点 17 拆分出的 Step 12 段）、`sqlite-workplace.repository.ts` 对 scope-prefix-helpers 的 import 随键形改造一并移除**。**必须在 Step 15 之前完成（mobile pull/push 类型依赖本步）**。
- Step 13 — phase-file-history — blocking: no — qa: auto：文件历史功能（变更点 36 + 两端接口）：core `listHistory` / `restoreToVersion` 服务与端口；desktop IPC 通道与 DTO + handler、mobile service/repository 层；界面入口归 Step 14/15。
- Step 14 — phase-surface-desktop — blocking: no — qa: manual_user：desktop 删 resolve-vfs-scope / physical.ts、vfs handlers 单树化（session 判据改路径前缀、规则联动参数改绝对路径）、ipc-types 改形（VfsScopeRequest / WorkspaceMutatedPayload→changedDirs / PreviewFileSelection）、forward-workspace-mutated、renderer 14 文件 scope 消费面（**两处 session→project 模板别名映射删除（`resolve-vfs-scope.ts:28-30`、`PreviewPane.tsx:45-48`），session 面板名实一致、直接面向当前会话的工作区 `/projects/{pid}/sessions/{sid}/workplace`——用户已确认，见 §10 第 5 条**）、**文件历史界面（PreviewPane / ExplorerPane 文件右键「历史」入口 + 历史列表/还原对话框，手动验收：打开历史→按时间列出→还原一次，prd.md:232）**、GENERAL_AGENT_ID 哨兵、agent-registry handler 改文件读取、**技能管理页/选择器/详情显示展示名（变更点 37）**、**desktop 技能管理页 displayName 编辑框（变更点 37，A-1，第 8 轮补）**、**VFS_FORBIDDEN 的 IPC 错误映射跟随（变更点 26）**；preferences 的 IPC 数字槽归 Step 17（本步仅随 handler 单树化改路径参数）。
- Step 15 — phase-surface-mobile — blocking: no — qa: manual_user：mobile runtime 单 vfs 工厂（六工厂收敛）、FileEditorScreen 去 scopeKind（session 写入分支判据改 sessionId/路径前缀 + flag）、GlobalTemplateScreen 改通用浏览器、hooks/vfs types 与模板同步链（依赖 Step 12 已完成）、消费面适配（grep 27 文件 ∪ 域工厂/workplace 工厂调用方点名五文件：vfs-list.manager / service-factory / session-prompt-input.service / chat-link-nav / useVfsFileManager，变更点 38 / S-12 / A-2）、**文件历史屏（FileEditorScreen/浏览器条目「历史」入口 + 列表与还原，手动验收同 prd.md:232-233）**、**mobile general 哨兵两处改真实 id 语义（AgentList 合成行删除 + AgentEditorScreen 哨兵分支，见变更点 38）**、技能两屏 + NewSkillModal 的 ZIP targetDir 路径改绝对（三处：SkillDetailScreen / SkillsSettingsScreen / components/skills/NewSkillModal.tsx，S-15）、**技能管理页/选择器/详情显示展示名（变更点 38）**、**mobile 技能管理页 displayName 编辑框（A-1）**、**VFS_FORBIDDEN 的 mobile 错误映射跟随（变更点 26，G-8）**、守卫测试 GONE_PATHS 登记。
- Step 16 — phase-cli-removal — blocking: no — qa: auto：**apps/cli 整体移除（变更点 39，2026-12-05 用户拍板）**——删 `apps/cli/` 目录（77 文件约 8700 行）+ 清理外部引用（根 tsconfig paths / knip.json / .github/workflows/ci.yml / package-lock.json / known-false-positives.json）+ 核对 `apps/desktop/scripts/run-tests.mjs` 与 `docs/.iteration-state.yaml` 的 cli 痕迹 + 更新 README/usage 与文档指引（含 `apps/mobile/README.md:135`、`docs/monorepo.md:9`、`docs/release.md:9,19` 与活文档 `.agents/skills/nm-code-style/SKILL.md:295,301` 两处，A-3）；本步与两端适配无依赖、可任意时点插入；qa 断言（A-3 口径）：**生产代码面**（根 tsconfig.json、knip.json、.github/workflows/ci.yml、package-lock.json、根目录 scripts、tools/nm-style、apps/desktop 与 apps/mobile 的 src 与 scripts）grep 无 `apps/cli` 与包名 `@novel-master/cli` 残留；docs/、docs/apm/memory/、docs/Iterations/、docs/.iteration-state.yaml、.agents/skills/ 的历史留痕豁免（逐类豁免清单随本步交付）；根 tsc 与 knip 通过（原「cli 适配」Step 作废，M1-40 / S-13 随之作废）。
- Step 17 — phase-settings — blocking: no — qa: manual_user：vfs.versionRetentionLimit 偏好读取 + desktop IPC 数字槽 + **桌面设置页设置行（变更点 41）** + mobile 设置行（i18n 文案）。
- Step 18 — phase-migration — blocking: yes — qa: manual_user：按 §6.2 在真机库副本上跑迁移与比对（含中断恢复、体积与 ref_count 一致性验收）；未过则修迁移再验，此步通过前不进入收尾。
- Step 19 — phase-test — blocking: yes — qa: auto：按 §8 翻修/新增全部测试；package-exports 快照、GONE_PATHS、旧 ref_count 断言清理；pack 相关测试翻修对齐新契约（依赖 pack 建表段的存量用例允许暂红至 Step 20 删除，G-9）。
- Step 20 — phase-cleanup — blocking: no — qa: auto：删除无消费方的死代码（deleteExceptReachable、listDistinctCheckpointPointersForSession、loadFileTree 等生产零调用残留，explore-version.md §5.2.7）、pack 读侧（bootstrap 的 pack 幂等补建段已由 Step 1 删除，不在本步；G-35/M3-9）；**`content-store.mapper.xml` 的 pack member 语句删除并再生生成物（G-6）；pack 相关测试文件同批删除（自 Step 1 起暂红，G-9）**；全仓 grep 确认无 scope_key / LogicalPath / message_checkpoint_file 残留引用。

## 测试策略与用例

模块缩写：MIG=迁移、RB=回滚、GC=清理规则、ACC=访问规则、SK=技能、AG=智能体、FH=文件历史、WP=workplace 规则域、LS=列目录与性能、MT=维护任务、SF=两端界面。每条映射至少一个 Step。核心测试目录：`packages/core/test/vfs/`（45 文件）、`test/message-checkpoint/`（40 文件）、`test/bootstrap/`、`test/tool/`、`test/skills/`、`test/agent/`、`apps/mobile/__tests__/`。

- T-MIG1 → Step 11：老库夹具（五域行 + 指针 + pack + 规则 + 中文技能目录 + agent 行 + **脏行样例：悬空指针 32 型 / 悬空 head 2 型 / NULL 快照 76 型 / 孤儿且无指针引用（实测 2138/2298）型 / 锚点会话行已删、无法补出路径型（S-10）**）迁移后：路径映射逐条断言（§6.1 步骤 4/5/6/7/8/9，含 rev_map 的 path 统一映射与 `/tmp → workplace/tmp` 换算；**夹具按表内域内逻辑路径形态造行**——session `/大纲.md`、project-meta `/meta/skills`，断言 project-meta 行落在 `/projects/{pid}/meta` 下且不与 global-meta 的 `/meta` 撞键）；每文件版本序列经映射一一对应且 content_hash 不变（豁免：步骤 7 改写 frontmatter 的改名技能 head hash = 新内容 hash）；**改名技能子树的 revision path 与 entry path 一致**（步骤 7 同步改写的回归锁）+ **改名技能 head 解码 frontmatter name = 新随机 name 且 displayName = 原中文名**；**迁移后无任何定义引用 `agent` 工具名**（步骤 8 清洗的回归锁）；**meta 域规则行落位无 `/meta/meta` 双段、global-meta 规则行原样落 `/meta` 下**（步骤 6 口径回归锁）；脏行按清洗口径收走且差额在日志可解释；**blob 计数断言（S-1）**——迁移后对每个 content_hash `vfs_content_blob.ref_count = COUNT(vfs_revision WHERE content_hash=H)`、blob 行存在 ⟺ `ref_count>0` 或 entry 当前内容引用，孤儿丢弃引发的无引用 blob **609 行型（另 323 个零引用 pack 成员不物化；修订后步骤 9 物化 388 个成员，以迁移日志实测为准）**已被新增步骤 10 清理。
- T-MIG2 → Step 11：迁移幂等——同一夹具跑两遍迁移结果一致；新装库迁移 no-op 且登记。
- T-MIG3 → Step 11/18：迁移中途抛错（注入步骤 9 失败）→ 事务回滚 → 夹具与迁移前逐字节一致；重新执行成功。
- T-MIG4 → Step 18：真机库副本全量比对（§6.2 步骤 4/5/6/8，**含步骤 5 强化后的回滚可用性抽验——重编号不影响历史回滚前提的实证门，与 blob 计数重算后的存在性等式核验（S-1）**），人工核对报告归档 tmp/。
- T-MIG5 → Step 11：五域夹具可过 assertMinimumBaseline（五域形态放行不 fail-fast）并完成迁移；更老形态仍被拦。
- T-RB1a → Step 6：回滚链新形态自测（**自造新形态锚点数据，不依赖 Step 11 才建的 MIG 夹具，S-8 拆分**）→ 工作区与目标记录一致；entry 已删场景按路径复活；**0 号文件行（head_version=0）夹具：条目记 (路径, 0)、回滚按「当时无文件」处理——live 有文件发墓碑删除（source='rollback'）、live 无文件 no-op（S-4）**。
- T-RB1b → Step 18（并入 T-MIG4 执行）：迁移后老检查点回滚比对（§6.2 步骤 5，S-8 拆分——原 T-RB1 依赖迁移夹具的部分移到真机库验证门）。
- T-RB2 → Step 6：两条护栏回归——空目标拒绝（沿用 `rollback-empty-target-guard.test.ts` 形态）、并发改动整体放弃（**会话子树内 MAX(version) 快照 + afterSeq 后消息 id 序列逐 id 比对**双重乐观锁：事务间隙子树内任何写入/删除/rename 推高子树 MAX、或消息 id 序列漂移即放弃——**「行数不变、id 漂移」（间隙删一条又新增一条）必须判为冲突放弃，不比行数比 id 序列**，M1-30；同文短路不误报），沿用 `rollback-fingerprint-lock.test.ts` 的场景矩阵改观测面并补「行数不变、id 漂移」用例；**其他会话持续写入时本会话回滚仍成功**（子树收窄消除跨会话误报的回归锁）。
- T-RB3 → Step 6：undo_send / rewind 截断点语义不变（沿用 rollback.test.ts U 系列）；回滚事务内不删版本（拨回的那一半）、提交后安排清理；**回滚删除 targetTree 外 live 文件发墓碑（source='rollback'）、删除在文件历史可见**（§3.2 拍板的回归锁）；**会话 meta 不受回滚影响**（live 扫描收窄 workplace 子树的回归锁，验收 `prd.md:223`）；**fork 后回滚，会话 meta 同样不被拨动**（fork/copy 播种范围收窄的回归锁，§3.2）。
- T-RB4 → Step 5：capture 紧凑记录——同树去重（连续两条消息树相同只落一条 record）；payload 转义往返（含控制字符**与含 `%` 的文件名**：`%41` 往返不变、**`%25xx` 字面文件名往返不变**（解码只还原 `%XX` 转义、字面 `%25xx` 还原为 `%xx` 后不再二次解码，S-5））；**目录行不入 payload**（capture 扫描谓词 `entry_kind='file'` 的回归锁）；**0 号文件行夹具（S-4）**——head_version=0 的文件行进 payload 记 (路径, 0)、回滚按「当时无文件」处理（与 T-RB1a 共用夹具）。
- T-GC1 → Step 7：五类无引用版本（PRD `prd.md:154` ①~⑤）各自被 version-cleanup 收走；被存活锚点引用的版本与当前版本不收；**孤儿 record 存在时其版本仍被收走**（引用集只算存活锚点的防走偏断言）；引用集以清理执行时刻为准（回滚后立刻清理收走被撤销轮次版本）；**rename 后旧路径的历史版本仍被存活锚点保护不被清理、新路径历史含 `source='rename'` 当前版本**（§3.2 rename 契约的两侧回归锁）；**补偿链 hardDelete 不收走被锚点引用的历史版本**（变更点 15 的「无引用」限定回归锁）。
- T-GC2 → Step 7/17：保留上限——默认 20 只数无引用版本；改设置生效；被引用版本超限不清理。
- T-GC3 → Step 7：checkpoint-record-gc 删除孤儿记录（与 version-cleanup 无先后依赖的独立性断言）；checkpoint 锚点删除（截断、单条消息删除）后对应版本可收；**purge-deleted 队列清空后同批安排 version-cleanup 与 checkpoint-record-gc（安排点②含 purge 链的回归锁，G-2）**。
- T-GC4 → Step 7：blob 回收回归——触发器守卫族（沿用 `vfs-gc-trigger.test.ts` CS-07 形态）在新表上成立；ZIP/角色卡/技能删除链提交后自动触发 blob-gc（验收 `prd.md:249`）；**blob 计数精确等式回归**——`ref_count(H) = COUNT(vfs_revision WHERE content_hash=H)` 且 blob 行存在 ⟺ `ref_count>0` 或 entry head 引用（§6.2 步骤 8 的自动化版，防触发器时序事故）。
- T-ACC1 → Step 8：会话智能体可读本会话 workplace、所属项目 meta/workplace、全局 meta/workplace；同项目其他会话与其他项目全部拒绝（读写、列目录双重断言，验收 `prd.md:211-212`）；**从 `/` 逐级 list 能走到 `/projects/{pid}/meta`**（目录行过滤细则的导航链断言）；**写断言（A-5）**——向全局、所属项目、本会话的 meta 与 workplace 各写入一个文件成功（allowedPaths 范围内全部可写，PRD `prd.md:107` 表格）。
- T-ACC2 → Step 8：`..` 逃逸被拒（normalize 后比对）；glob options.cwd / grep options.pathPrefix 越界被拒；子代理范围与父会话相同（**含子代理读 `/projects/{pid}/meta` 成功**断言，验收 `prd.md:213`）。
- T-SK1 → Step 9：新规范 name 校验（合法/超长/大写/中文拒）；**宽正则口径不被收窄**——中文 `$token` 在 attachment-scanner 扫描层不被拦截；displayName 缺省回落 name；展示名与 name 双向查找；展示名重名管理页拒存、运行时按 name 兜底；**展示名贯通断言（M1-38/M1-39）**——技能管理页/选择器/详情显示 displayName（缺省回落 name）、`PromptSkillIndexEntry.displayName` 必填且两端 prompt-preview 构造点填实；**displayName 可编辑断言（A-1）**——管理页编辑 displayName 保存后 frontmatter 更新、两条保存校验生效（非法字符拒存、重名拒存）、`$` 引用按新展示名命中。
- T-SK2 → Step 11：中文技能迁移——随机 name + displayName 保留 + **两域同名映射同一新 name（覆盖合并保持）** + 禁用清单键改写 + `$旧中文名` 引用仍命中（经 displayName）；name 合规但目录名不一致 → 目录迁就 name。
- T-SK3 → Step 9：skill 工具只剩 load、参数只有技能名；不合规技能文件（含 name≠目录名）在清单中标 invalid 且对话可继续（验收 `prd.md:218`）；管理页改 name 后目录改名、`$` 引用与负清单跟随。
- T-SK4 → Step 9：智能体用文件工具新建合规技能（合规 name 目录 + displayName frontmatter）→ 下一轮清单生效（验收 `prd.md:217`）；fs mv 改目录名后 name≠目录名 → 标 invalid。
- T-AG1 → Step 10：定义文件化读写往返（YAML codec）；坏文件跳过并标 invalid、其余正常、task 候选排除 invalid（翻转 `agent-registry-list-decode-error.test.ts`；**`agent-registry-list-seed.test.ts` 随虚拟 general 合并删除而退役或改写为文件版 general 首位断言**）；task 按展示名命中多个 valid 条目报歧义并列候选（**同层内**重复才歧义；跨层同名被覆盖规则收敛不歧义）；**两层合并（G-38）**——`/projects/{pid}/meta/agents/*.yaml` 条目进合并清单、项目层条目按展示名覆盖同名全局条目（被覆盖全局条目不进清单/不参与 task 候选）、修改项目层定义下一轮对话生效且管理页看到相同结果（验收 `prd.md:217` 按两层解释）。
- T-AG2 → Step 10/11：general 落文件——`listAgentIds` 首位为 general、空 agentId 回落到 general、真实 id 引用迁移后仍解析；**不可删门精确口径**：valid 的 general 被 registry.delete 拒绝、**损坏（invalid）的 general 可经 registry.delete 删除**、任何通道删掉后（含 fs rm）缺失时启动重种；general 损坏标 invalid 时空值回落跳过它退到下一个真实 agent；**删除 agent-config 后启动补种**（§3.4 拍板的回归锁）。
- T-AG3 → Step 10：agent 工具不存在于注册表；提示词无 agent 工具说明；**agent-config 技能正文与 frontmatter description 均无 agent 工具残留引用**（断言范围写明含 frontmatter——`:50` 的 description 经 skillsIndex 每轮进提示词，变更点 32 改写的回归锁，M1-36；验收 `prd.md:219`）。
- T-FH1 → Step 13：三层（全局/项目/会话）文件历史查看——按 path 列版本序列（**时间序**、source、当前标记；消息维度不落库的口径，§3.2 拍板），相邻同 content_hash 合并展示；rename 后新路径历史以 `source='rename'` 当前版本开始、旧路径历史保留（验收 `prd.md:230-233`，界面承载在 T-SF1/Step 14/15 手动验收）。
- T-FH2 → Step 13：单文件还原——产生新版本（source='restore'）、消息不动、历史追加一条 restore 记录、只改该文件；**还原目标内容与当前 head 相同（同文）也发新版本**（restore 不走短路的回归锁，§3.2）；**对墓碑版本的还原 = 恢复已删除文件**（entry 复活 + 最近 active 内容 restore 写入，验收 `prd.md:153`；全局/项目层删除文件的恢复入口）。
- T-FH3 → Step 13/17：超保留上限清理后，当前内容与最近若干版不受影响、更早无引用版本被清（验收 `prd.md:234`，与 T-GC2 衔接）。
- T-LS1a → Step 2/3：EXPLAIN 断言 parent_path 等值查询走 idx_vfs_entry_parent、子树范围查询（含根自身等值分支、上界按 §3.1 后继公式）走 UNIQUE(path)；行数断言——5000 文件子树中列 10 个直接下级读 10 行量级（验收 `prd.md:244`）；**兄弟目录隔离断言**——目录 `/ch` 与 `/chapter` 并存时，`/ch` 的范围扫描不含 `/chapter` 行、rename `/ch` 后 `/chapter` 子树原样（M3-6 公式回归锁）、根层列目录行数正确（parent_path 口径回归锁）。
- T-LS1b → Step 7：新装库（内存库）根行断言（M3-15，**G-2 拆分——根行种子归 Step 7 的 bootstrap 种子段，Step 3 时点无根行，T-LS1a 不含本条**）——bootstrap 种子段建出根行 `/`（path='/'、parent_path=''、directory、head_version=0），从 `/` 逐级 list 能走到 `/projects/{pid}/sessions/{sid}/workplace`（与迁移库同口径）。
- T-LS2 → Step 5：capture 为单次子树扫描——无 per-file N+1 查询（观测面：查库调用计数与文件数无关）、不为建点重复重扫；耗时不随文件数出现平方级或多次全扫增长（口径见 §10 第 7 条；沿用 `checkpoint-capture-transactional.test.ts` 性能基线形态重设阈值）。
- T-LS3 → Step 6：回滚事务内工作区扫描一次（观测面：扫库调用计数），验收 `prd.md:186`。
- T-MT1 → Step 7：同名任务并发去重（安排多次跑一次，验收 `prd.md:250`）；任务中途杀进程 → 重启自动重跑结果一致（验收 `prd.md:251`）；**分批纪律**——任务 run 以 ≤100 行小事务分批、批间让出事件循环（观测面：单事务写入行数上限 / 批间 yield 计数，验收 `prd.md:252`）。
- T-MT2 → Step 7：truncateAfter / truncateMessagesAfter 与单条消息删除不再需要 sweep 且删除后无引用残留（旧缺口的回归锁）。
- T-MT3 → Step 7：purge-deleted 进度回调——批完成回调按序上报 purged 计数（新增能力的契约锁）。
- T-MT4 → Step 5/7：backfill 在紧凑记录形态下的回归——`decideShortCircuit` / `scanGap` / `writeGap` 改读 checkpoint_record 后对缺口会话补点成功、短路口径不变（沿用 `backfill-cursor.test.ts` 等既有形态）；任务体的会话枚举（runAllAtStartup 形态）覆盖多会话。
- T-SF1 → Step 14/15/16：两端冒烟——desktop 三面板合一后浏览/编辑/回滚（**session 面板面向当前会话工作区** `/projects/{pid}/sessions/{sid}/workplace`，决定 A）；mobile 六分支编辑器改单路径；**session→project 模板别名映射两处已删（grep 断言，决定 A）**；**apps/cli 已整体移除且全仓无 `apps/cli` 残留引用（grep 断言，Step 16，决定 B）**；`WorkspaceMutatedPayload` 改 `{changedDirs}` 后 renderer 前缀匹配刷新（含 rename 双目录、batchIngest 多目录）。
- T-SF2 → Step 15：mobile 守卫测试全绿（GONE_PATHS 已登记、层方向不破、设置文案走 i18n）。
- T-SF3 → Step 14：项目/会话改名后路径不变、内容不丢（验收 `prd.md:207`）。
- T-SF4 → Step 15：pull/push 复制链在新键形下往返一致（mobile 类型改动回归锁；core 侧复制在 T-WP1 已锁，本条锁 mobile 端到端，依赖 Step 12）。
- T-WP1 → Step 12：规则读写在新键形下往返一致（dir_rule 以 dir_path、file_rule 以 path 为主键）；copyScope 前缀复制后两侧行路径形状一致；`load-or-fill-file-cache` 命中新键形 file_cache；`ensure-import-dir-rules` 按 targetDir 派生目录链 upsert dir_rule（变更点 17）。

## 风险与回滚方案

1. **迁移失败**：单事务 + fail-fast 断言（脏数据按 §6.1 清洗口径计入可解释差额，不做 fail-fast），任何不可解释异常回滚到迁移前完整状态、启动终止并提示用户（验收 `prd.md:239`）。迁移代码在 Step 18 于真机库副本上验证通过后才允许合入主干流程。回滚手段 = 不合码或还原二进制（数据层无半态）。
2. **迁移后行为回归**：发布后发现的缺陷若局限于新功能，走正常 fix；若数据层损坏（路径错乱 / 版本错号），以迁移前备份恢复——要求发布说明中保留「升级前备份」路径（现有备份机制沿用，不在本方案范围内扩展）。
3. **payload 体积超预算**：若真机副本实测 > 2 MB（编码估算 1.7 MB 留有裕量，但长路径文件名占比可能超估），退化方案：payload 内相对路径做前缀压缩（同前缀条目共享父段），记录格式版本化（`v1` 前缀）以便日后演进；不改动锚点表形态。
4. **清理任务误删被引用版本**：双保险——清理删除条件在 SQL 层再验一次「当前版本或被存活锚点记录引用」，**与 §3.2 应用层集合同键实现（按 version 单键），禁止两套口径**；T-GC1 的第④类与孤儿 record 断言作回归锁。触发器保证 blob 不丢（revision 行被删时 blob 引用递减但 `vfs_entry.content_hash` 守卫保护当前内容）。
5. **双驱动差异**：desktop better-sqlite3 与 mobile op-sqlite 对触发器 / WITHOUT ROWID / 部分索引的支持现状已在用（现有 schema 即依赖），迁移体只用两者都已支持的语句面（无 `ALTER TABLE DROP COLUMN`、无窗口函数、DDL 在事务内可回滚）。**op-sqlite 侧的验证覆盖边界（如实声明）**：op-sqlite 是 RN 原生模块，§6.2 的两条验证路径（node 脚本 / 临时 desktop）都是 better-sqlite3，本迭代没有在验证环境跑 op-sqlite 的现成手段——Step 18 的验证口径为「desktop 驱动全量验证 + 迁移体语句面静态审查（逐条核对为两驱动已支持的普通 DDL/CRUD）」；op-sqlite 的实机验证由合入后的真机回归覆盖（既有发版流程）。
6. **一次性大迭代范围风险**：PRD 已决一个迭代做完不分批（`prd.md:275`）。合入切分（G-8 口径）：**core 全部改动与两端适配是同一合入单元**——Step 1-17（core + workplace 规则域 + agent 域 + 文件历史 + 两端界面 + 设置 + cli 移除）与 Step 19（测试）构成**同一合入单元**，合入前以 Step 18（真机库迁移验证）为门——Step 3 删除 `VfsScope` 公共类型后，core 内消费文件随 Step 3 同批机械适配（core 自洽，**workplace 规则域、agent 域、vfs-revision 与 message-checkpoint 两仓储除外**：workplace 的 mapper 在 Step 2 已换键形而 repository/service 排 Step 12（Step 3～11 暂红、以 Step 12 收口）；agent 的 mapper 与生成物在 Step 1 删除而 file-based 仓储排 Step 10（Step 1～9 暂红、以 Step 10 收口）；两仓储排 Step 4/5（Step 3～4 / 3～5 暂红、分别以 Step 4 / Step 5 收口，G-1）；**pack 相关测试自 Step 1 删 pack 建表起红（读侧与测试处置排 Step 20，以 Step 20 收口，G-9）**），apps 侧（如 mobile `runtime/types.ts:77-84` 的域工厂类型）在各 surface Step（14/15/17）落地前必然类型检查不过——**apps 类型检查允许在 surface Step 收口前暂红**，分支中间态明确「workplace 规则域、agent 域、两仓储、pack 测试与 apps 类型检查允许暂红，分别以 Step 12 / Step 10 / Step 4/5 / Step 20 / Step 14-17 收口为准」；任何一步失败在特性分支内回退，不触碰主干。不采用「core 先行合入」的切分，避免中间态误导为可安全单独合入。
7. **每轮前奏变慢**：智能体定义文件化增加每轮 N 次小文件读；数量级 = 智能体数（通常 <20），与现有技能清单同型。若实测超预期，后续可加「带 mtime 校验的进程内缓存」，本迭代不做。

## 待拍板（已全部裁决）

以下各项原为提请确认的裁决与 PRD 修正口径，**2026-12-05 已由用户/主代理全部拍板**，各条标注「已确认」或「作废」，原「请确认」语义随之关闭。带 ★ 的条目已同步修订 PRD 原文，修订内容随本条列出。

1. **迁移落点纪律裁决**（§6.0）——**已确认**：以 PRD「启动时同步单事务」为准，推翻 `docs/apm/RULE.md:129`「schema_migrations 只登记不搬运」的现行纪律。依据与幂等重入论证见 §6.0；开发时同步修订该条为「小规模、单事务内可完成且幂等的迁移可同步执行；不能在一个事务内完成的才走谓词驱动后台任务」（修订动作列入 Step 11 小项）。
2. **PRD §9 两处现状描述与代码不符**——**已确认**：①「ZIP 导入、角色卡导入、技能整目录删除三条链不触发正文回收」与代码不符——三条链现都在提交后调 `DeferredBlobGc.run`（`vfs-zip-io.service.ts:203` 等），真实缺口是截断链传 `sweepRevisions:false` 不回收（`message.service.ts:440`、`message-transcript-effects.service.ts:34`）、导入分片失败补偿路径无回收、调用点靠人肉维护本身脆弱（`prd.md:195` 已按此改）；②「启动例行维护含检查点回填」与代码不符——现状未注册（bootstrap 只注册两个修复），本次新挂（`prd.md:191` 已按此改）。方案按真实缺口与「新挂」立论（§3.5）。
3. **★「旧会话引用 general 在迁移时转换」前提修正**——**已确认**：全仓没有把 general 写进会话 agentId 或 state 的代码路径；相关物是四处管理页 UI 哨兵——desktop 两处（`AgentEditorView.tsx:85`、`SettingsViews.tsx:766`）与 mobile 两处（`AgentList.tsx:51` 合成行、`AgentEditorScreen.tsx:40` 只读直填分支）。方案按「general 落文件 + 空值回落首项（回落目标自本次起固定为 general，§3.4）+ 真实 id 原样保留 + 四处哨兵改真实 id 语义」处理，**不做字面量替换**；prd.md:270 已决事项已按 ★ 同步修订为「general 落文件；经查全仓无旧会话 general 引用，无需迁移转换（空值回落语义见技术方案）」。
4. **存量版本全局重编号**——**已确认**：PRD 未在「原地重写」与「全局递增」之间给出编号迁移方案；拍板「按时间序重编号 + 映射表同步改写检查点记录」（§6.1 步骤 2），存量版本号会整体改变（文件历史显示的时间与来源不受影响）。**前提是不影响历史回滚**——由 §6.2 步骤 5 强化后的真机库副本实际回滚比对比对实证，未通过不合入。
5. **桌面端「session」面板语义**——**已确认**（2026-12-05 用户拍板）：桌面端原「session」面板改为**直接面向当前会话的工作区**（`/projects/{pid}/sessions/{sid}/workplace`），名实一致；`resolve-vfs-scope.ts:28-30` 与 `PreviewPane.tsx:47-48` 两处 session→project 模板别名映射**全部删除**（本条原稿「面板直接面向 `/projects/{pid}/workplace`」的写法以此为准更正）。面板入口与标题文案相应调整，落 Step 14 / T-SF1。
6. **CLI 破坏性变更**——**作废**（因 apps/cli 整体移除，2026-12-05 用户拍板决定 B）：命令行应用不再维护、整体移除（变更点 39 / Step 16），原「cli 适配与破坏性变更确认」议题不复存在；涉及 cli 的审查意见 M1-40、S-13 随之作废。
7. **★ PRD 表述与代码/方案矛盾的修订**（已直接修改 prd.md——**已确认**，2026-12-05；其中 :185/:245 的性能口径修订另经审查意见 G-5 拍板接受；累计八处——本条下列五组，另 :177 见第 8 条、:270 见第 3 条）：
   - `prd.md:177`「原地重写，不重建文件行」→ 改述为「迁移保持现有回滚数据在迁移前后一一对应；文件与版本的对应关系按路径与版本映射保持，表结构允许重建（物理表重建、entry_id 换代且迁移后不再被引用）」——与 §6.0 的重释声明配套；
   - `prd.md:185`「建检查点的开销不随文件数线性重扫整个工作区」→ 改述为「建检查点是对工作区子树的单次扫描，无逐文件补查、不为建点重复重扫」；`prd.md:245` 验收同步改为「耗时为单次子树扫描加常数次写入，无逐文件查询（不随文件数出现平方级或多次全扫增长）」——快照语义上必须读到每个文件的当前版本号，亚线性不可达（现状 capture 同为一次扫描，`list-session-files.ts:17-19`），T-LS2 断言语义与之对齐；若坚持亚线性则需改为增量脏集设计（检查点只记自上张记录以来的变更文件，本方案未含，复杂度与收益不匹配，不推荐）；
   - `prd.md:199`「排队清理保留进度展示……沿用现有做法」→ 改述为「排队清理要有进度反馈（现状无进度展示：`BackgroundPurge.run` 签名无回调参数、三端触发点全部不等结果仅记日志，进度回调与界面呈现属新增能力，形态由技术方案定义）」——spec §3.5 按新增回调面立论，UI 呈现形态（桌面通知 / 面板角标 / 静默日志）由技术方案在实现时定义，非 PRD 拍板事项；
   - `prd.md:233`「按消息顺序列出变化点」→ 改述为「按时间顺序列出变化点（消息与文件写入天然时序一致）」——版本表不带消息号（消息维度不落库的拍板见 §3.2 文件历史段）；
   - `prd.md:125` 与 `prd.md:279`（已决「展示名与引用」）的「都按展示名找」→ 补「（未命中时按 `name` 兜底匹配）」——迁移后随机编号 `name` 是模型可从 frontmatter 读到的现实输入，name 兜底让「按 name 引用」也可用；这是对已决字面的放宽，已确认；
   - `prd.md:153`「删除也是一个版本……也能恢复已删除的文件」**维持不变**——文件历史的墓碑还原拍板为「恢复」（entry 复活 + 最近 active 内容 restore 写入，§3.2 / 变更点 36），与 PRD 原文一致，无需修订。
8. **「原地重写，不重建文件行」的重释确认**（§6.0 末段）——**已确认**（2026-12-05，主代理裁决）：按目的实现为「逻辑一一对应 + 物理重建表」——路径映射 + 版本号映射（rev_map）+ content_hash 不变，`entry_id` 换代且迁移后不再被引用；PRD `prd.md:177` 已按此改述。若坚持字面「不重建表」，死列清理将依赖 `ALTER TABLE DROP COLUMN`（SQLite ≥3.35，op-sqlite 内嵌版本未查证），三条新索引也需另行落点——不推荐，未采纳。

## 用户决定对照表

本表逐条收录 PRD「已决事项」表的每一行与 2026-12-05 用户的七条补充决定（A–G），标注落点 Step 与对应测试编号，作为开发收尾「需求逐条对照审计」的依据。测试编号体系见 §8；「—」表示该决定由编排/文档承载，无独立测试编号（其实现内容仍在所列 Step 的测试覆盖内）。

| 决定内容 | 落在哪个 Step | 对应测试编号 |
|---|---|---|
| 【已决】技能工具只保留「加载」，参数只有一个技能名，不再有动作字段；其余动作交给通用文件工具 | Step 9（变更点 30） | T-SK3 |
| 【已决】技能名称按 Agent Skills 规范：`name` 为身份（小写字母/数字/连字符 1～64 字符、与目录名一致），另设展示名；存量不一致以技能名为准 | Step 9（变更点 28/29）+ Step 11（迁移改名，§6.1 步骤 7） | T-SK1 / T-SK2 |
| 【已决】智能体名称：文件名是身份（沿用编号形式、不受字符集限制），文件内 `name` 是展示名，可随意取但需唯一 | Step 10（变更点 31/33） | T-AG1 |
| 【已决】技能启停状态留在应用里（独立表、应用界面维护），不进文件；名单键改用 `name`，指向不存在技能的行忽略 | Step 1（skills.sql 值域，变更点 5）+ Step 9（mapper 值域与负清单语义） | T-SK2（键值改写）/ T-SK3（负清单跟随） |
| 【已决】智能体定义身份：`general` 也落成文件；经查全仓无旧会话 general 字面引用，无需迁移转换（空值回落语义见 §3.4） | Step 7（启动缺失重种）+ Step 10（文件化与回落）+ Step 11（迁移落盘） | T-AG2 |
| 【已决】版本管理从始至终一套版本：每次编辑产生版本号，消息检查点记本轮最终版本号；全局、项目层只是没有检查点引用 | Step 4（变更点 14/15） | T-GC1 |
| 【已决】版本保留上限用户可配置，默认每文件 20 份，只数无引用版本；被引用版本与当前版本不计入、永不因上限清理 | Step 7（core 键常量与 version-cleanup）+ Step 17（两端设置入口，变更点 41） | T-GC2 / T-FH3 |
| 【已决】回滚事务内不删版本，提交后立即安排清理；不保留被撤销轮次的版本（同 git reset --hard 预期） | Step 6（变更点 23/24）+ Step 7（接线切换） | T-RB3 / T-GC1 |
| 【已决】会话 tmp 放在 `workplace/tmp/`，参与回滚 | Step 3（overflow-sink 改名与拼装，变更点 18）+ Step 5/6（capture 与回滚覆盖 tmp 子树） | T-RB1a / T-RB4 |
| 【已决】分批方式：一个迭代做完，不分批、不对外发布；全局层放开写权限不以文件历史先完成为前提 | 整体编排（Step 1–20 同一合入单元，风险 6；Step 18 为合入门） | T-MIG4（合入门） |
| 【已决】前端与接口随统一路径一并简化，不能只改底层（apps/cli 经决定 B 整体移除后，范围收敛为桌面/手机两端 + cli 移除） | Step 13/14/15/16/17 | T-SF1 / T-SF2 / T-SF3 / T-SF4 |
| 【已决】后台维护任务收敛到一个域目录统一管理，不做通用任务系统；收敛指统一放置与管理 | Step 7（变更点 34） | T-MT1 / T-MT2 / T-MT3 |
| 【已决】存量中文技能迁移用随机编号 `name`、原中文名转展示名，之后用户可在管理页里改 `name` | Step 11（§6.1 步骤 7）+ Step 9（管理页改 name，变更点 29） | T-SK2 / T-SK3 |
| 【已决】展示名与引用：展示名放 frontmatter；`$` 引用与加载参数按展示名（未命中按 `name` 兜底），界面显示展示名，心智统一 | Step 9（变更点 28/29/30）+ Step 14/15（界面贯通） | T-SK1 / T-SK2 |
| 【A】桌面端原「session」面板改为直接面向当前会话的工作区（`/projects/{pid}/sessions/{sid}/workplace`），名实一致；两处 session→project 模板别名映射删除 | Step 14（变更点 37） | T-SF1 |
| 【B】apps/cli 整体移除（77 文件约 8700 行），清理 tsconfig/knip/ci.yml/package-lock/known-false-positives 等外部引用与文档指引；cli 相关审查意见 M1-40、S-13 作废 | Step 16（变更点 39） | T-SF1（grep 无 apps/cli 残留断言） |
| 【C】存量版本号迁移按时间全局重编号，前提是不影响历史回滚（真机库副本实际回滚比对实证） | Step 11（§6.1 步骤 2）+ Step 18（§6.2 步骤 5 强化） | T-MIG1 / T-MIG4 / T-RB1b |
| 【D】PRD §9 两处现状描述按代码事实修正：三条链现都在提交后触发正文回收（真实缺口为截断链不回收、导入补偿无回收、调用点人肉维护）；检查点回填现状未注册、本次新挂 | 文档修正（PRD §9，已落盘）+ 相关实现 Step 7 | T-MT2（截断链回收）/ T-MT4（回填新挂） |
| 【E】检查点同一文件树状态只存一份记录、消息记记录编号（spec §3.2 现有设计保持） | Step 5（变更点 20/21） | T-RB4 |
| 【F】迁移走启动时同步单事务，推翻 `docs/apm/RULE.md:129` 旧纪律；同步修订 RULE.md 为「小规模、单事务内可完成且幂等的迁移可同步执行；不能在一个事务内完成的才走谓词驱动后台任务」 | Step 11（迁移体 + RULE.md 修订小项） | T-MIG2 / T-MIG3 / T-MIG5 |
| 【G】general 不做字面量替换：落文件 + 空值回落固定 general + 四处哨兵改真实 id 语义 | Step 10（文件化、回落与门禁）+ Step 11（落文件）+ Step 14/15（四处界面哨兵改真实 id 语义，变更点 37/38：desktop `AgentEditorView.tsx`、`SettingsViews.tsx`；mobile `AgentList.tsx`、`AgentEditorScreen.tsx`，G-3 补） | T-AG2（core 侧）；界面哨兵载体为变更点 40 的三个 mobile 测试文件翻修 + Step 14 手动验收（第 8 轮勘误） |
