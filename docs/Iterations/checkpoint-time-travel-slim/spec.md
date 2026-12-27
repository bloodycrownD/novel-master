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

现状的问题有两个：它写一份没人读的清单；并且截断点只取**现存文件**的版本号里最大的——如果快照前最后一步是删文件，被删文件的删除版本比截断点新，回滚时会被一起删掉，文件复活。

改成：

1. 取工作区根 `root = VfsRoots.sessionWorkplace(projectId, sessionId)`。
2. 查该根下所有版本的最大值：`SELECT MAX(version) FROM vfs_revision WHERE path >= #{rootPath} AND path < #{rangeEnd}`（新增 mapper 语句 `vfsRevision.queryMaxVersionInRange`，`rangeEnd = Path.subtreeRangeEnd(root)`）。没有任何版本时得到 `NULL`。
3. 不再调用 `vfsVersionManager.record`：文件条目的当前版本本来就是它最新的版本，为每个文件再记一遍不产生新信息。
4. `snapshotVersion = maxResult ?? ''`，写 `messageManager.updateByParams(sessionId, messageId, { snapshotVersion })`。

仍在事务内。删版本也算在「工作区的样子」里，所以取根下全部版本的最大值，而不是只看现存文件。

---

## 3. 回滚（`MessageCheckpointManager.rollbackTo`）

读 `message.snapshotVersion`：

- `null`：跳过工作区，直接走删消息。
- 否则：`vfsVersionManager.rewindTo(root, snapshotVersion)`，失败包成 `SESSION_FS_ROLLBACK_VFS_RESTORE_FAILED`。

不再查快照记录仓储。`deleteAfterVersion` 的 SQL（`version > #{cutVersion}`）不动。

---

## 4. 消息的其余读写点

- `MessageManager.append`：新消息没带 `snapshotVersion` 时沿用上一条的（原样替换 `checkpointRecordHash` 的继承逻辑）。
- `MessageRepository.copyBySession`（分叉）：复制列清单里把 `checkpoint_record_hash` 换成 `snapshot_version`。
- `clearCheckpointRecordHashesBySession` 改名 `clearSnapshotVersionsBySession`：`UPDATE chat_message SET snapshot_version = NULL WHERE session_id = #{sessionId} AND snapshot_version IS NOT NULL`。调用方只有模板拉取（`TemplateManager.pull` 且 `clearCheckpoints`）。
- `chat-message.mapper.xml`：insert / 投影 / `updateByParams` / `queryLastBySession` 同步换列。

---

## 5. 版本清理（`VersionCleanup.run`）

### 5.1 规则

**会话工作区下的路径**（`/projects/<projectId>/sessions/<sessionId>/workplace/` 前缀），按会话逐个处理：

1. 取该会话所有 `snapshot_version IS NOT NULL` 的消息的**最小**截断点，作为这个会话的底线。
2. 该会话工作区下的一个版本可以删，当且仅当：它不是该文件的当前版本，**并且**同一文件有一个比它新、且不晚于底线的版本。
3. 会话没有任何带快照的消息时，没有底线，这个会话工作区下的版本一个都不删。

**不在任何会话工作区下的路径**（模板、技能等）：沿用现有规则——不是当前版本、按创建序每个路径只保留最近 `limit` 个，`limit` 仍读 `vfs.versionRetentionLimit`。

底线取最小的原因：回滚到最早的快照，需要每个文件「不晚于那个截断点的最新一版」。底线之后的版本全部保留，底线之前每个文件只留这一版，正好覆盖会话里所有快照。

### 5.2 实现

- 底线查询：`chat-message.mapper.xml` 新增 `listSnapshotBaselines`：
  ```sql
  SELECT m.session_id AS session_id, s.project_id AS project_id, MIN(m.snapshot_version) AS baseline
    FROM chat_message m
    JOIN chat_session s ON s.id = m.session_id
   WHERE m.snapshot_version IS NOT NULL
   GROUP BY m.session_id, s.project_id
  ```
  仓储方法 `MessageRepository.listSnapshotBaselines(): Promise<Result<ReadonlyArray<{ sessionId; projectId; baseline }>, AppError>>`。`VersionCleanup` 新增依赖 `messageRepository`，去掉 `checkpointRecordRepository`。
- 候选计算：`VfsVersionRetentionCalculator.collectExcessVersions(rows, currentVersions, baselines, limit)`。签名里 `referencedVersions` 换成 `baselines`；内部按路径是否落在某个基线会话的工作区前缀下分流到 5.1 的两条规则。
- `vfs-revision.mapper.xml` 的 `deleteByParams`：两个分支里的「快照清单保活」子查询（`JOIN chat_message … JOIN checkpoint_record … instr(payload)`）整段删除；「当前版本保活」子查询保留。这是 SQL 层的兜底，真正的筛选在 5.1。
- `VersionCleanup` 不再 import `CheckpointPayload`。

---

## 6. 迁移 `checkpoint-record-retire-v1`

登记在 `SCHEMA_MIGRATIONS` 末尾。跑在 bootstrap 事务内，本身不开事务。四步都要可重复执行：

1. **补零**。
   ```sql
   UPDATE vfs_revision SET version = printf('%020d', version) WHERE typeof(version) IN ('integer', 'real');
   UPDATE vfs_entry SET head_version = printf('%020d', head_version) WHERE typeof(head_version) IN ('integer', 'real');
   ```
   主键 `(path, version)` 补零后仍唯一。`vfs_revision` 的触发器只监听 `content_hash` 的更新，不会被这两句触发。
2. **加列**。`chat_message` 没有 `snapshot_version` 时 `ALTER TABLE chat_message ADD COLUMN snapshot_version TEXT NULL`。
3. **算截断点**。`checkpoint_record` 表存在时：读出全部 `(record_hash, payload)`，在 JS 里用 `CheckpointPayload.decode` 解码，截断点 = 清单里版本号补零后的最大值（清单为空取 `''`），再 `UPDATE chat_message SET snapshot_version = #{cut} WHERE checkpoint_record_hash = #{recordHash}`（列存在才执行）。这一步之后 `CheckpointPayload` 编解码只剩迁移在用，整个文件挪到 `schema-migrations/checkpoint-record-retire-v1/` 目录下。
4. **删表删列**。`DROP TABLE IF EXISTS checkpoint_record`；`chat_message` 有 `checkpoint_record_hash` 列时 `ALTER TABLE chat_message DROP COLUMN checkpoint_record_hash`。

为什么是 20 位：补零后老版本以 `00` 开头，UUIDv7 以 `01` 开头，老版本永远排在所有 UUID 之前；UUID 开头的 `01` 编码的是时间戳，两百多年内不变。

老快照算出的截断点有已知偏差：清单里只有现存文件，快照前最后一步是删文件的话截断点会偏早。这是老数据的固有信息缺失，迁移补不了，只影响升级前拍下的快照。

### 6.1 旧迁移在新装库上的处置（必须同批改）

新装的库会把 `SCHEMA_MIGRATIONS` 从头跑一遍。canonical DDL 不再建 `checkpoint_record` 之后，下面这些旧迁移在新库上会碰到不存在的表或列：

| 旧迁移 | 改法 |
| --- | --- |
| `checkpoint-record-snapshot-version-v1` | 探到 `checkpoint_record` 表不存在就跳过（现在只探列） |
| `chat-message-checkpoint-record-hash-v1` | 同上：表不存在就跳过 |
| `chat-message-inherit-checkpoint-hash-v1` | 同上：表不存在就跳过 |
| `chat-session-drop-copy-columns-v1` | 它引用了 `CheckpointRecordSql.deleteRecordsNotReferenced`；改成文件内的 SQL 常量并加表存在判断，这样 `checkpoint-record.mapper.xml` 才能删 |

表不存在只有两种情况：新装库（记录时代从未开始），或已经跑过 `checkpoint-record-retire-v1`。两种情况下跳过都是对的。

---

## 7. 退役清单

- `resources/sql/schema/checkpoint-record.sql`、`resources/sql/mapper/checkpoint-record.mapper.xml`、`checkpoint-record-snapshot-version-v1.mapper.xml`（及其生成物）。
- `checkpoint-record.port.ts`、`sqlite-checkpoint-record.repository.ts`。
- `checkpoint-record-gc.manager.ts`；`db-maintenance.manager.ts` 手动清理链里对它的调用；`MaintenanceTaskId` 里的 `"checkpoint-record-gc"`；`core-rows.ts` / `core-set.port.ts` 的两处登记。
- `internal/domain/model/message/message-checkpoint.ts` 里 `CheckpointPayloadRecord`、`CheckpointPayloadDigest`、`CheckpointPayloadEntry`。
- `schema-column-alignments.ts` 里 `checkpoint_record_hash` 那一项换成 `snapshot_version`；`novel-master-bootstrap.ts` 去掉 `CHECKPOINT_RECORD_SCHEMA_STATEMENTS`，`SCHEMA_BOOT_VERSION` 加一。
- `gen:sql-mapper` 重新生成，生成物随提交。

`vfs-unified-path-v1` 的历史迁移里也有写 `checkpoint_record` 的语句，但它只在探到更老的表形态时才执行，低于最低支持版本的库本来就会被基线检查拦下，不动。

---

## 8. 测试

改写（按新模型重写用例，不再适用的删除）：

- `message/checkpoint-capture-record.test.ts`、`checkpoint-capture-transactional.test.ts`：capture 取根下最大版本、不调 `record`、空工作区写 `''`、快照前删文件时截断点不早于删除版本。
- `message/rollback-time-travel.test.ts`、`session-fs/rollback-to-message.test.ts`：`NULL` 只删消息；`''` 清空工作区；正常截断点。
- `maintenance/version-cleanup.test.ts`：底线内全保留；底线前每文件只留一版；当前版本不删；无快照的会话不删；非会话路径按 `limit`；删掉消息后再清理会释放。
- `maintenance/checkpoint-record-gc.test.ts`：删除。
- `message/checkpoint-payload.test.ts`、`checkpoint-in-clause-chunk.test.ts`、`checkpoint-seed-*.test.ts`：payload 相关的删除或改成迁移用。
- `bootstrap/` 两个旧迁移测试：补「表不存在时跳过」。

新增 `bootstrap/checkpoint-record-retire-migration.test.ts`，用真 SQLite：

1. 数值与 UUID 混存的版本表，迁移后全是 20 位或 UUID 文本，`ORDER BY version` 顺序为 老版本（按数值）→ UUID。
2. 老快照迁移后消息拿到补零的最大版本号；清单为空得到 `''`；原本没有指针的消息保持 `NULL`。
3. 迁移跑两遍，第二遍不改任何数据、不报错。
4. 全新库跑完整个 bootstrap 不报错，且没有 `checkpoint_record` 表。

---

## 9. 顺序

1. §6.1 旧迁移加固 + §6 新迁移与测试（先让升级路径安全）。
2. §1–§4 领域模型与读写点。
3. §5 清理。
4. §7 退役与重新生成。
5. 核心、桌面、手机三端类型检查；实机走一遍老库升级。

---

## 10. 已知限制

- 老快照的截断点可能偏早（§6 末）。
- 非会话工作区路径仍按「每路径保留 `limit` 个」，没有按时间的保护。
- 快照只覆盖会话工作区；项目层、模板文件的变化不随消息回滚（与现状一致）。
