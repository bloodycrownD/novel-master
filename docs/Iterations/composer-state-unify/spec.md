---
date: 2026-12-28
---

# 输入框状态统一：草稿与批注合并持久化 技术规格（SPEC）

## 需求来源与探索说明

- 需求文档：`docs/Iterations/composer-state-unify/prd.md`（非标准 PRD，没有 YAML Front Matter，也没有 `dependency` 字段；来源路径以本行为准）。
- 范围：`packages/core` 为主，手机端 `apps/mobile` 跟随接口变化；桌面端已从本分支移除，不在本次范围内。
- 探索方式：本次环境未提供 `Explore` 子代理入口，以下结论由主代理以只读方式直接检索代码、SQL mapper、测试与架构守卫后手工汇总；所有关键变更点都附了 `文件:行号` 证据。未读取或尝试修改正在被其他子代理处理的桌面端目录与 `packages/core/test/` 之外的文件。
- 现状基线：`packages/core` 的 `chat_session.composer_draft_json` 存文本/附件/tokenRanges；批注草稿在 `ChatAnnotateDraftStore` 进程内 Map；session kkv 的 `user_vfs_pending` 已是无写方的死域；回滚由 `RollbackWithDraftManager.withDraft` 清 `SESSION_KKV_COMPOSER_STATUS_DOMAINS`（`file_cache` + `user_vfs_pending`）。

## 负责人的决定（2026-12-28 已确认）

以下七点原为待确认项，现已全部定下，正文按这些结论写定。

1. **`project-composer-status` 只有批注这一路**。现状 `ProjectComposerStatusManager` 只有 annotate 的 chip；文件标记、用户操作记录早已拆除，没有另一路可「去掉」。PRD 里「只留文件标记」是写错了，已改正。本 spec 保留 `forSession` 作为手机端投影，只把取批注的来源换成新服务。
2. **验证口径**：迁移本体、迁移专用 mapper 与迁移测试必须出现 `composer_draft_json` 和 `user_vfs_pending`（要读它、删它）。所以「搜不到」的口径是：生产运行时代码（`packages/core/src`、`apps/mobile/src`，排除 `generated/migration`、迁移文件、测试、文档）里不再出现 `user_vfs_pending`、`SESSION_KKV_COMPOSER_STATUS_DOMAINS`、`chatAnnotateDraftStore`、`composer_draft_json`。
3. **`subscribe` 只发不带数据的变更信号**。接信号的只有两处：输入框控制器（刷新批注标记）、正文预览面板（刷新正文里的批注高亮）。它们都只关心批注。批注增删改、`clear`、`resetAfterRollback` 发信号，收到的人自己去库里读；**只存文本不发信号**——没有接收方，而且手机上每敲一个字都会存一次草稿。查询本身是实时的，每次都直接读 SQLite。
4. **只删对话不清文件缓存**。`truncateFrom` 是「从某条消息起删掉后面的对话」，不动文件，缓存仍然是对的；`rollbackTo` 改文件，照旧清。旧实现里只删对话也清了缓存，是多做的。
5. **手动重置常驻工作区不清批注草稿**。批注是用户写好还没发的东西，重置工作区不该弄丢它。旧实现也不清。
6. **接受首帧空态**。不设内存副本，切换会话或重启后输入框先渲染空态，读到草稿后回填。这是一次 SQLite 单键读取，通常一两毫秒。
7. **不做旧版本应用的兼容**。删列后旧版本读到会报缺列，但安卓正式包不允许降级安装，走不到这条路；从备份恢复是「新应用读旧库」，由迁移处理。

## 设计目标

1. 输入框的未发送状态合并为一个 `ComposerDraft`（`text`、`attachments`、可选 `tokenRanges`、`annotates`），以整份 JSON 存在 session kkv 的 `composer` 域 `draft` 键中，不设内存副本。
2. 会话表 `chat_session` 不再保存草稿；改草稿不再碰会话更新口，因此不会拨动 `updated_at_ms`，打字不会让会话在列表里上浮。
3. 批注草稿随草稿一起持久化；杀进程重启后批注仍在；回滚时按规则恢复或清空整份草稿。
4. `user_vfs_pending` 死域连同常量、清理调用一起删除；session kkv 的三个域各有仓储当主人（`ComposerDraftRepository`、`FileCacheRepository`、`StreamMetricsRepository`），域名常量不再公开导出，回滚管理器不再知道任何域；`SESSION_KKV_COMPOSER_STATUS_DOMAINS` 删除。
5. 旧数据库通过一次性迁移 `composer-draft-unify-v1` 无损搬运草稿并删列；迁移可重复执行（二次初始化不报错）。
6. 手机端跟随改异步调用，去掉 `ChatComposerDraft` 的内存 Map 与静态持久化逻辑；批注调用点在事件处理/副作用里补 `await`。

## 总体方案

### 1. 数据契约（`api/model/chat/composer-draft.schema.ts`）

`ComposerDraft` 的形状按 PRD 扩为：

```ts
export const composerDraftSchema = z.object({
    text: z.string(),
    attachments: z.array(messageAttachmentSchema).transform((items) => items.filter((item): item is ComposerDraftAttachment => item.source === "attach")),
    tokenRanges: composerDraftTokenRangesSchema.optional(),
    annotates: z.array(annotateDraftSchema),
}).strict();

export type ComposerDraft = z.infer<typeof composerDraftSchema>;

/** save 写侧入参：只改正文/附件/区间，annotates 由服务保留。 */
export type ComposerDraftSaveInput = {
    text: string;
    attachments: readonly MessageAttachment[];
    tokenRanges?: readonly ComposerDraftTokenRange[];
};
```

实现口径：

- `parseJson(raw)`：
  - 顶层不是 record 或 JSON 解析失败 → 空草稿 `{ text: "", attachments: [], annotates: [] }`；`annotates` 必须始终存在（缺省 `[]`），`tokenRanges` 仍按旧口径“缺失或非法就不写自有键”。
  - `attachments` 保持逐条降级：只保留 `source === "attach"` 且通过 `messageAttachmentSchema` 的项；非法项丢弃但不影响正文/批注。
  - `annotates` 逐条用 `annotateDraftSchema.safeParse` 校验，非法项丢弃、合法项保序保留；缺省/非数组 → `[]`。这样旧的 `composer_draft_json`（没有 annotates）读起来自然得到空数组，也支持迁移把 annotates 补成 `[]`。
- `serializeJson(draft)`：
  - 输入类型为 `ComposerDraftSaveInput & { annotates?: readonly AnnotateDraft[] }`（或直接 `ComposerDraft` 的子集），保留 `tokenRanges === undefined` 不写该键、`tokenRanges: []` 照写的旧 D1 语义。
  - 过滤 `attachments` 只留 attach；过滤 `tokenRanges` 非法区间；`annotates` 输出规范化后的数组（每条按 schema 过滤非法项，默认 `[]`）。
  - `text === ""` 且 `attachments.length === 0` 且 `annotates.length === 0` → 返回 `null`（等价于清空，不写空对象）；只有 annotates 的草稿仍然写出 JSON。
- `api/model/chat/index.ts` 增补导出 `ComposerDraft`、`ComposerDraftSaveInput` 类型；`annotate-draft.schema.ts` 的注释改为“由 ComposerDraftService 统一持久化”，不再写“禁止写入 composer_draft_json”。

### 2. Session KKV 域常量（`api/model/session-kkv/session-kkv-domains.ts`）

最终只保留：

```ts
export const SESSION_KKV_DOMAIN_FILE_CACHE = "file_cache" as const;
export const SESSION_KKV_DOMAIN_COMPOSER = "composer" as const;
export const COMPOSER_DRAFT_KEY = "draft" as const;
export const SESSION_KKV_DOMAIN_STREAM_METRICS = "stream_metrics" as const;
export const STREAM_METRICS_FINAL_RATE_KEY = "finalRate" as const;
```

删除 `SESSION_KKV_DOMAIN_USER_VFS_PENDING`、`USER_VFS_PENDING_QUEUE_KEY`、`SESSION_KKV_COMPOSER_STATUS_DOMAINS`。同步清理 `session-kkv.port.ts`、`sqlite-session-kkv.repository.ts`、`sqlite-session-kkv.manager.ts`、`load-or-fill-file-cache.manager.ts` 中引用 `user_vfs_pending` / `SESSION_KKV_COMPOSER_STATUS_DOMAINS` 的注释与注释性说明，避免死名字残留。

### 3. 仓储：`ComposerDraftRepository`

- 端口：`internal/domain/repository/chat/port/composer-draft.port.ts`
- 实现：`internal/domain/repository/chat/impl/composer-draft.repository.ts`
- 形态：继承 `BaseRepository`、经 `TdbcTemplate` 直接读写 `session_kkv_entry`（`composer` 域不在 `file_cache` 分流分支，走旧表 `SessionKkvSql` 即可），不依赖 `sessionKkv` 管理器，保持 repo 层纯净。

```ts
export interface ComposerDraftRepositoryPort {
    query(sessionId: string): Promise<Result<ComposerDraft | null, AppError>>;
    save(sessionId: string, draft: ComposerDraft): Promise<Result<void, AppError>>;
    clear(sessionId: string): Promise<Result<void, AppError>>;
}
```

- `query`：`SessionKkvSql.getByKey`（`{ sessionId, domain: SESSION_KKV_DOMAIN_COMPOSER, key: COMPOSER_DRAFT_KEY }`）；无行 → `Result.ok(null)`；有行 → `ComposerDraftSchema.parseJson(value)` 返回（坏 JSON 由 parse 降级为空草稿，不抛错）。
- `save`：先 `ComposerDraftSchema.serializeJson(draft)`；返回 `null` 时改走 `clear`（不写空行）；否则 `SessionKkvSql.upsert` 一次写入整份 JSON 字符串。
- `clear`：`SessionKkvSql.deleteLegacyByKey`，删掉该会话的 `draft` 键；会话物理删除仍由 `SessionDataPurge.clear` 调用 `sessionKkvRepository.clearSession(sessionId)` 整表清掉（`packages/core/src/internal/domain/manager/maintenance/purge-deleted.manager.ts:54`）。

### 4. 服务：`ComposerDraftService` 与 `ComposerDraftManager`

按本仓分层守卫，`api/service/**` 不允许 import `internal/domain/repository/**`（`service-no-storage.test.ts` 规则①）。因此：

- 业务逻辑与订阅者集合落 `internal/domain/manager/chat/composer-draft.manager.ts`（`ComposerDraftManager`），行名 `composerDraftManager`，加入 `CORE_STICKY_KEYS`（监听器集合跨 install 换代保留；草稿值本身不缓存）。
- 仓储调用经内部行 `composerDraftRepository`（`CoreContainerRows`）。
- `api/service/chat/impl/composer-draft.service.ts` 的 `DefaultComposerDraftService` 是逐方法转调 `CoreContainer.get("composerDraftManager")` 的薄壳；服务端口 `api/service/chat/port/composer-draft.port.ts` 暴露给两端：
  - 端口 export 在 `api/service/chat/index.ts` 增加 `export type { ComposerDraftService }`，同时移除 `AnnotateDraftService` 导出。

端口签名（所有方法返回 `Result`，除订阅）：

```ts
export interface ComposerDraftService {
    get(sessionId: string): Promise<Result<ComposerDraft, AppError>>;
    save(sessionId: string, draft: ComposerDraftSaveInput): Promise<Result<void, AppError>>;
    addAnnotate(sessionId: string, draft: AnnotateDraft): Promise<Result<void, AppError>>;
    updateAnnotate(sessionId: string, id: string, patch: Pick<AnnotateDraft, "userAnnotation"> & Partial<Pick<AnnotateDraft, "originalText">>): Promise<Result<void, AppError>>;
    removeAnnotate(sessionId: string, id: string): Promise<Result<void, AppError>>;
    annotateChips(sessionId: string): Promise<Result<MessageAttachment[], AppError>>;
    clear(sessionId: string): Promise<Result<void, AppError>>;
    resetAfterRollback(sessionId: string, message: NovelMasterChatMessage): Promise<Result<void, AppError>>;
    subscribe(listener: (sessionId: string) => void): () => void;
}
```

实现细节（`ComposerDraftManager`）：

1. **无草稿内存副本**：只持有 `listeners: Set<(sessionId: string) => void>` 与按会话串行化写入的 Promise 链 `Map<string, Promise<unknown>>`；不缓存 `ComposerDraft` 值。`get` 每次读仓，缺行返回 `Result.ok({ text: "", attachments: [], annotates: [] })`。
2. **按会话串行**：读改写型操作（`save`/`addAnnotate`/`updateAnnotate`/`removeAnnotate`/`clear`/`resetAfterRollback`）与 `get`/`annotateChips` 都经同一个按 `sessionId` 的队列串行执行；队列只用于防止并发读改写互相覆盖（例如打字连发 `save` 与批注 `addAnnotate` 交错导致 annotates 丢失），不是草稿缓存。队列结束后清理 Map 项，链上一次失败不能卡死后续操作。
3. **`save` 保留 annotates**：队列内先读出当前草稿，写回 `{ text: draft.text, attachments: draft.attachments, tokenRanges: draft.tokenRanges, annotates: current.annotates }`；`tokenRanges` 按入参原样（undefined 不写字段，[] 写空数组）；`serializeJson` 负责过滤非 attach 附件和坏区间。写成功后**不广播**（理由见待确认 3）。空闲时不写行：若序列化结果为 `null` 则删除 kkv 键。
4. **批注 CRUD**：
   - `addAnnotate`：追加一条 `{...draft}`（沿用旧 store 允许同 path 多条、id 不去重）；写成功广播。
   - `updateAnnotate`：按 id 改 `originalText` / `userAnnotation`（`patch.originalText ?? 旧值`）；找不到 id 则返回 `Result.ok(undefined)` 不写不广播。
   - `removeAnnotate`：按 id 过滤；不存在则返回成功不写不广播；写成功广播（即使删空也写空/清行）。
5. **`annotateChips`**：从 `get` 的 `annotates` 按旧 `ChatAnnotateDraftStore.chips` 口径投影：跳过 `AnnotateDraftSchema.isMessagePath(path)` 的伪 path，按 `path` 去重，每条产出 `{ name: path, source: "user_ops", type: "text", content: null, path, action: "annotate" }`。`list` / `has` 不再单独开方法：调用方用 `get().annotates` 和 `annotates.length > 0` 判断。
6. **`clear`**：删 kkv 键并广播（发送成功、切换清空都走这里；整份草稿一起清）。
7. **`resetAfterRollback(sessionId, message)`**（取代 `RollbackWithDraftManager.withDraft` 整段）：
   - 若 `ChatMessageClassifier.isUndoSendEligible(message)` 为真：用 `AttachmentXmlCodec.decodeAnnotateDrafts(message.attachments)` 解析批注（内部会过滤伪 path、生成新 id）；解出 0 条时保持现有草稿不动（与旧行为“纯文本 undo_send 不碰未发送批注”一致）；解出 ≥1 条时把它们追加到当前草稿的 `annotates`，保留现有 `text`/`attachments`/`tokenRanges`（未发送草稿与恢复批注并存），保存并广播。
   - 否则：清空整份草稿（`clear`）并广播。
   - 保存失败沿 `Result.err` 返回；回滚失败时本方法不会被调用，草稿保持原样。
8. **`subscribe(listener)`**：加入 `listeners`，返回退订函数；广播只传 `sessionId`，不携带数据（界面收到后自己 `get`）。

### 5. 回滚与 `file_cache` 归属

现状：`MessageCheckpointManager.truncateFrom` / `rollbackTo` 在删除消息后遍历 `SESSION_KKV_COMPOSER_STATUS_DOMAINS` 调 `sessionKkvRepository.clearDomain`，把 `file_cache` 与 `user_vfs_pending` 一起清（`message-checkpoint.manager.ts:74-82`、`:119-127`）；`RollbackWithDraftManager` 在 `run()` 成功后读消息决定 `add` / `clear` 批注（`rollback-with-draft.manager.ts:37-56`）。`file_cache` 域在核心包里被七个文件直接碰：`load-or-fill-file-cache.manager.ts` 写、`assemble-workplace-display.manager.ts` 读、`overflow-sink.manager.ts` 写；`clear-session-prompt-caches.manager.ts`、`run-compaction.manager.ts`、置位、回滚四处各自清它。

目标：

1. **每个 session kkv 域建一个仓储当主人**（负责人决定）。共三个域：
   - `FileCacheRepository`：端口 `internal/domain/repository/workplace/port/file-cache.port.ts`，实现 `impl/file-cache.repository.ts`。方法按现有读写形态定，至少 `get(sessionId, key)`、`set(sessionId, key, value)`、`clear(sessionId)`。`file_cache` 现在被七个文件直接碰：`load-or-fill-file-cache.manager.ts` 写、`assemble-workplace-display.manager.ts` 读、`overflow-sink.manager.ts` 写；`clear-session-prompt-caches.manager.ts`、`run-compaction.manager.ts`、置位、回滚四处各自清。全部改成经它。
   - `ComposerDraftRepository`：见第 3 节。
   - `StreamMetricsRepository`：端口与实现放在会话运行状态自己的仓储目录下，方法按 `session-run-unit.manager.ts` 现有的读写形态定（它现在是这个域唯一的使用方）。
   - **`session-kkv-domains.ts` 整个删除**，`api/model/session-kkv/index.ts` 里的转导出同步删。域名与键名成为各自仓储文件里的私有常量，不再公开导出。
   - 规矩：针对某个域的读、写、清一律走该域的仓储；不区分域的整会话操作（`clearSession`、数据清理按域回收）留在裸的 session kkv 仓储。手机端 `useChatTabController`、`useChatTabMessageActions`、`workplace-block.service`、`project-composer-status.*` 直接用 session kkv 的地方，改走对应的仓储或服务。
2. **回滚编排搬到 `manager/chat`**：删除 `RollbackWithDraftManager` 及其行，新增 `internal/domain/manager/chat/session-rollback.manager.ts` 的 `SessionRollbackManager`（行名 `sessionRollbackManager`），`DefaultSessionFsService` 改取这一行。它依赖 `manager/message-checkpoint`、`FileCacheRepository` 与 `ComposerDraftManager`：
   - `rollbackTo(messageId)`：先 `messageRepository.queryById` 读消息（找不到返回 `SESSION_FS_ROLLBACK_MESSAGE_NOT_FOUND`）；调 `messageCheckpointManager.rollbackTo(messageId)`；成功后，若消息的 `snapshotVersion != null`（说明文件真的被回退了），调 `fileCacheRepository.clear(sessionId)`；随后调 `composerDraftManager.resetAfterRollback(sessionId, message)`。任一步失败沿 `Result.err` 返回。
   - `truncateFrom(messageId)`：读消息 → `messageCheckpointManager.truncateFrom` → 成功则 `resetAfterRollback`；不动文件，不清文件缓存。
3. **`MessageCheckpointManager` 清场**：删除 `SESSION_KKV_COMPOSER_STATUS_DOMAINS` import 和两段 `clearDomain` 循环，只保留版本回退 + 删消息；不再知道 `file_cache` / `user_vfs_pending` / 草稿。
4. **失败语义**：`messageCheckpointManager` 内部仍是事务，回滚 / 删消息失败时草稿与文件缓存都不动；清缓存或 `resetAfterRollback` 发生在事务提交之后，失败会沿 `Result` 报给调用方，但消息与工作区已按回滚提交。该已知窗口写入风险节。

### 6. 迁移 `composer-draft-unify-v1`

文件：`internal/bootstrap/schema-migrations/composer-draft-unify-v1.ts`，注册进 `SCHEMA_MIGRATIONS` 数组（`internal/bootstrap/schema-migrations/index.ts` 末尾），并在 `SCHEMA_BOOT_VERSION`（`internal/bootstrap/novel-master-bootstrap.ts:86`，当前 `43`）上按仓库纪律 +1 → `44`（本次同时改了 canonical DDL 与 `SCHEMA_COLUMN_ALIGNMENTS`，必须 bump）。

迁移专用 SQL 放新 mapper：`resources/sql/mapper/composer-draft-unify-v1.mapper.xml`，namespace `composer_draft_unify_v1`，生成到 `internal/generated/migration/`（在 `packages/core/scripts/gen-sql-mapper.mjs` 的 `NAMESPACE_TARGETS` 注册 `composer_draft_unify_v1: "internal/generated/migration"`）。语句：

- `listComposerDraftRows`：`SELECT id, composer_draft_json FROM chat_session WHERE composer_draft_json IS NOT NULL AND composer_draft_json != ''`
- `deleteUserVfsPending`：`DELETE FROM session_kkv_entry WHERE domain = 'user_vfs_pending'`

`up(tx)` 步骤（全部在同一 bootstrap 事务内，失败整体回滚）：

1. 用 `BootstrapProbeSql.probeChatSessionColumns` 探测 `chat_session` 列。
2. 先执行 `deleteUserVfsPending`（无论旧列在不在都清一次，幂等；清掉残留死域行）。
3. 列里没有 `composer_draft_json` → 直接返回（新库/已删列库跳过；二次执行不报错）。
4. 查询 `listComposerDraftRows`；逐行：
   - `raw = String(row.composer_draft_json)`；`ComposerDraftSchema.parseJson(raw)` 得到老草稿（旧 JSON 没有 `annotates`）；
   - 组装 `{ ...parsed, annotates: [] }`（迫使 annotates 补成空数组）；`serializeJson` 为 `null` 的行跳过；
   - 用 `SessionKkvSql.upsert` 写入 `{ sessionId: row.id, domain: SESSION_KKV_DOMAIN_COMPOSER, key: COMPOSER_DRAFT_KEY, value: json }`。
5. 执行 `ALTER TABLE chat_session DROP COLUMN composer_draft_json`（DDL 通道豁免 mapper 的既有形态，沿用 `chat-project-drop-agent-config-json-v1` 先例，常量写在迁移文件内）。
6. 记日志（迁移条数）。

同时做：

- `resources/sql/schema/chat.sql` 删除 `composer_draft_json TEXT NULL` 行；重新生成 `schema.generated.ts`。
- `schema-column-alignments.ts` 删除 `composer_draft_json` 对齐项（`schema-column-alignments.ts:33-37`）；不再让旧库补这个列。
- `chat-session.mapper.xml` 的 `selectColumns` / `insert` / `updateById` 删掉该列与 `composerDraftJson` 参数（注释“10 个命名参数”改 9 个）；重新生成 `chat_session.mapper.generated.ts`。
- `Session` / `SessionRow` / `SessionUpdateChanges` / `SessionChanges` / session 仓储 `rowToSession`/`hasChanges`/`updateParams`/`insert` / `SessionManager.updateByParams` 全部删除 `composerDraftJson` 字段与分支。
- 新库 canonical DDL 不建该列；迁移只在旧列存在时执行拷贝与删列。

### 7. 手机端适配

手机端原则：**不再有模块级草稿 Map / 静态读写**；`chatSessionsApi` 与 `annotateDraft` 两层全部异步走核心 `composerDraftService`；界面自己在 effect/事件里 await，并通过订阅重读。

1. **`lib/logic/chat/composer-draft.ts`**：删 `bySession`、`listeners`、`persistAttachTextDraft`、`write`、`writeState`、`clear`、`hydrateFromDb`、`applyComposerStatusAttachmentsReplace`、`refreshComposerAnnotateChips`、`subscribe`、`notifyDraftListeners`。只保留纯类型/纯函数：
   - `export type ChatComposerDraft = ComposerDraft`（从 core model 取类型）；
   - `buildDraft(text, attachments, tokenRanges, annotates = [])`：拷贝数组，`tokenRanges === undefined` 时不写自有键（保 D1 语义）；
   - 可选 `annotateChips(annotates)` 纯投影（若复用）；不 import `Container`/`CoreServices`/service。
2. **`annotateDraft` 两层**（`lib/repository/annotate-draft/impl/annotate-draft.repository.ts`、`lib/service/chat/port/annotate-draft.port.ts`、`lib/service/chat/impl/annotate-draft.service.ts`）：
   - 仓储用 `CoreServices.get('composerDraftService')` 逐方法转调（旧实现取 `annotateDraftService`，换行名即可）；服务层仍经 `Container.get('annotateDraftRepository')` 转调，依赖经取值属性现取。
   - 方法全部返回 `Promise<Result<...>>`：
     - `list(sessionId): Promise<Result<readonly AnnotateDraft[], AppError>>`（`get(...).annotates`）
     - `has(sessionId): Promise<Result<boolean, AppError>>`（`annotates.length > 0`）
     - `chips(sessionId): Promise<Result<MessageAttachment[], AppError>>`（`annotateChips`）
     - `add/update/remove/clear`：`Promise<Result<void, AppError>>`（分别对应 `addAnnotate`/`updateAnnotate`/`removeAnnotate`/`clear`）
     - `subscribe(listener): () => void` 仍同步
     - 删除 `union`（没有调用方，统一由草稿内 `annotates` 提供）。
   - 对 `sessionId == null || ''` 的查询返回 `Result.ok([])` / `Result.ok(false)` / `Result.ok([])`，写操作返回 `Result.ok(undefined)`（沿用旧包装的静默 no-op 口径，避免全部调用点判空）。
3. **`SessionsApi`**（`lib/service/chat/port/sessions-api.port.ts` / `impl/sessions-api.service.ts`）：
   - 删除 `ComposerDraftPayload`、`writeComposerDraft` / `writeComposerState` / `hydrateComposerDraftFromDb`；新增/替换为：
     - `readComposerDraft(sessionId: string): Promise<Result<ComposerDraft, AppError>>`
     - `saveComposerDraft(sessionId: string, draft: ComposerDraftSaveInput): Promise<Result<void, AppError>>`
     - `clearComposerDraft(sessionId: string | undefined): Promise<Result<void, AppError>>`
     - `subscribeComposerDraft(listener: (sessionId: string) => void): () => void`
   - 实现经 `CoreServices.get('composerDraftService')`（与 `loadAgentMeta` 同文件已引入 `CoreServices`）；空 sessionId 写/清直接 `Result.ok(undefined)`，读由调用方保证非空。
   - 保存 `attachments` 时直接传界面状态（含 annotate chip 也没关系，核心 `serializeJson` 只保留 `source === 'attach'`），从而不会丢掉真实附件。
4. **`useChatComposerController`**：
   - 初始 state 改为空（`text: ''`、`attachments: []`、`tokenRanges: []`），不再调用任何同步 `ChatComposerDraft.readState`；新增 `syncFromDraft` 改为异步：`await readComposerDraft(sessionId)`，成功后判 `cancelled`/读序号防止旧请求覆盖新会话（会话切换时保留一个 `readSeq` 或等价 epoch），更新 `text`/`textRef`、`attachments`（显示 chip = 草稿真实 `attachments` ∪ `projectComposerStatus.forSession` 返回的 annotate chip；含拉取失败降级为空）、`tokenRanges` 及 D1 兜底扫描/自愈过滤（保留现有 `filterValidTokenRanges`、`setComposerText` 下发与 `prevCursorRef` 逻辑）；`hasAnnotateDrafts` 改为 `useState`，随同步结果更新。
   - 水化 effect 调 `void syncFromDraft()`；订阅 effect 改 `chatSessionsApi.subscribeComposerDraft(changedId => { if (changedId === sessionId) void syncFromDraft(); })`；删除 `annotateEpoch` 与旧的 `annotateDraft.subscribe` 第二订阅（统一为一个订阅）。
   - `persistDraft(nextText)`：调用 `saveComposerDraft(sessionId, { text: nextText, attachments: attachmentsRef.current, tokenRanges: tokenRangesRef.current })`，promise `then` 检查 `Result.err` 用 `ChatComposerDraft.warnPersistFailure` 或 `AppLog` 告警；不 await（打字不阻塞 UI，核心按会话队列保序）。需维护 `attachmentsRef` 与 state 同步。
   - `executeRun`：发送前 `const draft = await readComposerDraft(sessionId)`；失败 `setError(FormatError.format(...))` 返回；用 `draft.annotates` 作为 `annotateDrafts`，`shouldClearComposer` 用 `draft.annotates.length > 0`；`onUserMessageAppended` 只 `void clearComposerDraft(sessionId)`（整份草稿+批注一起清）并清本地 state，不再单独 `annotateDraft.clear`；`onSettled` 删除 `projectComposerStatus.forSession + apply...` 块，保留兜底 clear 与 `onMessagesChanged`。
   - `commitComposerText` 等原有本地状态+命令式通道保持不变，只把 `persistDraft` 换成异步 API。
5. **`ChatTabScreen` 全屏编辑**：
   - `promptEditorOnSavedSlot.set(text => {...})` 里的 `readState` 改为异步：`void (async () => { const previous = await readComposerDraft(targetSessionId); await saveComposerDraft(targetSessionId, { text, attachments: previous.attachments, tokenRanges: previous.tokenRanges !== undefined ? TokenRanges.remapTokenRanges(...) : undefined }); setDraftRestoreToken(t => t + 1); })()`；失败记日志/保持原样。
   - `onOpenComposerFullscreen` 改为 `useCallback(async ...)` 或内部立即执行 async IIFE：`const entryDraft = await readComposerDraft(targetSessionId)` 后再计算 `remappedRanges`、`navigation.navigate`；若读失败按无草稿导航（`text: payload.text`、`tokenRanges: undefined`）。
6. **`FileMarkdownPreview`**：
   - `pathDrafts` 从 render 期同步 `useMemo` 改为 `useState<AnnotateDraft[]>`；新增 effect（依赖 `annotateEnabled, sessionId, path, draftTick`）：异步 `Container.get('annotateDraft').list(sessionId)`，`cancelled` 保护后 set state（可按 `path` 过滤）；订阅回调仍 `setDraftTick(t => t + 1)`，由 effect 重读。
   - `handleAddConfirm` / `handleDetailDelete` / `handleEditConfirm`：`await` 对应 `annotateDraft.add/remove/update`，检查 `Result.ok`（失败时忽略/保留状态，不继续 UI 收尾）；删除三处 `ChatComposerDraft.refreshComposerAnnotateChips` 调用（核心服务已经广播，controller 自己重读）。
   - `handleDetailDelete` 从同步回调改成 async 包装（`onConfirm` 内 `void handleDetailDelete()`）。
7. **`useChatTabMessageActions`**：
   - `applyComposerRestore`：改为 `await saveComposerDraft(sessionId, { text: restoreText, attachments: [] })`（`tokenRanges` 不传保持 undefined 语义）；删除 `projectComposerStatus.forSession` 与 `applyComposerStatusAttachmentsReplace` 段；仍 `setDraftRestoreToken`。
   - `runRollback`：删除 `refreshAfterSessionKkvCleared` 调用；核心 `rollbackTo` 已通过 `resetAfterRollback` 写好草稿并广播，`applyComposerRestore` 仅负责 undo_send 的正文恢复；rewind 路径由订阅触发 controller 重读。
   - `handleSetFloorFromMessage`：删除 `refreshAfterFloorOrCompaction` 调用。
8. **其余刷新点**：
   - `useVfsEntryActions`：删除 `refreshComposerStatus` 函数、`useCallback` 依赖与批量删除后的调用。
   - `files.service.ts`：删除保存后的 `projectComposerStatusManager.forSession + apply...` 段、`ChatComposerDraft` / `annotateDraftRepository` 取值属性与 import（保留 `sessionTemplatePull` 等）。
   - `workplace-block.service.ts`：`clearSessionKkv` 只 `await this.sessionCacheService.clearFileCache(scope.sessionId)` 并返回；删除 `projectComposerStatusManager` 依赖与 refresh 调用。
   - `SessionDetailScreen`：压缩成功回调删除 `refreshAfterFloorOrCompaction`。
   - `session-stream-unit-manager.service.ts`：项目/会话删除事件里的 `ChatComposerDraft.clear(id, this.sessions)` 改为 `void CoreServices.get('composerDraftService').clear(id).then(r => { if (!r.ok) log.warn(...) })`（或调用可注入的 `sessions` 服务？此处保持行为：删除事件即清 kkv 草稿；错误只告警不阻断事件循环）。
9. **`project-composer-status`**：
   - `ProjectComposerStatusManager` 只保留 `forSession(sessionId): Promise<Result<MessageAttachment[], AppError>>`，转调 `annotateDraftRepository.chips(sessionId)`；删除 `refreshAfterSessionKkvCleared` 与 `refreshAfterFloorOrCompaction`、删除 `ChatComposerDraft` import。
   - 服务端口/实现同步删两个 refresh 方法、`forSession` 返回类型改 `Promise<Result<MessageAttachment[], AppError>>`；保留 `projectComposerStatus` 服务行与 `projectComposerStatusManager` 管理器行（服务行继续薄转调）。
10. **测试与守卫同步**：见“测试策略与测试用例”和“变更点清单”的测试文件列表；所有 `fakeServices('annotateDraft', ...)` / `annotateDraftRepository` 槽改为新的异步真类/真核心服务，测试用内存 SQLite（`freshCore` / mock `sessionKkv`）准备草稿数据。

## 最终项目结构

```text
packages/core/
├── resources/sql/
│   ├── schema/chat.sql                                 修改：删 composer_draft_json 列
│   └── mapper/
│       ├── chat-session.mapper.xml                     修改：删列/删参数
│       └── composer-draft-unify-v1.mapper.xml          新增：迁移专用查询/清理
├── scripts/gen-sql-mapper.mjs                          修改：注册新 mapper namespace
└── src/
    ├── api/
    │   ├── model/chat/
    │   │   ├── annotate-draft.schema.ts                修改：注释（不再禁止进草稿）
    │   │   ├── composer-draft.schema.ts                修改：加 annotates/类型/解析/序列化
    │   │   └── index.ts                                修改：导出 ComposerDraft 类型
    │   ├── model/session/session.ts                    修改：删 composerDraftJson
    │   ├── model/session-kkv/session-kkv-domains.ts    修改：删死域，新增 composer/draft
    │   ├── service/chat/
    │   │   ├── index.ts                                修改：导出 ComposerDraftService
    │   │   ├── port/composer-draft.port.ts             新增
    │   │   ├── impl/composer-draft.service.ts          新增
    │   │   ├── port/annotate-draft.port.ts             删除
    │   │   └── impl/annotate-draft.service.ts          删除
    │   ├── service/session-fs/impl/session-fs.service.ts 修改：转调 sessionRollbackManager
    │   └── registry/
    │       ├── core-set.port.ts                        修改：行类型/名单
    │       └── core-rows.ts                            修改：新行/删旧行/sticky
    ├── internal/
    │   ├── bootstrap/
    │   │   ├── novel-master-bootstrap.ts               修改：SCHEMA_BOOT_VERSION 44
    │   │   ├── schema-align/schema-column-alignments.ts 修改：删列对齐项
    │   │   └── schema-migrations/
    │   │       ├── index.ts                            修改：登记新迁移
    │   │       └── composer-draft-unify-v1.ts          新增
    │   ├── domain/
    │   │   ├── model/session/session.ts                修改：删 SessionUpdateChanges 字段
    │   │   ├── repository/chat/
    │   │   │   ├── port/composer-draft.port.ts         新增
    │   │   │   └── impl/composer-draft.repository.ts   新增
    │   │   ├── repository/session/{port/session.port.ts,impl/session.repository.ts} 修改
    │   │   ├── repository/session-kkv/impl/sqlite-session-kkv.repository.ts 修改：注释
    │   │   ├── manager/chat/
    │   │   │   ├── composer-draft.manager.ts           新增
    │   │   │   ├── session-rollback.manager.ts         新增（替代 rollback-with-draft）
    │   │   │   ├── clear-session-prompt-caches.manager.ts 修改：清缓存改经 FileCacheRepository
    │   │   │   └── chat-annotate-draft-store.manager.ts 删除
    │   │   ├── repository/workplace/port/file-cache.port.ts        新增
    │   │   ├── repository/workplace/impl/file-cache.repository.ts  新增（file_cache 域的主人）
    │   │   ├── repository/session-run-state/…            新增 StreamMetricsRepository（端口 + 实现）
    │   │   ├── manager/message/
    │   │   │   ├── message-checkpoint.manager.ts       修改：删两段 clearDomain
    │   │   │   └── rollback-with-draft.manager.ts      删除
    │   │   ├── manager/session/session.manager.ts      修改：删草稿更新分支
    │   │   ├── manager/session-kkv/sqlite-session-kkv.manager.ts 修改：注释
    │   │   ├── manager/session-run-state/session-run-unit.manager.ts 修改：读写改经 StreamMetricsRepository
    │   │   ├── api/model/session-kkv/session-kkv-domains.ts   删除
    │   │   ├── manager/compaction-conditions/run-compaction.manager.ts 修改：清缓存改经 FileCacheRepository
    │   │   └── manager/workplace/
    │   │       ├── load-or-fill-file-cache.manager.ts  修改：读写改经 FileCacheRepository
    │   │       └── assemble-workplace-display.manager.ts 修改：读改经 FileCacheRepository
    │   └── generated/                                  重新生成（不手改）
    │       ├── schema/schema.generated.ts
    │       ├── sql/chat/chat_session.mapper.generated.ts
    │       └── migration/composer_draft_unify_v1.mapper.generated.ts
apps/mobile/src/
└── lib/
    ├── logic/chat/composer-draft.ts                    修改：去内存 Map/静态持久化，留纯类型与纯函数
    ├── repository/annotate-draft/impl/annotate-draft.repository.ts 修改：异步转调 core composerDraftService
    ├── service/chat/
    │   ├── port/annotate-draft.port.ts                 修改：异步 Result 签名，删 union
    │   ├── impl/annotate-draft.service.ts              修改：异步转调仓储
    │   ├── port/sessions-api.port.ts                   修改：草稿读写清+订阅方法
    │   └── impl/sessions-api.service.ts                修改：接 core composerDraftService
    ├── service/projects/{port/project-composer-status.port.ts,impl/project-composer-status.service.ts} 修改：只留 forSession（Result）
    ├── manager/project-composer-status.manager.ts      修改：只留 forSession，删 refresh
    ├── hooks/chat/useChatComposerController.ts         修改：异步水化/保存/订阅
    ├── hooks/chat/useChatTabMessageActions.ts          修改：删 refresh/apply，异步恢复正文
    ├── hooks/vfs/useVfsEntryActions.ts                 修改：删 refreshComposerStatus
    ├── service/files/impl/files.service.ts             修改：删刷新状态条段
    ├── service/vfs/impl/workplace-block.service.ts     修改：只清 file_cache
    ├── service/chat/impl/session-stream-unit-manager.service.ts 修改：删除事件清草稿改异步
    ├── components/vfs/FileMarkdownPreview.tsx          修改：异步 list/CRUD，删 refresh
    └── screens/chat/{ChatTabScreen.tsx,SessionDetailScreen.tsx} 修改：异步读草稿/删 refresh
```

## 变更点清单

### 核心包：新增 / 修改 / 删除

| 操作 | 文件 | 变更内容 | 探索证据 |
| --- | --- | --- | --- |
| 修改 | `packages/core/src/api/model/chat/composer-draft.schema.ts` | `composerDraftSchema` 加 `annotates`；`ComposerDraft` 带 annotates；新增 `ComposerDraftSaveInput`；`parseJson` 缺省 `annotates: []` 且逐条容错；`serializeJson` 写 `annotates`、空判定含 annotates | `composer-draft.schema.ts:40-60`、`:94-149` |
| 修改 | `packages/core/src/api/model/chat/index.ts` | 导出 `ComposerDraft` / `ComposerDraftSaveInput` 类型 | `api/model/chat/index.ts` 当前只导出 `ComposerDraftSchema` 值 |
| 修改 | `packages/core/src/api/model/chat/annotate-draft.schema.ts` | 注释从“禁止写入 composer_draft_json”改为“随 ComposerDraftService 持久化”；schema 本身不动 | `annotate-draft.schema.ts:1-6` |
| 删除 | `packages/core/src/api/model/session/session.ts` 中的 `composerDraftJson` | `SessionRow`、`Session` 字段/构造赋值全删 | `session.ts:20`、`:42-43`、`:60`、`:72` |
| 删除 | `packages/core/src/api/model/session-kkv/session-kkv-domains.ts` 及 `index.ts` 里的转导出 | 域名、键名常量全部不再公开；各自挪进对应仓储文件当私有常量 | `session-kkv-domains.ts:8-36`、`api/model/session-kkv/index.ts` |
| 新增 | `packages/core/src/internal/domain/repository/chat/port/composer-draft.port.ts` | `ComposerDraftRepositoryPort` 三方法 | PRD「一个仓储」；session kkv 写入参考 `sqlite-session-kkv.repository.ts:241-254` |
| 新增 | `packages/core/src/internal/domain/repository/chat/impl/composer-draft.repository.ts` | `ComposerDraftRepository` 经 `TdbcTemplate` + `SessionKkvSql` 读写 `composer/draft` | `session_kkv.mapper.generated.ts:23-31`（getByKey/upsert/deleteLegacyByKey） |
| 新增 | `packages/core/src/internal/domain/manager/chat/composer-draft.manager.ts` | `ComposerDraftManager`：队列、get/save/CRUD/chips/clear/resetAfterRollback/subscribe | 旧行为参考 `chat-annotate-draft-store.manager.ts:24-159`、`rollback-with-draft.manager.ts:37-56` |
| 新增 | `packages/core/src/api/service/chat/port/composer-draft.port.ts` / `impl/composer-draft.service.ts` | 薄壳服务 + 端口；转调 manager 行 | `api/service/chat/impl/annotate-draft.service.ts:18-63` 的跨层薄壳先例 |
| 删除 | `packages/core/src/api/service/chat/port/annotate-draft.port.ts`、`impl/annotate-draft.service.ts` | 旧同步批注服务整套删除 | `annotate-draft.port.ts:21-42`、`annotate-draft.service.ts:18-63` |
| 删除 | `packages/core/src/internal/domain/manager/chat/chat-annotate-draft-store.manager.ts` | 内存 Map 批注 store 删除 | `chat-annotate-draft-store.manager.ts:24-159` |
| 新增 | `packages/core/src/internal/domain/manager/chat/session-rollback.manager.ts` | 读消息→回滚→快照回滚后清文件缓存→resetAfterRollback | `rollback-with-draft.manager.ts:37-56`、`message-checkpoint.manager.ts:109-127` |
| 删除 | `packages/core/src/internal/domain/manager/message/rollback-with-draft.manager.ts` | 旧回滚+批注编排删除 | `rollback-with-draft.manager.ts` 全文 |
| 修改 | `packages/core/src/internal/domain/manager/message/message-checkpoint.manager.ts` | 删除 `SESSION_KKV_COMPOSER_STATUS_DOMAINS` 两段清理 | `message-checkpoint.manager.ts:10`、`:74-82`、`:119-127` |
| 新增 | `packages/core/src/internal/domain/repository/workplace/port/file-cache.port.ts`、`impl/file-cache.repository.ts` | `FileCacheRepository`：读、写、清 `file_cache` 域；该域的唯一主人 | 负责人决定；域常量 `session-kkv-domains.ts:8`；写入参考 `sqlite-session-kkv.repository.ts:241-254` |
| 新增 | `StreamMetricsRepository`（端口 + 实现，放在会话运行状态的仓储目录） | `stream_metrics` 域的主人；`session-run-unit.manager.ts` 改经它读写 | `session-run-unit.manager.ts:24`（该域唯一使用方） |
| 修改 | `load-or-fill-file-cache.manager.ts`、`assemble-workplace-display.manager.ts`、`overflow-sink.manager.ts` | 读写 `file_cache` 改经 `FileCacheRepository` | `load-or-fill-file-cache.manager.ts:88-121` |
| 修改 | `clear-session-prompt-caches.manager.ts`、`run-compaction.manager.ts`、消息管理器上的置位方法、`session-rollback.manager.ts` | 四处「清文件缓存」改经 `FileCacheRepository.clear` | `clear-session-prompt-caches.manager.ts:41-49`、`run-compaction.manager.ts`、`message-floor-compensation.manager.ts:apply`（置位正在收进消息管理器） |
| 修改 | `packages/core/src/api/service/session-fs/impl/session-fs.service.ts` | 改取 `sessionRollbackManager` | `session-fs.service.ts:12-24` || 修改 | `packages/core/src/api/service/session-fs/impl/session-fs.service.ts` | 改取 `sessionRollbackManager` | `session-fs.service.ts:12-24` |
| 修改 | `packages/core/src/internal/domain/manager/session/session.manager.ts` | `updateByParams` 删 `composerDraftJson` 分支 | `session.manager.ts:128-140` |
| 修改 | `packages/core/src/internal/domain/repository/session/port/session.port.ts`、`impl/session.repository.ts` | `SessionChanges` 删字段；映射/insert/update 参数/hasChanges 删字段 | `session.port.ts:16-23`、`session.repository.ts:29,45,55,101` |
| 修改 | `packages/core/src/internal/domain/model/session/session.ts` | `SessionUpdateChanges` 删 `composerDraftJson` | `internal/domain/model/session/session.ts:28-37` |
| 修改 | `packages/core/resources/sql/schema/chat.sql` | 删 `composer_draft_json` 列 | `resources/sql/schema/chat.sql:15` |
| 修改 | `packages/core/resources/sql/mapper/chat-session.mapper.xml` | selectColumns/insert/updateById 删列与参数；注释 10→9 | `chat-session.mapper.xml:10,42-45,55` |
| 修改 | `packages/core/src/internal/bootstrap/schema-align/schema-column-alignments.ts` | 删 composer_draft_json 对齐项 | `schema-column-alignments.ts:33-37` |
| 修改 | `packages/core/src/internal/bootstrap/novel-master-bootstrap.ts` | `SCHEMA_BOOT_VERSION` 43→44，补迁移注释 | `novel-master-bootstrap.ts:86` |
| 新增 | `packages/core/src/internal/bootstrap/schema-migrations/composer-draft-unify-v1.ts` | 迁移：清 pending、搬草稿补 annotates、删列 | PRD「迁移」；先例 `chat-project-drop-agent-config-json-v1.ts:15-26`、`chat-session-split-agent-model-v1.ts:30-62` |
| 修改 | `packages/core/src/internal/bootstrap/schema-migrations/index.ts` | import 并登记 `ComposerDraftUnifyV1` | `schema-migrations/index.ts:10-30,62` |
| 新增 | `packages/core/resources/sql/mapper/composer-draft-unify-v1.mapper.xml` + 生成物 | 迁移专用 `listComposerDraftRows` / `deleteUserVfsPending` | 迁移 mapper 先例 `chat-message-inherit-checkpoint-hash-v1.mapper.xml` |
| 修改 | `packages/core/scripts/gen-sql-mapper.mjs` | `NAMESPACE_TARGETS` 加新 namespace | `gen-sql-mapper.mjs:49-82` |
| 重新生成 | `internal/generated/schema/schema.generated.ts`、`sql/chat/chat_session.mapper.generated.ts`、`migration/composer_draft_unify_v1.mapper.generated.ts` | 由 `node scripts/gen-sql-mapper.mjs` 生成 | `gen-sql-mapper.mjs:266,335` |
| 修改 | `packages/core/src/api/registry/core-set.port.ts` | `CoreRows` 去 `annotateDraftService` 加 `composerDraftService`；`CoreContainerRows` 去 `chatAnnotateDraftStore`/`rollbackWithDraftManager` 加 `composerDraftManager`/`composerDraftRepository`/`sessionRollbackManager`/`fileCacheRepository`/`streamMetricsRepository` | `core-set.port.ts:193,198-199,233,236,265,297` |
| 修改 | `packages/core/src/api/registry/core-rows.ts` | 行工厂增删；`CORE_STICKY_KEYS` 去旧加 `composerDraftManager`；import 调整 | `core-rows.ts:177,335-347,371,394,424,430` |
| 修改 | `packages/core/src/api/service/chat/index.ts` | 端口类型导出换 `ComposerDraftService` | `api/service/chat/index.ts:39` |
| 修改 | `packages/core/src/internal/domain/repository/session-kkv/impl/sqlite-session-kkv.repository.ts`、`manager/session-kkv/sqlite-session-kkv.manager.ts`、`api/service/session-kkv/port/session-kkv.port.ts` | 清掉 `user_vfs_pending` 死域注释，`clearSession` 保持按 session 整表清 | `sqlite-session-kkv.repository.ts:220-226`、`session-kkv.port.ts:15,36` |

### 手机端

| 操作 | 文件 | 变更内容 | 探索证据 |
| --- | --- | --- | --- |
| 修改 | `apps/mobile/src/lib/logic/chat/composer-draft.ts` | 删 `bySession`/listeners/静态持久化全链，留纯 buildDraft/类型 | `composer-draft.ts:29-249` |
| 修改 | `apps/mobile/src/lib/repository/annotate-draft/impl/annotate-draft.repository.ts` | 转调 `CoreServices.get('composerDraftService')`，全部 async Result，删 union | `annotate-draft.repository.ts:13-68` |
| 修改 | `apps/mobile/src/lib/service/chat/port/annotate-draft.port.ts`、`impl/annotate-draft.service.ts` | 方法异步化（Result），删 union；subscribe 保持同步 | `annotate-draft.port.ts:9-26`、`impl:20-34` |
| 修改 | `apps/mobile/src/lib/service/chat/port/sessions-api.port.ts`、`impl/sessions-api.service.ts` | `write/hydrate/clear` 换 `read/save/clear/subscribe` 异步方法，接 core service | `sessions-api.port.ts:39-54`、`sessions-api.service.ts:45-53` |
| 修改 | `apps/mobile/src/lib/manager/project-composer-status.manager.ts`、`lib/service/projects/{port,impl}/project-composer-status.*` | 只留 `forSession`（返回 `Result<MessageAttachment[]>`），删两个 refresh | `project-composer-status.manager.ts:24-53` |
| 修改 | `apps/mobile/src/lib/hooks/chat/useChatComposerController.ts` | 异步水化/保存/统一订阅；删 `annotateEpoch`/`apply...`/`refresh...`；发送前 await 读草稿 | `useChatComposerController.ts:73-96,228-289,337-445,536-575` |
| 修改 | `apps/mobile/src/screens/chat/ChatTabScreen.tsx` | 全屏入口与退出回填改 async 读草稿，保留 tokenRanges remap | `ChatTabScreen.tsx:277-300` |
| 修改 | `apps/mobile/src/components/vfs/FileMarkdownPreview.tsx` | `list` 改 effect+state；add/update/remove await；删 refresh 调用 | `FileMarkdownPreview.tsx:110-230` |
| 修改 | `apps/mobile/src/lib/hooks/chat/useChatTabMessageActions.ts` | 删 rollout/floor 的 status refresh；正文恢复 await save | `useChatTabMessageActions.ts:120-135,200-310` |
| 修改 | `apps/mobile/src/lib/hooks/vfs/useVfsEntryActions.ts` | 删 `refreshComposerStatus` 及其调用 | `useVfsEntryActions.ts:97-112` |
| 修改 | `apps/mobile/src/lib/service/files/impl/files.service.ts` | 删保存后的 composer 状态刷新、相关 import/字段 | `files.service.ts:17-32` |
| 修改 | `apps/mobile/src/lib/service/vfs/impl/workplace-block.service.ts` | `clearSessionKkv` 只清 file_cache | `workplace-block.service.ts:15-25` |
| 修改 | `apps/mobile/src/screens/chat/SessionDetailScreen.tsx` | 压缩成功不再 refresh 状态条 | `SessionDetailScreen.tsx:163-166` |
| 修改 | `apps/mobile/src/lib/service/chat/impl/session-stream-unit-manager.service.ts` | 项目/会话删除事件清草稿改异步 core clear（失败告警） | `session-stream-unit-manager.service.ts:445,460` |
| 修改 | `apps/mobile/src/lib/service/service-set.port.ts` | 类型注释随端口变化（无新增行） | `service-set.port.ts:154-190,238-239` |

### 测试文件（随实现同步改；不属产品代码，但必须一起绿）

| 操作 | 文件 | 说明 |
| --- | --- | --- |
| 新增 | `packages/core/test/chat/composer-draft.service.test.ts` | 覆盖 service/manager（T-CD3/T-CD4） |
| 新增 | `packages/core/test/chat/composer-draft.repository.test.ts` | 覆盖 repo + session kkv 持久化（T-CD2） |
| 新增 | `packages/core/test/bootstrap/composer-draft-unify-migration.test.ts` | 覆盖旧列迁移、幂等、清 pending（T-MG1） |
| 删除/替换 | `packages/core/test/chat/chat-annotate-draft-store.test.ts`、`packages/core/test/chat/rollback-with-draft.manager.test.ts` | 旧 store/旧编排退役，语义分别迁入 T-CD3/T-CD4 |
| 修改 | `packages/core/test/chat/composer-draft.schema.test.ts`、`sqlite-session.repository.test.ts`、`rollback-time-travel.test.ts`、`clear-session-prompt-caches.test.ts`、`session-kkv/*`、`schema-align-columns.test.ts`、`chat-session-split-agent-model-migration.test.ts`、`subagent-schema.test.ts`、`legacy-db-fixtures.ts`、`registry/core-rows.test.ts`、架构守卫测试 | 更新断言（annotates、列不存在、无 pending、新 registry 行、allowlist） |
| 修改 | `apps/mobile/__tests__/chat-composer-draft.test.ts`、`chat-annotate-draft.test.ts`、`use-chat-composer-controller.test.tsx`、`chat-conversation-panel.integration.test.tsx`、`chat-tab-screen.integration.test.tsx`、`composer-fullscreen.test.tsx`、`file-markdown-preview-annotate.test.tsx`、`project-composer-status-clear.test.ts`、`use-chat-tab-message-actions-rollback.test.ts`、`session-stream-unit-manager.service.test.ts`、`workplace-block.service.test.ts`、`annotate-recogito-preview.test.tsx`、`annotate-source-anchor-collect.test.tsx` 等 | 异步 await/Result、真核心行或内存库替身、移除旧静态 `ChatComposerDraft.readState` 依赖 |

## 详细实现步骤

### Step 1 — phase-composer-model — blocking: yes — qa: auto

- 改 `composer-draft.schema.ts`：`annotates` 进 `composerDraftSchema`；`parseJson` 对 annotates 缺省/非法逐条降级；`serializeJson` 输出 annotates 并把空判断补齐；新增并导出 `ComposerDraftSaveInput`。
- 改 `api/model/chat/index.ts` 导出类型；改 `annotate-draft.schema.ts` 注释。
- 同步更新 `packages/core/test/chat/composer-draft.schema.test.ts`（T-CD1）。

### Step 2 — phase-composer-storage — blocking: yes — qa: auto

- 改 `session-kkv-domains.ts` 增加 `SESSION_KKV_DOMAIN_COMPOSER` / `COMPOSER_DRAFT_KEY`。
- 新增 `ComposerDraftRepositoryPort` 与 `ComposerDraftRepository`（`TdbcTemplate` + `SessionKkvSql.getByKey/upsert/deleteLegacyByKey`），在 `core-rows.ts` 注册 `composerDraftRepository` 内部行并在 `core-set.port.ts` 的类型中加入（`repositoryRow(ComposerDraftRepository)`）。
- 新增 `packages/core/test/chat/composer-draft.repository.test.ts`（T-CD2）：真实 SQLite 内存库 bootstrap 后验证 `query` 缺省、`save` → `query` roundtrip（含 annotates/tokenRanges `undefined` vs `[]`）、`clear`、坏 JSON 降级、save 空草稿清行。

### Step 3 — phase-composer-service — blocking: yes — qa: auto

- 新增 `ComposerDraftManager`（队列串行、无草稿缓存、`save` 保留 annotates 且不广播、CRUD/chips/clear/resetAfterRollback 广播、`get` 空草稿）与 `ComposerDraftService` 端口/薄壳。
- 更新 `core-set.port.ts` / `core-rows.ts` 注册 `composerDraftManager`（加入 `CORE_STICKY_KEYS`）与 `composerDraftService`（公开行）；更新 `api/service/chat/index.ts` 导出。
- 写 `packages/core/test/chat/composer-draft.service.test.ts`（T-CD3/T-CD4，rollback 单元部分可先直接喂消息对象验证 `resetAfterRollback`）。

### Step 4 — phase-rollback-file-cache — blocking: yes — qa: auto

- 新增 `FileCacheRepository`（端口 + 实现），登记为内部行 `fileCacheRepository`；写 `packages/core/test/workplace/file-cache.repository.test.ts`（T-FC1）：真实 SQLite 上读、写、清往返；清只影响本会话的 `file_cache` 域。
- 七处改为经它：`load-or-fill-file-cache`（读写）、`assemble-workplace-display`（读）、`overflow-sink`（写）、`clear-session-prompt-caches`、`run-compaction`、置位、回滚（后四处是清）。
- 新增 `SessionRollbackManager`（`manager/chat/session-rollback.manager.ts`），按「读消息 → checkpoint 回滚 → 有 snapshotVersion 则清文件缓存 → resetAfterRollback」编排；注册内部行 `sessionRollbackManager`；`DefaultSessionFsService` 改用它。
- 删除 `RollbackWithDraftManager` 文件与 `rollbackWithDraftManager` 行；`MessageCheckpointManager` 删除两段 kkv 清理与常量 import。
- 更新 `packages/core/test/message/rollback-time-travel.test.ts`（T-CD5）：`rollbackTo` 成功且有快照清 file_cache、`truncateFrom` 不清、失败时草稿 / 缓存不动；验证 `resetAfterRollback` 由回滚链触发。
- 新增 `StreamMetricsRepository`，`session-run-unit.manager.ts` 改经它读写。
- 删除 `session-kkv-domains.ts` 与 `api/model/session-kkv/index.ts` 的转导出；域名、键名挪进三个仓储文件当私有常量。
- 守卫（T-FC1）：`packages/core/src` 里三个域的字符串字面量只出现在各自的仓储文件里；除仓储外没有针对某个域的直接 `sessionKkv` 读写清调用（`clearSession` 与数据清理的整表操作除外）。

### Step 5 — phase-session-column-drop — blocking: yes — qa: auto

- 会话模型/仓储/管理器/端口全删 `composerDraftJson`：`api/model/session/session.ts`、`internal/domain/model/session/session.ts`、`session.port.ts`、`session.repository.ts`、`session.manager.ts`。
- 改 `chat-session.mapper.xml`（select/insert/update/参数数注释）与 `chat.sql` 删列；改 `schema-column-alignments.ts` 删对齐项；重新生成 `schema.generated.ts`、`chat_session.mapper.generated.ts`（`node scripts/gen-sql-mapper.mjs`）。
- 新增迁移 mapper `composer-draft-unify-v1.mapper.xml`、生成物、迁移文件 `composer-draft-unify-v1.ts`；在 `gen-sql-mapper.mjs` 的 `NAMESPACE_TARGETS` 注册 namespace；在 `SCHEMA_MIGRATIONS` 注册迁移；`SCHEMA_BOOT_VERSION` 43→44。
- 新增/更新 bootstrap 与 session 测试（T-MG1/T-CD6）：真实 SQLite 旧形态（带 `composer_draft_json` 列 + pending 行）bootstrap 后：草稿进 `session_kkv_entry` 的 `composer/draft`、annotates 为 `[]`、pending 行清空、列不存在、再次 `init` 不报错/幂等；新库 bootstrap 无该列；`updated_at_ms` 不因写草稿变化；更新 `schema-align-columns`、`subagent-schema`、`chat-session-split-agent-model-migration`、`legacy-db-fixtures`、`sqlite-session.repository` 等旧断言。

### Step 6 — phase-core-cleanup — blocking: yes — qa: auto

- 删除 `ChatAnnotateDraftStore`、旧 `AnnotateDraftService` 端口/实现；从 `core-set.port.ts`/`core-rows.ts` 移除 `annotateDraftService`、`chatAnnotateDraftStore`，从 `CORE_STICKY_KEYS` 移除旧键。
- 删除 `session-kkv-domains.ts` 的 `SESSION_KKV_DOMAIN_USER_VFS_PENDING` / `USER_VFS_PENDING_QUEUE_KEY` / `SESSION_KKV_COMPOSER_STATUS_DOMAINS`；清理所有注释性引用（`session-kkv.port.ts`、`sqlite-session-kkv.*`、`load-or-fill-file-cache.manager.ts` 等）。
- 更新架构守卫/登记测试：`service-layer-boundary.test.ts` 的 `ASSEMBLY_FACES_ALLOWED` 删旧 annotate 边、加 composer-draft 边；`core-rows.test.ts` 的 `planRows` 与旧行删除；`factory-returns-interface.test.ts` 的 denylist 若仍列 `ChatAnnotateDraftStore` 则同步清理说明；`clear-session-prompt-caches.test.ts`、`session-kkv/*` 删 pending 断言。
- 按 T-REG1 口径检查旧标识只留在迁移/迁移测试/docs 中。

### Step 7 — phase-mobile-data-layer — blocking: yes — qa: auto

- 重写 `apps/mobile/src/lib/logic/chat/composer-draft.ts` 为纯类型/纯函数（无 `bySession`、无 listeners、无静态持久化）。
- 重写其他三处：
  - `annotate-draft.repository.ts` / `annotate-draft.port.ts` / `annotate-draft.service.ts` 异步 Result 签名（删 union）；`subscribe` 同步。
  - `sessions-api.port.ts` / `sessions-api.service.ts`：`readComposerDraft` / `saveComposerDraft` / `clearComposerDraft` / `subscribeComposerDraft`，经 `CoreServices.get('composerDraftService')`。
  - `project-composer-status.manager.ts` / 端口 / 服务：只留 `forSession`（内部调 `annotateDraftRepository.chips`，返回 `Result`），删两个 refresh 方法。
- 更新 `service-set.port.ts` 注释/端口类型，保证容器现有行仍可注册（无需新增行）。
- 写/改 `apps/mobile/__tests__/chat-annotate-draft.test.ts`、`chat-composer-draft.test.ts`、`project-composer-status-clear.test.ts`（T-MB1/T-MB5）。

### Step 8 — phase-mobile-controller — blocking: yes — qa: auto

- 改 `useChatComposerController.ts`：去掉同步首读和 `annotateEpoch`；异步 `syncFromDraft` + `readSeq` 保护；单一 `subscribeComposerDraft` 订阅；`persistDraft` 异步保存（attachments 取 `attachmentsRef`，失败告警）；发送前 `await readComposerDraft`；`onUserMessageAppended` 只清整份草稿；`onSettled` 去掉状态条 refresh。
- 改 `ChatTabScreen.tsx` 两处同步 `readState` 为 async（全屏退出回填、进入全屏取 entryDraft）。
- 改 `session-stream-unit-manager.service.ts` 删除事件清草稿为异步调用。
- 更新 `use-chat-composer-controller.test.tsx`、`chat-tab-screen.integration.test.tsx`、`composer-fullscreen.test.tsx`、`chat-conversation-panel.integration.test.tsx`、`session-stream-unit-manager.service.test.ts`（T-MB2）。

### Step 9 — phase-mobile-annotate-ui — blocking: yes — qa: auto

- 改 `FileMarkdownPreview.tsx`：`pathDrafts` 改 state + async effect/reload、CRUD await、删三处 refresh。
- 改 `useChatTabMessageActions.ts`：`applyComposerRestore` await `saveComposerDraft`；删 rollback/floor 的 status refresh；`handleSetFloorFromMessage` 删 refresh。
- 改 `useVfsEntryActions.ts`、`files.service.ts`、`workplace-block.service.ts`、`SessionDetailScreen.tsx`：删除所有 `projectComposerStatus` refresh/apply 调用与不再使用的 import/依赖。
- 更新 `file-markdown-preview-annotate.test.tsx`、`annotate-recogito-preview.test.tsx`、`annotate-source-anchor-collect.test.tsx`、`use-chat-tab-message-actions-rollback.test.ts`、`use-chat-tab-message-actions-set-floor.test.ts`、`use-chat-tab-message-actions-compaction.test.ts`、`workplace-block.service.test.ts`、`session-detail-screen-compaction.test.tsx`（T-MB3/T-MB4/T-MB5）。

### Step 10 — phase-regression-gates — blocking: yes — qa: auto

- 跑 `npm run gen:sql-mapper -- --check`（或 `node scripts/gen-sql-mapper.mjs --check`）、核心 `npm run typecheck -w @novel-master/core`、`npm run test -w @novel-master/core`（快跑或全量，确认架构测试与 registry 测试全绿）。
- 跑手机端 typecheck 与 jest（`npm run typecheck -w @novel-master/mobile`、`npm run test -w @novel-master/mobile -- --runInBand`）。
- 执行 T-REG1 的 grep 校验与 `git diff --check` 风格检查；确认 `apps/desktop` 未出现在本次 diff 中。
- 跑 `packages/core/test/architecture`，确认新增的 `FileCacheRepository` 与 `ComposerDraftRepository` 没有触发「仓储不当参数传」「仓储直写 SQL」等守卫。

### Step 11 — phase-manual-qa — blocking: no — qa: manual_user

- 合并后由用户真机执行：
  1. 打开会话，在文件预览写一条批注，输入框出现 annotate chip；杀进程重启，批注仍在、草稿正文仍在。
  2. 发送带批注的消息，再对这条消息执行回滚（undo_send）：正文与批注都回到输入框；回滚到普通位置时输入框与批注清空。
  3. 连续打字/停留：会话列表顺序不因草稿变化而跳动（`updated_at_ms` 不变）。
  4. 重启后打开旧会话、切换会话，确认无崩溃、草稿在异步回填后出现。

## 测试策略与测试用例

- 核心测试沿用 `packages/core/test` 的 `node:test + tsx` 结构，真实 SQLite 内存库用 `freshCore`/`novelMasterTestFixture()`（参考 `rollback-time-travel.test.ts` 的 `arrange`/`seedComposerCache`）；迁移测试用 legacy DDL fixture 构造旧列 + 旧表数据（参考 `chat-project-drop-agent-config-json-migration.test.ts`、`chat-session-split-agent-model-migration.test.ts`）。
- 手机端 Jest 使用真实核心 `composerDraftService`（配 `freshCore` 或内存库）或 `fakeServices` 槽替身；不再用模块级 `ChatComposerDraft` Map 造状态；所有异步读/写用 `await act(async () => ...)` / `waitFor`。
- 每条 T 用例均映射到具体 Step，作为实现验收矩阵。

| 用例 | blocking | 对应 Step | 内容 |
| --- | --- | --- | --- |
| T-CD1 | yes | Step 1 | `ComposerDraftSchema`：带 annotates 的 parse/serialize roundtrip；旧 JSON 无 annotates → `[]`；非法 annotate 逐条丢弃但正文/合法项保留；空 text+空 attachments+空 annotates → `serializeJson` 返回 null；仅 annotates 保留；`tokenRanges` undefined 不写自有键、`[]` 照写 |
| T-CD2 | yes | Step 2 | `ComposerDraftRepository` 真实 SQLite：缺行 query null；save/query 往返；save 空草稿清行；clear 删键；坏 JSON query 降级空草稿；确认写入落在 `session_kkv_entry(composer,draft)` 且不写 `chat_session` |
| T-CD3 | yes | Step 3 | `ComposerDraftService/Manager`：save 保留已有 annotates；add/update/removeAnnotate 持久化并广播；`annotateChips` 按 path 去重且过滤 `__message__:`；`clear` 清空并广播；`subscribe` 取消订阅生效；连续并发 save/add 队列保序不丢 annotates；纯文本 save 不广播 |
| T-CD4 | yes | Step 3/4 | `resetAfterRollback`：undo_send 带批注附件→恢复 annotates 且保留未发送正文/附件/tokenRanges；无批注附件的 undo_send 不新增不改草稿；非 eligible 消息→清空整份草稿；伪 path 附件过滤；恢复 id 不复用锚点附件 id；回滚失败（checkpoint 返回 err）草稿不动 |
| T-CD5 | yes | Step 4 | 回滚时间旅行（更新现有 `rollback-time-travel.test.ts`）：rollbackTo 成功且有 snapshotVersion → 工作区文件回退、file_cache 被清、draft 被正确重置；snapshotVersion 为 null/空串（不 rewind 或 rewind 成功）分别不误清/清；truncateFrom 只删消息、不动文件、不清 file_cache；rewind 失败返回 `SESSION_FS_ROLLBACK_VFS_RESTORE_FAILED` 且草稿/缓存不动 |
| T-CD6 | yes | Step 5 | 会话仓储模型：`Session`/`SessionRow` 无 composerDraftJson；`SessionManager.updateByParams` 只更新 title/agent/model；保存草稿不改变 `updated_at_ms`（查库前后对比） |
| T-FC1 | yes | Step 4 | `FileCacheRepository` 真实 SQLite：set/get 往返；clear 只清本会话的 `file_cache` 域、别的域和别的会话不受影响；`StreamMetricsRepository` 同样往返；守卫 grep：三个域的名字与键名在 `packages/core/src` 中只出现在各自的仓储文件里，除仓储外没有针对某个域的直接 `sessionKkv` 读写清调用 |
| T-MG1 | yes | Step 5 | 迁移真实 SQLite：旧库 `chat_session` 有 `composer_draft_json`（含 text/attachments/tokenRanges 多行，含一条坏 JSON）+ `session_kkv_entry` 有 `user_vfs_pending` 行与无关域行；bootstrap 后列不存在、每会话有 `composer/draft` 且 annotates `[]`、pending 全清、无关域保留；二次 `NovelMasterBootstrap.init` 不报错；新库 bootstrap 直接无该列且无 draft 行 |
| T-REG1 | yes | Step 6/10 | 生产运行时代码（`packages/core/src`、`apps/mobile/src`，排除 `generated/migration`、迁移文件与测试/文档）grep：无 `user_vfs_pending`、`SESSION_KKV_COMPOSER_STATUS_DOMAINS`、`SESSION_KKV_DOMAIN_`、`chatAnnotateDraftStore`、`composer_draft_json`；`gen:sql-mapper --check` 通过；核心架构守卫（`domain-layer-direction`、`service-layer-boundary`、`store-not-exposed`）通过 |
| T-MB1 | yes | Step 7 | 手机端数据层：`SessionsApi` 四草稿方法走核心 service（或替身）返回 Result、空 sessionId 写/清 no-op；`annotateDraftRepository/Service` list/has/chips/add/update/remove/clear 全 async Result、`subscribe` 透传；`projectComposerStatusManager.forSession` 返回 chips 的 Result |
| T-MB2 | yes | Step 8 | `useChatComposerController`：挂载/切会话异步读到 DB 草稿（text/tokenRanges/annotations）并下发；输入触发 save 携带当前 attach 附件（保留真实附件、丢弃 chip 非 attach）；发送前 await 读 draft 并清整份草稿；annotate 变更订阅后重读、chips 更新；全屏编辑退出 await 读取该会话草稿后保存并 bump token，进入全屏 await 取区间；切换会话不会让旧异步读覆盖新状态 |
| T-MB3 | yes | Step 9 | `FileMarkdownPreview`：异步 list 渲染已有批注；新增/编辑/删除 await 后状态刷新；订阅变化后重读；重启（重建组件+同一内存核心）批注仍在；不再调用 refreshComposerAnnotateChips |
| T-MB4 | yes | Step 9 | `useChatTabMessageActions` 回滚：undo_send 核心回滚恢复批注 + 手机端写回正文（保留 annotates）；rewind 清空后 controller 订阅重读为空；不再调用 projectComposerStatus refresh/apply；rollback 失败提示且草稿不动 |
| T-MB5 | yes | Step 7/9 | 刷新点清理：`useVfsEntryActions`/`files.service`/`workplace-block.service`/`SessionDetailScreen` 不再调用 refresh/apply；`workplaceBlock.clearSessionKkv` 只清 file_cache 并返回结果，批注草稿保留；`projectComposerStatus.forSession` 投影 annotate chip |
| T-MANUAL1 | no | Step 11 | 真机验收：写批注→杀进程→重启仍在；发消息→回滚→批注回来；打字不改变会话列表顺序；切换会话草稿异步回填正常（详见 Step 11） |

## 风险与回滚方案

### 风险

1. **异步写入乱序 / 丢批注**：文本保存与批注操作都可能并发；`ComposerDraftManager` 用按会话串行队列解决读改写竞态。需要在测试中故意并发 `save` 与 `addAnnotate` 验证最终 JSON 不丢双方修改。
2. **回滚后置动作失败窗口**：`SessionRollbackManager` 在消息/工作区回滚事务提交后执行 `clearFileCache` 与 `resetAfterRollback`；若这两步 DB 写失败，回滚已落地但返回错误。缓解：两步都在同一调用里尽快完成；若 `clearFileCache` 失败不阻断草稿恢复（可改为 warn 并继续），`resetAfterRollback` 失败返回错误并记录日志。实现时优先保证回滚成功不被缓存清理失败伪装成全失败（建议 `clearFileCache` 失败只告警，与压缩侧 best-effort 同口径；`resetAfterRollback` 失败仍返回错误）。
3. **手机端首屏空态与异步回读抖动**：去掉内存 Map 后输入框首帧为空；`syncFromDraft` 需要 `cancelled`/读序号防止切会话旧请求回写。建议在控制器里用单调序号（每次 `syncFromDraft` 自增，回写前比对）并在组件卸载/切会话时忽略旧结果。
4. **打字高频落库**：每次按键 `save` 写一行 SQLite；不再有内存缓冲。延续旧实现也是每次 `updateByParams`，但 session kkv 写多一次 JSON 序列化。风险可接受；若真机卡顿可后续在核心管理器内做同会话合并（但不改本次“无内存副本”的读口径，不引入值缓存）。
5. **迁移与旧列冲突**：`SCHEMA_BOOT_VERSION` 变更 + canonical DDL 删列 + 迁移删列同时发生；新库靠 DDL 无列、旧库靠迁移 copy+drop。必须保证迁移只在探测到列存在时 query；迁移 mapper 与 `chat.sql` 生成物通过 `gen-sql-mapper --check`。
6. **手机端测试改造面大**：大量测试原依赖 `ChatComposerDraft` 同步 Map / `composerDraftJson` mock；删除后需要把替身改成真 `composerDraftService` + 内存库，避免用假结果掩盖队列/持久化逻辑。建议按文件逐步改，先核心后手机端。
7. **未迁移的内存批注**：PRD 明确“内存批注没有可迁的，升级后第一次打开会话为空”；若用户升级前刚好在输入框里批注但未发送，会丢（与 PRD 接受的行为一致）；在 CHANGELOG/发布说明可提示。

### 回滚方案

- 本次改动集中在独立分支/迭代目录；若迁移发布前回退，只需回退代码与 `SCHEMA_BOOT_VERSION`/生成物；尚未执行迁移的库无影响。
- 迁移一旦在用户库执行：`composer_draft_json` 已被 DROP、`user_vfs_pending` 行已删，原列数据只在 session kkv 的 `composer/draft` 中。代码回滚到旧版本前，需要写一个反向回退脚本/构建从 `session_kkv_entry(domain='composer',key='draft')` 解析 `{text, attachments, tokenRanges}` 写回 `chat_session.composer_draft_json`（`annotates` 丢弃，旧版本内存 store 本来也没有持久批注）；同时用 `ALTER TABLE chat_session ADD COLUMN composer_draft_json TEXT NULL` 补列并回退 `SCHEMA_BOOT_VERSION`。该反向脚本不在本次范围，作为发布应急手册项记录在发布说明中。
- 手机端回退：旧版本手机端仍会读写 `chat_session.composer_draft_json`，不能直接与本次核心混跑；回退必须核心与手机端同时回退，并按上面的反向迁移补齐旧列。
