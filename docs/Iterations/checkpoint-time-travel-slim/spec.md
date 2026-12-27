# 快照瘦身：技术规格

对应 PRD：`prd.md`（同目录）　｜　范围：`packages/core` 为主，两端不涉及字段、只依赖服务签名

---

## 1. 目标形态

### 1.1 数据

| 位置 | 变化 |
| --- | --- |
| `chat_message` | 加列 `snapshot_version TEXT NULL`；删列 `checkpoint_record_hash` |
| `checkpoint_record` 表 | 整表删除 |
| `vfs_revision.version`、`vfs_entry.head_version` | 存量数值型版本号补零成 20 位文本；列声明不动（仍不限定类型） |

`snapshot_version` 的三种取值，读取和迁移两处都要守住：

| 取值 | 含义 | 回滚行为 |
| --- | --- | --- |
| `NULL` | 这条消息没有快照 | 不动工作区，只删消息 |
| `''` | 拍快照时工作区没有任何版本 | 删掉该会话工作区下的所有版本 |
| 一个版本号 | 截断点 | 删掉比它新的版本 |

`''` 之所以安全：补零之后所有版本号都是文本，任何文本都大于空串。

### 1.2 领域类型

- `NovelMasterChatMessage`：`checkpointRecordHash: string | null` 改为 `snapshotVersion: string | null`。
- `MessageChanges`：`checkpointRecordHash?` 改为 `snapshotVersion?: string | null`。
- `MessageTail`：`checkpointRecordHash` 改为 `snapshotVersion`（类型 `string | null`）。
- `MessageCheckpointService`（`capture` / `rollbackTo` / `truncateFrom`）签名不变，两端装配不动。

---

## 2. 记快照（`MessageCheckpointManager.capture`）

现状的问题：截断点只取**现存文件**的版本号里最大的——如果快照前最后一步是删文件，被删文件的删除版本比截断点新，回滚时会被一起删掉，文件复活。

改成：

1. 取工作区根 `root = VfsRoots.sessionWorkplace(projectId, sessionId)`，查该根下的文件条目。
2. **保留** `vfsVersionManager.record(paths, "agent", "valid")`。`VfsManager` 的 `write` / `edit` 不记版本（只有 `save`、删除和这里记），这一步是智能体写入唯一的版本补录点；它对内容没变的文件复用已有版本号。去掉它，智能体改过的文件回滚时会丢。
3. 查该根下所有版本的最大值，作为截断点；没有任何版本时为 `''`。
4. `messageManager.updateByParams(sessionId, messageId, { snapshotVersion })`。

第 3 步新增仓储方法，放在 `VfsRevisionPort`：

```ts
queryMaxVersionInRange(query: VfsRevisionRangeQuery): Promise<Result<string | null, AppError>>;
```

mapper `vfs-revision.queryMaxVersionInRange`：`SELECT MAX(version) FROM vfs_revision WHERE path >= #{rootPath} AND path < #{rangeEnd}`。`MessageCheckpointManager` 新增依赖 `vfsRevisionRepository`。删版本也算在「工作区的样子」里，所以取根下全部版本的最大值。

`''` 只在会话工作区从未有过任何版本时出现；删光文件会留下删除版本，截断点是那个删除版本号而不是空串。

## 3. 回滚（`MessageCheckpointManager.rollbackTo`）

读 `message.snapshotVersion`，判断用 `!= null`（模型的字段是可选的，`NULL` 读出来运行时是 `undefined`；空串必须原样保留，不能被当成空值）：

- 没有值：跳过工作区，直接走删消息。
- 否则：`vfsVersionManager.rewindTo(root, snapshotVersion)`，失败包成 `SESSION_FS_ROLLBACK_VFS_RESTORE_FAILED`。

不再查快照记录仓储。`deleteAfterVersion` 的 SQL（`version > #{cutVersion}`）不动。

## 4. 消息的其余读写点

- `MessageManager.append`：新消息没带 `snapshotVersion` 时沿用上一条的（原样替换 `checkpointRecordHash` 的继承逻辑）。
- `MessageRepository.copyBySession`（分叉）：复制列清单里把 `checkpoint_record_hash` 换成 `snapshot_version`。
- `clearCheckpointRecordHashesBySession` 改名 `clearSnapshotVersionsBySession`：`UPDATE chat_message SET snapshot_version = NULL WHERE session_id = #{sessionId} AND snapshot_version IS NOT NULL`。调用方只有模板拉取（`TemplateManager.pull` 且 `clearCheckpoints`）。
- `chat-message.mapper.xml`：insert / 投影 / `updateByParams` / `queryLastBySession` 同步换列。

---

## 5. 版本清理（`VersionCleanup.run`）

### 5.1 规则

先按**路径结构**判断一个版本是否在会话工作区下（`/projects/<projectId>/sessions/<sid>/workplace/`，用 `VfsRoots` 的路径解析，按路径段判断，不用裸 `startsWith`）。

**会话工作区下的路径**，按会话逐个处理：

1. 取该会话所有带快照的消息的截断点里**最大**的一个（空串不参与），作为这个会话的截断上限。
2. 一个版本可以删，当且仅当：它不是该文件的当前版本，**并且**同一文件有一个比它新、且不晚于截断上限的版本。
3. 会话一条带快照的消息都没有：回滚不会动文件，走下面的老规则。

正确性：回滚到截断点为 C 的快照，每个文件需要的是「不晚于 C 的最新一版」。一个版本只要不是任何截断点之前最新的那版，就没有任何快照需要它——等价于「存在一个比它新、且不晚于最大截断点的版本」。消息删掉后，只有它需要的版本会失去保护，下次清理释放。空串快照回滚是删光，不需要旧版本，所以不参与第 1 步；这也避免了「新会话第一条消息是空串快照 → 整个会话永不清理」。

必须取最大：取最小会保留最早快照之后的全部版本，几乎什么都清不掉。

**其余路径**（模板、技能、没有快照的会话）：沿用现有规则——不是当前版本、按创建序每个路径只保留最近 `limit` 个，`limit` 仍读 `vfs.versionRetentionLimit`。

### 5.2 实现

- 截断上限查询，`chat-message.mapper.xml` 新增 `listSnapshotCeilings`：
  ```sql
  SELECT m.session_id AS session_id, s.project_id AS project_id, MAX(m.snapshot_version) AS ceiling
    FROM chat_message m
    JOIN chat_session s ON s.id = m.session_id
   WHERE m.snapshot_version IS NOT NULL AND m.snapshot_version <> ''
   GROUP BY m.session_id, s.project_id
  ```
  仓储方法 `MessageRepository.listSnapshotCeilings(): Promise<Result<ReadonlyArray<{ sessionId; projectId; ceiling }>, AppError>>`。`VersionCleanup` 新增依赖 `messageRepository`，去掉 `checkpointRecordRepository`。软删除的会话照常计入（与现状一致，purge 之前继续保护）。
- 候选计算：`VfsVersionRetentionCalculator.collectExcessVersions(rows, currentVersions, ceilings, limit)`。`referencedVersions` 参数换成 `ceilings`；路径在会话工作区下且该会话有 ceiling 时走 5.1 第 2 条，否则走 `limit` 规则。
- `vfs-revision.mapper.xml` 的 `deleteByParams`：两个分支里的「快照清单保活」子查询（`JOIN chat_message … JOIN checkpoint_record … instr(payload)`）整段删除；「当前版本保活」子查询保留。
- `VersionCleanup` 不再 import `CheckpointPayload`。

## 6. 迁移 `checkpoint-record-retire-v1`

登记在 `SCHEMA_MIGRATIONS` 末尾。跑在 bootstrap 事务内，本身不开事务。每一步先探测、存在才做：

1. **补零**。
   ```sql
   UPDATE vfs_revision SET version = printf('%020d', version) WHERE typeof(version) IN ('integer', 'real');
   UPDATE vfs_entry SET head_version = printf('%020d', head_version) WHERE typeof(head_version) IN ('integer', 'real');
   ```
   另外把「纯数字、不足 20 位的文本」也补齐（防外部写入的 `"100"`）：`typeof(version) = 'text' AND length(version) < 20 AND version NOT GLOB '*[^0-9]*'` 时 `printf('%020d', CAST(version AS INTEGER))`，`vfs_entry.head_version` 同理。主键 `(path, version)` 补零后仍唯一；`vfs_revision` 的触发器只监听 `content_hash` 的更新，不会被触发（已实测 `ref_count` 不变）。
2. **加列**。`chat_message` 没有 `snapshot_version` 时 `ALTER TABLE chat_message ADD COLUMN snapshot_version TEXT NULL`。
3. **算截断点**。`checkpoint_record` 表和 `checkpoint_record_hash` 列都在时：读出全部 `(record_hash, payload)`，用 `CheckpointPayload.decode` 解码；版本号是纯数字串就 `padStart(20, "0")`，其余（UUID）原样；截断点 = 补零后字符串比较的最大值，清单为空取 `''`；`UPDATE chat_message SET snapshot_version = #{cut} WHERE checkpoint_record_hash = #{recordHash}`。指针指向的记录已不存在的消息保持 `NULL`。
4. **删表删列**。`DROP TABLE IF EXISTS checkpoint_record`；有 `checkpoint_record_hash` 列时 `ALTER TABLE chat_message DROP COLUMN checkpoint_record_hash`（桌面端 SQLite 3.49、移动端 3.51，都支持；没有索引、触发器、约束引用这一列）。

为什么是 20 位：补零后老版本以 `00` 开头；UUIDv7 前 48 位是毫秒时间戳，首位十六进制是 `0`，大约到 2527 年之前不变，所以老版本永远排在所有 UUID 之前。

补零之后，所有传进 SQL 的版本号都必须是库里读出来的形态（`CAST(version AS TEXT) = '9'` 不再命中，要传 20 位的）。现有调用方的版本号都来自库内读出，不受影响。

已知偏差：老快照的截断点只反映清单里的现存文件（§10）。

### 6.1 旧迁移的处置（必须同批改）

新装的库会把 `SCHEMA_MIGRATIONS` 从头跑一遍；v1.5.23 的五域老库也在支持范围内，会真正执行 `vfs-unified-path-v1`。canonical DDL 不再建 `checkpoint_record` 之后：

| 旧迁移 | 改法 |
| --- | --- |
| `vfs-unified-path-v1` | 它在重建检查点那一步写 `checkpoint_record`，并在一致性校验里读它。在该步骤前加 `CREATE TABLE IF NOT EXISTS checkpoint_record (record_hash TEXT PRIMARY KEY, payload TEXT NOT NULL, snapshot_version TEXT NOT NULL DEFAULT '')`，语句放迁移自己的 DDL 文件里。它 import 的 `CheckpointPayload` 路径不变（见 §7） |
| `checkpoint-record-snapshot-version-v1` | 探到 `checkpoint_record` 表不存在就返回（现在只探列）。它的 mapper 与生成物**保留** |
| `chat-message-checkpoint-record-hash-v1` | 同上：表不存在就返回，放在任何写操作之前（否则会把已删的列加回来） |
| `chat-message-inherit-checkpoint-hash-v1` | 同上 |
| `chat-session-drop-copy-columns-v1` | 对 `CheckpointRecordSql.deleteRecordsNotReferenced` 的引用改成文件内 SQL 常量并加表存在判断 |

统一的跳过条件是「`checkpoint_record` 表不存在」：需要这些迁移的库要么本来就有这张表，要么前一步 `vfs-unified-path-v1` 刚把它建出来；表不存在只可能是新装库或已跑过退役迁移。

## 7. 退役与改动清单

删除：

- `resources/sql/schema/checkpoint-record.sql`、`resources/sql/mapper/checkpoint-record.mapper.xml` 及生成物；`scripts/gen-sql-mapper.mjs` 的 `NAMESPACE_TARGETS` 里对应的 `checkpoint_record` 一项（生成器不会自动删孤儿生成物，要手删）。`checkpoint-record-snapshot-version-v1.mapper.xml` 保留。
- `checkpoint-record.port.ts`、`sqlite-checkpoint-record.repository.ts`、`checkpoint-record-gc.manager.ts`。
- `db-maintenance.manager.ts` 手动清理链里对 GC 的调用；`MaintenanceTaskId` 的 `"checkpoint-record-gc"`；`core-rows.ts` 的 import、`CORE_SCOPE_KEYS` 里的 `"checkpointRecordRepository"`、两处 row；`core-set.port.ts` 两处类型；`test/registry/core-rows.test.ts` 对应断言。
- `message-checkpoint.ts` 里的 `CheckpointPayloadRecord`、`CheckpointPayloadDigest`（没有消费者后）。

保留：`checkpoint-payload-codec.ts` 和 `CheckpointPayloadEntry` 留在原位置——`vfs-unified-path-v1` 和退役迁移都还在用。

改动：

- `chat.sql`：`checkpoint_record_hash TEXT NULL` 换成 `snapshot_version TEXT NULL`；`schema-column-alignments.ts` 的对齐项同步换；`novel-master-bootstrap.ts` 去掉 `CHECKPOINT_RECORD_SCHEMA_STATEMENTS`，`SCHEMA_BOOT_VERSION` 加一。
- `message.ts`（字段、构造器、`fromRow`、builder）、`message-changes.ts`、`message.repository.ts`（`toParams`、`queryLastBySession`、`updateByParams`、改名后的清空方法、`copyBySession` 注释）、`message.port.ts`。
- 过时注释：`session.manager.ts`、`template.manager.ts`、`run-agent-turn.service.ts` 里提到快照记录的地方。
- `gen:sql-mapper` 重新生成，生成物随提交。

## 8. 测试

**迁移**（新增 `bootstrap/checkpoint-record-retire-migration.test.ts`，真 SQLite，直接调 `up` 两遍比对数据快照）：

1. 数值、纯数字文本、UUID 混存的版本表，迁移后老版本全是 20 位文本，`ORDER BY version` 为 老版本（按数值序）→ UUID；`vfs_entry.head_version` 同样补零；`vfs_content_blob.ref_count` 不变。
2. 老快照迁移后消息拿到补零后的最大版本号（清单里数字串与 UUID 混排）；清单为空得到 `''`；没有指针、或指针悬空的消息保持 `NULL`。
3. 第二遍 `up` 不改任何数据、不报错。
4. 全新库、v1.5.23 五域老库（`legacy-db-fixtures` 的 `execFiveDomainLegacyDdl`）各自跑完整 `NovelMasterBootstrap.init`：不报错，没有 `checkpoint_record` 表，没有 `checkpoint_record_hash` 列，有 `snapshot_version` 列。
5. 四个旧迁移各自「表不存在时跳过、不写任何东西」。

**运行时**（按新模型改写，不再适用的删除）：

- `checkpoint-capture-record.test.ts`、`checkpoint-capture-transactional.test.ts`：保留 `record` 调用；截断点不早于根下最大版本；快照前最后一步是删文件时截断点是删除版本号；从未有版本的工作区写 `''`；智能体用 `write`/`edit` 改过的文件在 capture 后回滚能保留。
- `rollback-time-travel.test.ts`、`session-fs/rollback-to-message.test.ts`：`NULL` 只删消息；`''` 清空工作区；正常截断点；`''` 读出来不被丢。
- `maintenance/version-cleanup.test.ts`：截断上限前的中间版本被删；每个截断点之前最新的一版保留；当前版本不删；首条消息是空串快照的会话能正常清理；没有快照的会话走 `limit`；删掉末尾消息后再清理，只有它需要的版本被释放；同一项目多个会话互不影响；清理前后每条带快照的消息回滚结果一致。
- `chat/fork-copy-parity.test.ts`：分叉后两个会话各自回滚互不影响。
- `vfs/vfs-revision.repository.test.ts`：删掉「快照清单保活」那组，保留「当前版本保活」。

**跟着改的存量测试**（它们引用了要删的表、列、生成物）：`bootstrap/session-soft-delete-schema.test.ts`、`bootstrap/vfs-unified-path-migration.test.ts`（改为断言最终没有 `checkpoint_record`、消息有 `snapshot_version`）、`vfs/unified-schema-mapper-smoke.test.ts`、`bootstrap/chat-message-inherit-checkpoint-hash-migration.test.ts`（去掉对末尾迁移 id 和 `SCHEMA_BOOT_VERSION` 具体值的断言）、`helpers/checkpoint-db.ts`、`message/rollback-unified.test.ts`、`vfs/vfs-batch-ingest-revision-alignment.test.ts`、`agent/agent-runner.test.ts`、`tool/tool-runner-parallel.test.ts`。`checkpoint-payload.test.ts` 保留（codec 还在用）；`checkpoint-record-gc.test.ts`、`checkpoint-in-clause-chunk.test.ts`、`checkpoint-seed-*.test.ts` 删除。

## 9. 顺序

每一步做完都要能编译、测试能跑：

1. §6.1 旧迁移加固 + §6 新迁移与迁移测试。
2. §1–§4 领域模型与读写点，`chat.sql` 与对齐项换列。
3. §5 清理。
4. §7 退役、重新生成、跟着改的存量测试。
5. 核心、桌面、手机三端类型检查；实机走一遍老库升级。

## 10. 已知限制

- 改名、移动不随消息回滚：`mv` 不记版本，还会把历史版本行的路径一起改掉。
- 升级前拍下的老快照，截断点只反映清单里的现存文件：拍之前最后一步是删文件的话会偏早；从五域老库迁来、条目全被剔除的空清单记录会得到 `''`，回滚会清空工作区（与现状一致）。
- 没有快照的会话、非会话工作区路径仍按「每路径保留 `limit` 个」。
- 快照只覆盖会话工作区；项目层、模板文件的变化不随消息回滚。
