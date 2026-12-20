---
date: 2026-12-15 22:40
title: 项目工作区（VFS）接口调查原始报告，以及「规则重写 + 文件树管理器收口」的十步计划
keywords: VFS, 项目工作区, workplace, VfsPort, VfsIoPort, WorkplacePort, WorkplaceOpsService, 接口对照, 两端不一致, 调查报告, 规则表合并, 重写步骤, vfs_entry, vfs_revision
abstract: 只读调查「项目工作区」（/projects/{pid}/workplace 这棵树）用到的全部接口和文件，原始报告全文保留；随后讨论了 VfsPort 为什么由 VfsManager 实现、接口与标准文件树操作的差距、规则表与文件表的关系，负责人拍板：vfs 条目表/版本表不动，两张规则表合成一张（路径主键 + 种类列），规则管理器重写、文件树管理器接口收口，不写 spec，按十步走、每步审查后再走下一步。
---

user:
项目工作区使用了哪些接口？对应文件是？

assistant:
我先理解成了项目本身的增删改查（ProjectService / ProjectsService / 桌面端的 nm:projects/* 通道），列了那一套。

user:
是项目 vfs 那个项目工作区。

assistant:
明白，是项目的工作目录那棵文件树。我派了一个只读的子代理把三端的调用链核对了一遍，下面的「原始报告」是它的全文，没有删减。这些行是子代理逐个打开文件查的，主会话没有再逐条复核。

当时的简要结论：

- 核心包一共六个对外接口：`VfsPort`、`VfsPartsService`、`VfsIoPort`、`VfsFileHistoryBound`（在 `api/service/vfs/`）、`WorkplacePort`、`WorkplaceOpsService`（在 `api/service/workplace/`）。
- 手机端从 `lib/hooks/vfs/` 的四个 hook 进，经 `lib/service/vfs/` 和 `lib/service/files/` 转到核心包；桌面端渲染进程发 `nm:vfs/*`、`nm:workplace/*` 通道，主进程 `handlers/vfs.ts`、`workplace.ts`、`vfs-path.ts`、`file-history.ts` 接住。
- 两端不一致：浏览方式（手机按目录取、桌面一次取整棵树）、批量移动、切换纳入方式和目录开关、导入导出用的方法；桌面端没有「项目工作区」独立入口，项目页直接把根设成 `/`。
- 顺带看到的问题：三个核心接口本体定义在管理器目录里、服务层基本是一行转调；手机端一个端口文件混了五类东西；手机端服务层直接包装核心的行，没走自己的仓储；手机端仓储层有一个和核心同名的 `VfsPort` 但内容不同。

没有提出修改方案，也没有改任何代码。

user:
`export class VfsManager implements VfsPort`，为什么 vfs 要实现 vfsport？这不是 manager 吗？而且感觉接口不太对，标准文件树系统是 tree、ls、grep、glob、read、write、edit、mv、rmdir、cp、mkdir、delete 这些原子操作，现在 port 乱七八糟。`list` 的 `VfsListPortOptions` 是干什么的？`delete` 的 `{ recursive?, cleanupRules? }` 也复杂。是不是把 rule 的 manager 和 vfs 的 manager 混了？rule 表和 vfs 表的关系是什么？

assistant:
看了代码后的判断：文件表和规则表本身没混，混的是操作它们的入口。

- `VfsPort` 是「文件树这项能力」的接口，有两个实现：`VfsManager`（不带版本）和 `RevisionAwareVfsManager`（每次写删改追加版本），生产用后者。别扭在命名：`XxxPort` 这个后缀同时用在仓储接口和管理器层的能力接口上。
- 接口主体是标准的（list / read / write / replace≈edit / glob / grep / mkdir），多出来的是：`delete` 把删文件和删目录揉成一个；`renamePath` 与 `renamePrefix` 把一个移动按「文件还是目录」拆成两个，调用方自己判断走哪个；没有独立的 cp；`relativePath` 是纯路径计算；`findContentSize` 是只为「读之前看文件多大」开的口；`resetHeadToVersion`、`hardDelete` 是版本补偿，属于版本管理。
- 规则表是贴在文件树外面的一层：主键就是文件树的路径，没有外键，规则对应的文件可以不存在（评估时滤掉「幽灵规则」，还会按规则「派生」目录）。它回答的是「哪些文件进模型上下文、以什么方式进去」，是提示词组装的配置。
- `VfsManager` 自己不碰规则表。混在两处：`RevisionAwareVfsManager.delete` 上的 `cleanupRules` 开关在删除时顺带清规则；规则评估和规则迁移直接读文件表，分派文件还是目录的逻辑又放在 `VfsMoveManager`，一件事两个目录分着。
- 建议按四层分：文件树管理器只管文件表和标准操作；规则管理器只管规则表，可读文件树元信息不可写；「删条目清规则」「改名迁规则」放服务层，同一个事务里各调一次。适合当作下一个「按服务清」的对象整个做。

user:
`workplace_dir_rule` 和 `workplace_file_rule` 是两张表？没必要，一个 entry type 字段就能区分。vfs 现在路径统一了，一张表更好。vfs entry 的 schema 是什么？怎么有路径、父路径两个路径？vfs_revision 是干什么的？我感觉可以从 vfs 和 rule 重写。

assistant:
表的实际样子：

- `vfs_entry`：`entry_id`（自增主键）、`path`（全库唯一）、`parent_path`（父目录绝对路径）、`entry_kind`（file / directory）、`content_hash`、`head_version`、`mtime_ms`。
- `vfs_revision`（只增不改）：`version`（全库共用递增）、`path`、`status`（active / deleted 墓碑）、`content_hash`、`source`（agent / user / import / rename / rollback / restore）。正文在 `vfs_content_blob`，按内容哈希去重带引用计数。
- `workplace_dir_rule`：`dir_path` 主键，`rule_enabled`、`sort_field`、`sort_order`、`head_count`、`tail_count`、`fill_policy`。
- `workplace_file_rule`：`path` 主键，`inclusion_mode`（auto / show / hide）。

`parent_path` 是从 `path` 算出来的冗余列，为了列目录走索引等值查询而不是前缀匹配，代价是目录改名要更新所有子孙。`vfs_revision` 支撑文件历史还原、置位回滚、会话检查点。

同意两张规则表合成一张。我提了「规则必须挂在一行上」，并建议版本记录改按 `entry_id` 记，同时说明重写的风险在数据（用户正文、检查点引用、旧备份兼容）而不是代码，建议先写 spec。

user:
存冗余是为了列目录，合理。那 vfs 先不动，只重写 manager。同意 workplace rule 必须重写。如果只改 workplace rule，变动没那么大吧？

assistant:
估了规模：要重写的是规则存储、`internal/domain/manager/workplace/` 那一片、文件树管理器的接口、两个编排；不动的是条目表、版本表、正文表、文件历史、置位回滚、zip 导入导出主体。核心包生产代码里直接碰规则的约四十个文件，两端实际要改的估计手机端十来个、桌面端十个以内，测试受影响的三端合计约一百个。建议和文件树接口收口当成一轮做，因为改的是同一批调用方。这一轮里我提了一个方案：规则表主键从路径换成 `entry_id` 并加外键。

user:
什么叫规则挂到 vfs entry 上？workplace rule 表有 path，本来就能关联上，为什么要改 vfs？

assistant:
是我说错了。规则表主键是路径，条目表路径唯一，按路径天然对得上，不需要动条目表，也不需要换主键加外键。方案收回成：两张规则表合成一张，带种类列，主键还是路径；「规则必须对应存在的条目」靠写入时在规则管理器里查条目在不在来保证，只读条目表不改它；删条目清规则、改名迁规则由服务层在同一个事务里各调一次，不再做成 `delete` 上的开关。文件系统完全不碰。

user:
我建议你不用写 spec 的具体操作，而是写任务步骤，因为我们一步步来，你干一步我审查一下，而且实际 spec 写的全面也麻烦。

assistant:
好，不写 spec，按步骤来。排成每步做完仓库都能编译、都能单独审查，一共十步：

1. **定形状**：新规则表 DDL（两张合一张，路径主键 + 种类列）、规则管理器接口、收口后的文件树接口（方法清单与命名）。只落定义，不接调用方。
2. **数据迁移**：旧两张规则表并入新表，旧表先保留只读，到第 9 步再删。
3. **规则仓储**：按前缀取规则、增删改、改名时迁规则。
4. **规则管理器**：评估视图去掉幽灵规则与「按规则派生目录」；设规则前先查条目存在；物化与缓存归位。
5. **文件树管理器收口**：移动合成一个、删除拆成 delete / rmdir、去掉 `cleanupRules`、`relativePath` 与两个版本补偿方法挪走。
6. **服务层**：「删条目清规则」「改名迁规则」两个编排，改成同一事务里各调一次两个管理器。
7. **核心包内部调用方切换**：工具层、导入导出、会话模板、项目复制、提示词组装。
8. **两端**：手机端服务与 hook、桌面端处理器与渲染层，对齐成同一套接口。
9. **清理**：删旧仓储、旧管理器、旧表、旧类型，更新守卫账本与导出快照。
10. **测试与基线**：最后一起修，连同之前欠的那批。

默认做法（负责人没反对就照此）：第 5 步放在这一轮里，不和规则重写拆成两轮；每步只跑类型检查和分支门禁，不跑测试。截至记录时第 1 步还没开始，等负责人点头。

---

## 原始报告（子代理输出全文）

### 1. 核心包

#### 1.1 对外服务接口总表

说明：核心包把部分管理器层接口直接经 `service/vfs`、`service/workplace` 出口转出，因此“服务接口”的声明文件不一定在 `api/service/vfs/port` 或 `api/service/workplace/port` 内。

| 接口名 | 声明文件 | 实现 / 出口 | 方法清单（一句话说明） |
|---|---|---|---|
| `VfsPort` | `packages/core/src/internal/domain/manager/vfs/vfs.manager.ts`（`api/service/vfs/index.ts` 原样转出） | `RevisionAwareVfsManager`（`packages/core/src/internal/domain/manager/vfs/revision-aware.manager.ts`，行 `vfs`）包装 `VfsManager`（同文件） | `list` 列目录/子树；`relativePath` 求相对路径；`mkdir` 建目录；`read` 读文件内容、版本与 mtime；`findContentSize` 轻量探测正文大小；`write` 写文件并返回版本；`replace` 字符串替换后写入；`glob` 全树路径匹配；`grep` 全文检索；`delete` 删除文件/目录（可选递归、同事务清规则）；`resetHeadToVersion` 补偿把 live head 拨回版本；`hardDelete` 物理删除 entry；`renamePath` 单文件改名/移动；`renamePrefix` 目录前缀批量改名。`RevisionAwareVfsManager` 另提供 `mkdirInTransaction` / `readInTransaction` / `writeInTransaction` / `deleteInTransaction` / `resetHeadToVersionInTransaction` / `hardDeleteInTransaction` / `renamePathInTransaction` / `renamePrefixInTransaction` 事务内形态。 |
| `VfsPartsService` | `packages/core/src/api/service/vfs/port/vfs-parts.port.ts` | `DefaultVfsPartsService`（`packages/core/src/api/service/vfs/impl/vfs-parts.service.ts`，常驻行 `vfsParts`） | `readUserVfsSaveBaseline` 读保存前磁盘基线（新文件返回 null）；`createEntryFile` 新建文件（写 `""` 或给定内容）；`createEntryDirectory` 新建目录（去尾斜杠后 `mkdir`）；`deleteEntry` 删除条目（`recursive` 缺省 true，可带 `cleanupRules`）；`validateEntryName` 校验条目名末段；`formatErrorForUser` 把 VFS 错误格式化为 i18n descriptor。 |
| `VfsIoPort` | `packages/core/src/api/service/vfs/port/vfs-io.port.ts`（整面转出）；接口定义在 `packages/core/src/internal/domain/manager/vfs/vfs-io-port.manager.ts` | `DefaultVfsIoService`（`packages/core/src/api/service/vfs/impl/vfs-io.service.ts`，行 `vfsIo`） | `import` 按 format（file/zip/character-card）两段式导入；`export` 按 format 导出字节；`exportZipOfPaths` 多选路径 ZIP 导出；`planBatchIngest` 批量导入计划与冲突；`applyBatchIngest` 非会话通道整批事务写入；`applyBatchIngestWithWriter` 会话通道按 writer 逐项写入；`planBatchExport` 批量导出计划；`exportZipArchive` ZIP 子树归档导出并命名；`importZipArchive` ZIP 字节直写导入（已确认）。另有 `BatchIngestWriter` 契约：`mkdir`、`writeFile`。 |
| `VfsFileHistoryBound` | `packages/core/src/api/service/vfs/port/file-history.port.ts` | `FileHistoryView`（`packages/core/src/api/service/vfs/impl/file-history-view.service.ts`，行 `fileHistory`） | `listHistory(path)` 列文件版本序列（合并相邻同内容 active 版本、含删除墓碑、标当前版本）；`restoreToVersion(path, version)` 把指定版本内容作为新写入还原（墓碑版本恢复删除前最近 active 内容），返回新版本号。 |
| `WorkplacePort` | `packages/core/src/internal/domain/manager/workplace/workplace.manager.ts`（`api/service/workplace/index.ts` 原样转出） | `WorkplaceManager`（同文件，行 `workplaceManager`）；对应用门口面 `DefaultWorkplaceService`（`packages/core/src/api/service/workplace/impl/workplace.service.ts`，行 `workplace`） | `setDirRule` 写目录规则；`getDirRule` 读目录规则；`listDirRules` 列前缀下全部目录规则；`setFileRule` 写文件纳入规则；`deleteRules` 删前缀下规则；`renameRules` 批量改名前缀规则；`evaluateRuleView` 评估规则视图；`buildListRows` 生成工作区列表行；`listDir` 列某目录直接子项（含规则/展示态/文件数/mtime）；`relativePath` 相对工作区根路径；`renderFileTree` 生成 `{{$filetree}}` 宏树。`WorkplaceManager` 另有 `materializeLiveView`、`materializePersistBlock`。`DefaultWorkplaceService` 只转调 `setDirRule` / `getDirRule` / `setFileRule` / `deleteRules` / `renameRules` / `evaluateRuleView` / `buildListRows` / `listDir` / `relativePath` 及两个测试缝 `materializeLiveView` / `materializePersistBlock`，不含 `listDirRules` 与 `renderFileTree`。 |
| `WorkplaceOpsService` | `packages/core/src/api/service/workplace/port/workplace-ops.port.ts` | `DefaultWorkplaceOpsService`（`packages/core/src/api/service/workplace/impl/workplace-ops.service.ts`，常驻行 `workplaceOps`） | `sortDirPaths` 目录排序；`sortFilesForDir` 目录内文件排序；`ruleStateLabel` 规则状态标签；`inclusionModeLabel` 纳入模式标签；`displayStateLabel` 展示态标签；`refreshRuleSnapshot` 规则保存后刷会话快照并清文件缓存；`nextInclusionMode` 下一纳入态；`cycleFileInclusion` 循环文件纳入态并写规则；`toggleDirRuleEnabled` 切换目录规则启用（根目录锁定）；`migrateRulesForRename` 改名编排（判断类型、分派通道、迁移规则）；`setDefaultDirRule` 新建目录随建默认规则；`moveEntriesBatch` 批量移动（自交/祖先拦截、保护路径、逐项规则迁移）。 |

#### 1.2 核心服务下面的管理器与仓储

说明：下表按服务分组，列出实际被调到的管理器、协作对象与仓储端口。

| 服务 | 调用的管理器 / 协作对象 | 文件 | 对外主要方法 | 主要依赖仓储 |
|---|---|---|---|---|
| `VfsPort` | `RevisionAwareVfsManager` | `packages/core/src/internal/domain/manager/vfs/revision-aware.manager.ts` | 实现 `VfsPort`；写/删/改名/拨回 head 时追加版本，事务外自动包事务 | `VfsEntryPort`、`VfsRevisionPort`、`WorkplaceRepository`（delete cleanupRules）、`MessageCheckpointPort`（hardDelete 引用统计） |
| `VfsPort` | `VfsManager` | `packages/core/src/internal/domain/manager/vfs/vfs.manager.ts` | 单树 VFS 基础读写列删、glob/grep、父目录补建；`resetHeadToVersion`/`renamePath`/`renamePrefix` 返回 unsupported | `VfsEntryPort` |
| `VfsPort` | `WriteWithRevision` | `packages/core/src/internal/domain/manager/vfs/write-with-revision.manager.ts` | `writeInTransaction(repos, params)` 共享写路径：写 entry + 全局发号追加 revision | `VfsEntryPort`、`VfsRevisionPort` |
| `VfsPort` | `ParentDirs` | `packages/core/src/internal/domain/manager/vfs/ensure-parent-dirs.manager.ts` | `ensure` / `ensureInTransaction` / `ensureDirs` / `ensureDirInTransaction` 补父目录链 | `VfsEntryPort` |
| `VfsPort` / `VfsIoPort` / `WorkplaceRuleOps` | `VfsMoveManager` | `packages/core/src/internal/domain/manager/vfs/vfs-move.manager.ts` | `movePath(vfs, from, to)` 文件/目录移动改名（先校验目标，再按类型走 `renamePath` 或 `renamePrefix`） | 无直接仓储，使用传入的 `VfsPort` |
| `VfsPartsService` | `UserVfsSaveBaseline` | `packages/core/src/internal/domain/manager/vfs/read-user-vfs-save-baseline.manager.ts` | `read(vfs, path)` 读当前内容，`VFS_NOT_FOUND` 返回 null | 经传入 `VfsPort` |
| `VfsPartsService` | `EntryNameValidator`、`VfsErrorForUser`（组件） | `packages/core/src/internal/domain/component/vfs/validate-entry-name.ts`、`packages/core/src/internal/domain/component/vfs/format-vfs-error-for-user.ts` | 名称校验、错误文案 descriptor | 无 |
| `VfsIoPort` | `DefaultVfsIoService` | `packages/core/src/api/service/vfs/impl/vfs-io.service.ts` | 按 format 分支转调三个协作管理器；单文件 import 走 batch plan/apply；单文件 export 走 planBatchExport | 无直接仓储 |
| `VfsIoPort` | `VfsZipIoManager` | `packages/core/src/internal/domain/manager/vfs/vfs-zip-io.manager.ts` | `export`、`exportZipOfPaths`、`import`、`exportZipArchive`、`importZipArchive` | `VfsEntryPort`、`VfsContentStore`（经协作对象）、`ProjectPort`、`MessagePort`、`MessageCheckpointPort`、`SessionKkvRepository`（导入后 baseline 回填） |
| `VfsIoPort` | `CharacterCardImportManager` | `packages/core/src/internal/domain/manager/vfs/character-card-import.manager.ts` | `import(tree, options)`、`importFromBytes(bytes, options)` | `VfsEntryPort`、`VfsContentStore`、`MessagePort`、`MessageCheckpointPort`、`SessionKkvRepository` |
| `VfsIoPort` | `VfsBatchIoManager` | `packages/core/src/internal/domain/manager/vfs/vfs-batch-io.manager.ts` | `planBatchIngest`、`applyBatchIngest`、`applyBatchIngestWithWriter`、`planBatchExport` | `VfsEntryPort` |
| `VfsIoPort` | 导入协作管理器 | `packages/core/src/internal/domain/manager/vfs/vfs-tree-copy.manager.ts`、`live-head-revision-seed.manager.ts`、`ensure-import-dir-rules.manager.ts`、`import-target-checks.manager.ts`、`write-with-revision.manager.ts`、`ensure-parent-dirs.manager.ts` | `VfsTreeCopyManager` 建/替/删子树；`LiveHeadRevisionSeedManager` 批量播种 live head 版本；`ImportDirRuleEnsurer.ensureInTransaction` 建导入目录默认规则；`ImportTargetChecks.assertDirectoryPathNotFile` 拒绝目标是文件 | `VfsEntryPort`、`VfsRevisionPort`、`VfsContentStore`、`WorkplaceRepository` |
| `VfsFileHistoryBound` | `FileHistory` | `packages/core/src/internal/domain/manager/vfs/file-history.manager.ts` | `listHistory(path)`、`restoreToVersion(path, version)` | `VfsEntryPort`、`VfsRevisionPort` |
| `WorkplacePort` | `WorkplaceManager` | `packages/core/src/internal/domain/manager/workplace/workplace.manager.ts` | `setDirRule` / `getDirRule` / `listDirRules` / `setFileRule` / `deleteRules` / `renameRules` / `evaluateRuleView` / `buildListRows` / `listDir` / `relativePath` / `renderFileTree` / `materializeLiveView` / `materializePersistBlock` | `WorkplaceRepository`、`VfsEntryPort`、`SmartSortRulePort`（另经 `smartSortRule` 行取编译规则） |
| `WorkplacePort` | `WorkplaceRuleEngine` | `packages/core/src/internal/domain/manager/workplace/workplace-rule-engine.manager.ts` | `evaluateView(rootPath, ctx)`、`resolveRuleState`、`resolveInclusion`、`walkDir` | 无直接仓储（纯规则 + 传入 ctx） |
| `WorkplacePort` | `WorkplaceMaterializeEngine` | `packages/core/src/internal/domain/manager/workplace/workplace-materialize-engine.manager.ts` | `materializeBlockFromView(view, mtimeByPath)` 读 VFS 正文拼持久 workplace 块 | `VfsEntryPort.findByPath` |
| `WorkplacePort` | `WorkplaceViewCacheSlot` | `packages/core/src/internal/domain/manager/workplace/workplace-view-cache.manager.ts` | `ensureEntry(rootPath)` 取/建缓存条目；`publish(rootPath, sigs, value)` 发布；`clearAll()` 测试清空 | 无直接仓储 |
| `WorkplaceOpsService` | `RuleSnapshot` | `packages/core/src/internal/domain/manager/workplace/refresh-rule-snapshot.manager.ts` | `refresh(sessionId, deps)`：`deps.workplace.evaluateRuleView` → `RuleSnapshotCodec.ruleViewToEntries` → 写 `sessionKkv` 的 `rule_snapshot`/`canon` → 清 `file_cache` 域 | 经 `sessionKkv` 行（`SessionKkvRepository`） |
| `WorkplaceOpsService` | `WorkplaceRuleOps` | `packages/core/src/internal/domain/manager/workplace/workplace-rule-ops.manager.ts` | `nextInclusionMode`、`cycleFileInclusion`、`toggleDirRuleEnabled`、`migrateRulesForRename`、`setDefaultDirRule`、`moveEntriesBatch` | 无直接仓储；经 `vfs` / `vfsMove` 行与传入的 `workplace` 切片 |
| `WorkplacePort` 相关装配 | `WorkplaceDisplayAssembler` | `packages/core/src/internal/domain/manager/workplace/assemble-workplace-display.manager.ts` | `assemble(sessionId, deps, options)` 拼常驻工作区前缀、文件清单、prefixPaths/visiblePaths、指纹 | 经 `sessionKkv` 行、`deps.workplace.evaluateRuleView`、`deps.vfs` |
| `WorkplacePort` 相关装配 | `FileCache` | `packages/core/src/internal/domain/manager/workplace/load-or-fill-file-cache.manager.ts` | `loadOrFill(deps)`、`fillFromVfs(deps, options)`、`settlePendingBackfills()` 读写 `file_cache`，miss 时按档位从 VFS 读正文并回填 | 经 `sessionKkv` 行与 `deps.vfs` 窄切片（`findContentSize`、`read`） |

#### 1.3 工作区规则 / 目录生成调用关系

说明：这一块的核心链路是“读时校验缓存 → 规则评估 → 文件树宏 → 物化/缓存回填”；规则操作与快照刷新走另一条 `WorkplaceRuleOps` / `RuleSnapshot` 链。

| 环节 | 调用关系 |
|---|---|
| 缓存评估入口 | `WorkplaceManager.evaluateCachedView(rootPath)`：以 `rootPath` 为缓存键，先算三组签名：`SqliteVfsEntryRepository.computeEntrySignature()`、`SqliteWorkplaceRepository.listDirRulesUnderPrefix(rootPath)` + `listFileRulesUnderPrefix(rootPath)` 按路径排序 JSON、`SqliteSmartSortRuleRepository.listOrdered()` JSON。 |
| 命中 / 并发去重 | `WorkplaceViewCacheSlot.ensureEntry(rootPath)` 取条目；`entry.sigs / ctx / view / filetreeDisplay` 齐全且三个签名一致则直接返回缓存；否则若 `entry.inFlight` 在途则复用它，否则调用 `computeFreshView` 并把 Promise 挂到 `entry.inFlight`；成功后 `publish(cacheKey, sigs, value)`。 |
| 未命中全量计算 | `computeFreshView(rootPath)`：`SqliteVfsEntryRepository.listFileMetaUnderPrefix`、`listDirectoryPathsUnderPrefix`、`listDirectoryMetaUnderPrefix`；`SqliteWorkplaceRepository.listDirRulesUnderPrefix` / `listFileRulesUnderPrefix`；过滤幽灵规则路径（保留根、有真实目录或在有 live 文件前缀下的目录规则、仍存在的文件规则）；`WorkplaceTree.buildDirSet({rootPath, filePaths, configuredPaths})` 生成目录集合（含规则派生目录）；`smart_sort_rule` 懒加载（仅当有 `sortField === "smart"` 的目录规则时 `CoreContainer.get("smartSortRule").listCompiledRules()`）；组装 `WorkplaceRuleContext`。 |
| 规则引擎 | `WorkplaceRuleEngine.evaluateView(rootPath, ctx)`：按父目录分组，每个目录调一次 `WorkplaceEval.sortFilesForDir` 得 auto 排序表与全量排序列表；遍历 `ctx.fileSet` 调 `resolveInclusion` / `resolveRuleState` / `WorkplaceEval.evaluateFileDisplay` 得 `displayByPath`；`walkDir` 从 `rootPath` 递归：写目录行、用 `WorkplaceTree.directChildDirs` 取子目录并按 `WorkplaceEval.sortDirPaths` 排序递归、写文件行（含 `inclusionMode` / `displayState`）。产物 `WorkplaceRuleView { rows, displayByPath }`。 |
| 文件树宏 | 同一次 `computeFreshView` 里调 `WorkplaceFileTree.renderForMacro({rootPath, allDirs, fileSet, dirRuleMap, mtimeByPath, smartRules, dirMtimeByPath, displayByPath})` 生成 `filetreeDisplay`；与 `ctx` / `view` 一起缓存。 |
| 视图消费 | `materializeLiveView(rootPath)` 返回 `{listRows: view.rows, filetreeDisplay}`；`evaluateRuleView(rootPath)` 返回 `view`；`buildListRows(rootPath)` 调 `materializeLiveView` 取 `listRows` 副本；`listDir(rootPath, dir)` 调 `evaluateCachedView` 后用 `view.rows` 过滤直接子项，并用 `ctx.fileSet` 统计文件数、`ctx.dirRuleMap` 带规则、`ctx.dirPathSet` 过滤隐含目录；`renderFileTree` 返回缓存的 `filetreeDisplay`。 |
| 持久块物化 | `materializePersistBlock(rootPath)` 调 `evaluateCachedView`，再调 `WorkplaceMaterializeEngine.materializeBlockFromView(view, ctx.mtimeByPath)`：按 DFS 文件行，`hidden` 跳过，`full`/`header` 用 `SqliteVfsEntryRepository.findByPath` 读正文，`WorkplaceDisplay.renderFileBlock` 渲染，`joinFileBlocks` 拼接。 |
| 规则快照刷新 | `WorkplaceOpsService.refreshRuleSnapshot(sessionId, deps)` → `RuleSnapshot.refresh` → `deps.workplace.evaluateRuleView(rootPath)` → `RuleSnapshotCodec.ruleViewToEntries` → `sessionKkv.set(sessionId, RULE_SNAPSHOT_DOMAIN, RULE_SNAPSHOT_CANON_KEY, serialized)` → `sessionKkv.clearDomain(sessionId, SESSION_KKV_DOMAIN_FILE_CACHE)`。 |
| 规则操作编排 | `WorkplaceOpsService` 的 `nextInclusionMode` / `cycleFileInclusion` / `toggleDirRuleEnabled` / `migrateRulesForRename` / `setDefaultDirRule` / `moveEntriesBatch` 逐方法转调 `WorkplaceRuleOps`：`nextInclusionMode` → `VfsInclusionCycle.cycledFrom`；`cycleFileInclusion` → `VfsInclusionCycle` + `workplace.setFileRule`；`toggleDirRuleEnabled` → 根锁校验 + `workplace.setDirRule`；`migrateRulesForRename` → 用 `CoreContainer.get("vfs")().list(parent)` 探测 kind（未传 `isDir` 时）→ 会话通道或 `CoreContainer.get("vfsMove").movePath(CoreContainer.get("vfs")(), old, new)` → 目录则 `workplace.renameRules`；`setDefaultDirRule` → `workplace.setDirRule`；`moveEntriesBatch` → 逐项拦截/保护/调 `migrateRulesForRename` 并汇总 `{moved, skipped, failures}`。 |
| 常驻前缀组装 | `WorkplaceDisplayAssembler.assemble(sessionId, deps, options)`：无 workplace layout 短路；读 `sessionKkv` 的 `rule_snapshot`/`canon`，空则 `deps.workplace.evaluateRuleView(deps.workplaceRootPath)` 并写回快照；按 path/status 批量预取 `file_cache`，miss 调 `FileCache.fillFromVfs(fillDeps, {deferBackfillWrite: true})`；渲染 `WorkplaceDisplay.renderFileBlockBody` / `renderFileBlock` 并拼 `<workplace>`；调用方是 `agent-runner.manager.ts` 与 `session-prompt-input.manager.ts`。`attachment-hydrator.manager.ts` 另用 `FileCache.loadOrFill`。 |

#### 1.4 仓储端口表

说明：以下为上述管理器实际读取的仓储端口；VFS 域自身的仓储实现在 `repo/vfs/impl`，workplace 在 `repo/workplace/impl`，跨域仓储仅在导入/回填/引用统计时被访问。

| 仓储端口 | 端口文件 | 实现文件 | 主要方法 / 用途 |
|---|---|---|---|
| `VfsEntryPort` | `packages/core/src/internal/domain/repo/vfs/port/vfs-entry.port.ts` | `packages/core/src/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.ts` | `list`、`findByPath`、`findContentHash`、`findContentHashesByPaths`、`findContentSizeByPath`、`insert`、`insertWithContentHash`、`reviveEntryAtVersion`、`insertAtVersion`、`insertDirectory`、`update`、`updateWithContentHash`、`setHeadContentHash`、`delete`、`deleteRecursiveIfAny`、`listAllPaths`、`listDirectoryPathsUnderPrefix`、`listDirectoryMetaUnderPrefix`、`listEntriesUnderPrefix`、`listFileMetaUnderPrefix`、`computeEntrySignature`、`listFileHeadsUnderPrefix`、`scanContents`、`scanFileEntriesWithMeta`、`findExistingPaths`、`batchInsertFileEntriesWithHash`、`batchInsertDirectoryEntries`、`renamePathInScope`、`renamePrefixInScope`。 |
| `VfsRevisionPort` | `packages/core/src/internal/domain/repo/vfs/port/vfs-revision.port.ts` | `packages/core/src/internal/domain/repo/vfs/impl/sqlite-vfs-revision.repository.ts` | `selectMaxVersion`、`append`、`findByPathAndVersion`、`findMetaByPathAndVersion`、`findMetasByPathVersions`、`listByPath`、`maxVersionUnderPrefix`、`listVersionsUnderPrefix`、`deleteByVersions`、`deleteUnderPrefix`、`listAllPathVersions`。 |
| `VfsContentStore` | `packages/core/src/internal/domain/repo/vfs/port/vfs-content-store.port.ts` | `packages/core/src/internal/domain/repo/vfs/impl/sqlite-vfs-content-store.repository.ts` | `put`、`get`、`getMany`、`gc`、`ensureBlob`、`findExistingBlobHashes`；revision/entry 仓储内部默认持有一个实例，树复制/播种/回填也直接取用。 |
| `WorkplaceRepository` | `packages/core/src/internal/domain/repo/workplace/port/workplace.port.ts` | `packages/core/src/internal/domain/repo/workplace/impl/sqlite-workplace.repository.ts` | `upsertDirRule`、`upsertFileRule`、`batchUpsertDirRules`、`batchUpsertFileRules`、`listDirRulesUnderPrefix`、`listFileRulesUnderPrefix`、`findDirRule`、`findFileRule`、`copyRules`、`deleteRulesUnderPrefix`、`renameRulesUnderPrefix`。 |
| `SmartSortRulePort` | `packages/core/src/internal/domain/repo/smart-sort-rule/port/smart-sort-rule.port.ts` | `packages/core/src/internal/domain/repo/smart-sort-rule/impl/sqlite-smart-sort-rule.repository.ts` | `WorkplaceManager` 缓存签名采样用 `listOrdered`；规则上下文通过 `smartSortRule` 行懒加载 `listCompiledRules`。 |
| `ProjectPort` | `packages/core/src/internal/domain/repo/project/port/project.port.ts` | `packages/core/src/internal/domain/repo/project/impl/sqlite-project.repository.ts` | `VfsZipIoManager.exportZipArchive` 在导出精确项目根时用 `findById` 取项目名。 |
| `MessagePort` / `MessageCheckpointPort` / `SessionKkvRepository` | `packages/core/src/internal/domain/repo/chat/port/message.port.ts`、`.../message-checkpoint/port/message-checkpoint.port.ts`、`.../session-kkv/port/session-kkv.port.ts` | 对应 `sqlite-*.repository.ts` | ZIP/角色卡导入的 baseline 回填（`backfillBaselineOps`）及 `RevisionAwareVfsManager.hardDelete` 的 `listVersionsReferencedByAliveAnchors` 引用统计。 |

补充边界：`/projects/{pid}/meta/` 本身没有单独的工作区服务，同样走通用 VFS 根 `VfsRoots.projectMeta`。项目域技能根 `VfsRoots.skillRoot("project", pid)` 位于 `meta/skills`，核心 `SkillsManager`（`packages/core/src/internal/domain/manager/skills/skills.manager.ts`）与项目 agent 定义仓储 `packages/core/src/internal/domain/repo/agent/impl/file-based-agent-definition.repository.ts` 使用该路径；项目创建/复制、会话模板拉取/推送、项目删除清理也分别经 `project.manager.ts`、`initialize-session-workspace.manager.ts` / `push-session-workspace.manager.ts`、`purge-deleted.manager.ts` 访问 `projectWorkplace` / `projectMeta`（这些属于项目与会话域，本次未展开）。

### 2. 手机端

#### 2.1 界面 / hook → 服务端口方法

说明：手机端页面与 hook 只取 `Container.get(...)` 的服务行或服务返回的句柄；`WorkplaceHandle` / `VfsServiceHandle` 由 `FilesService` 返回。

| 界面 / hook 文件 | 承担功能 | 调用的服务端口 / 方法 |
|---|---|---|
| `apps/mobile/src/components/chat/WorkspacePanel.tsx` | 项目工作区浏览器宿主 | 接收 `vfs: VfsServiceHandle`、`workplace: WorkplaceHandle`，透传给 `WorkspaceVfsBrowser` |
| `apps/mobile/src/components/chat/WorkspaceVfsBrowser.tsx` | 项目工作区文件浏览器，根取 `VfsRoots.projectWorkplace(projectId)` | 调 `useVfsFileManager`（内部经下列子 hook） |
| `apps/mobile/src/screens/chat/ChatTabScreen.tsx` | 把项目工作区挂到页面 | 使用 `scope.vfs`、`scope.projectWorktree`（来自 `useChatTabScope`），传给 `WorkspacePanel` |
| `apps/mobile/src/lib/hooks/chat/useChatTabScope.ts` | 生成会话/项目句柄 | `Container.get('files').sessionVfs()` → `sharedVfs`；`Container.get('files').openWorkplace(VfsRoots.projectWorkplace(projectId))` → `projectWorktree`；`openWorkplace(VfsRoots.sessionWorkplace(...))` → `sessionWorktree` |
| `apps/mobile/src/lib/hooks/vfs/useVfsDirNavigation.ts` | 目录导航、列表刷新、规则后刷快照 | `Container.get('vfsList').reloadRows({workplaceRootPath, path, labelByPath})`；`Container.get('vfsApi').refreshRuleSnapshot({sessionId, rootPath})` |
| `apps/mobile/src/lib/hooks/vfs/useVfsEntryActions.ts` | 新建/改名/删除/切换纳入/目录规则/批量移动 | `Container.get('vfsEntries').deleteEntry(...)`、`moveBatch(...)`、`cycleFileInclusion(...)`、`toggleDirRuleEnabled(...)`、`renameEntry(...)`、`createFile(...)`、`createDirectory(...)`；目录规则读取/保存调 `workplace.getDirRule(currentPath)` / `workplace.setDirRule(input)`（`WorkplaceHandle`） |
| `apps/mobile/src/lib/hooks/vfs/useVfsTransfer.ts` | 导入导出流程 | `Container.get('vfsApi').pickImportBytes(format)`、`importBytes({format,targetDir,bytes,fileName,confirmed})`、`exportBytes(params)` |
| `apps/mobile/src/lib/hooks/vfs/useVfsFileManager.ts` | 文件管理器编排壳 | `Container.get('files').unifiedToolTurnEnabled()`；组合上述子 hook |
| `apps/mobile/src/lib/hooks/vfs/use-vfs-batch.ts` | 批量选择状态 | 无服务调用（状态机） |
| `apps/mobile/src/lib/hooks/vfs/useVfsTemplateSync.ts` | 会话工作区拉取/推送项目模板（会话域） | `Container.get('files').sessionTemplatePull/Push(sessionId)` |
| `apps/mobile/src/components/vfs/VfsFileManager.tsx` | 文件列表/行菜单/弹窗 UI | `Container.get('vfsApi').inclusionModeLabel(...)`、`nextInclusionMode(...)`、`validateEntryName(...)` |
| `apps/mobile/src/components/vfs/DirectoryRuleSheet.tsx` | 目录规则表单 | 经 `onSave` 回调落到 `useVfsFileManager` 的 `saveDirRule` → `workplace.setDirRule` |
| `apps/mobile/src/screens/files/FileEditorScreen.tsx` | 文件编辑读写 | `Container.get('files').sessionVfs()` 句柄的 `read(path)`、`write(path, content)`；`Container.get('files').unifiedToolTurnEnabled()`、`sessionSaveFile(...)` |
| `apps/mobile/src/screens/files/FileHistoryScreen.tsx` | 文件历史/还原 | `Container.get('fileHistory').list({path})`、`restoreToVersion({path, version})` |
| `apps/mobile/src/screens/files/GlobalTemplateScreen.tsx` | 全部文件（根 `/`）通用浏览器 | `Container.get('files').sessionVfs()` + `useVfsFileManager` |
| `apps/mobile/src/screens/files/VfsMoveTargetScreen.tsx` | 批量移动目标选择页（只读） | `Container.get('skills').vfs()` 句柄 + `useVfsFileManager(readOnly)` |
| `apps/mobile/src/lib/errors/format-error.ts` | VFS 错误文案格式化 | `Container.get('vfsApi').formatErrorForUser(error)` |
| `apps/mobile/src/components/vfs/FileReferencePicker.tsx` | 会话 at-ref 只读选择器（会话域） | `Container.get('files').openWorkplace(VfsRoots.sessionWorkplace(...))` → `buildListRows()` |

#### 2.2 手机端服务端口 → 实现 → 仓储 / 核心包方法

说明：手机端 `lib/service/vfs` 是端口 + 实现，`lib/service/files` 也有 `FilesService` / `FileHistoryService`；服务实现再经 `Container.get` 的仓储行或核心行访问核心包。

| 服务端口 / 方法 | 端口文件 | 实现类 / 文件 | 实现转到的仓储或核心行 | 核心包接口 / 方法 |
|---|---|---|---|---|
| `VfsEntryService.deleteEntry` | `apps/mobile/src/lib/service/vfs/port/vfs-entry.port.ts` | `VfsEntryManager`，`apps/mobile/src/lib/service/vfs/impl/vfs-entry.service.ts` | 非会话：`Container.get('vfsRepository').deleteEntry(path,{recursive,cleanupRules:true})`；会话：`Container.get('userVfsTurnRepository').deleteEntryWithRulesCleanup(...)` | 非会话：`VfsPort.delete`（`CoreServices.get('vfs')` 现造 `RevisionAwareVfsManager`）；会话：`UserVfsTurnService.deleteEntryWithRulesCleanup` |
| `VfsEntryService.renameEntry` | 同上 | `VfsEntryManager` | `vfsRepository.migrateRulesForRename({workplace, oldPath, newPath, isDir, session})` | `WorkplaceOpsService.migrateRulesForRename`（`WorkplaceRuleOps` 内部再走 `VfsMoveManager.movePath` 或注入的会话适配器） |
| `VfsEntryService.createFile` | 同上 | `VfsEntryManager` | 会话：`userVfsTurnManager.sessionCreateFile` → `userVfsTurnRepository.createFile`；非会话：`vfsRepository.createFile` | 会话：`UserVfsTurnService.createFile`；非会话：`VfsPartsService.createEntryFile` |
| `VfsEntryService.createDirectory` | 同上 | `VfsEntryManager` | 会话/非会话分别建目录；之后若 `workplaceRootPath` 与 `dirRule` 都有，`vfsRepository.setDefaultDirRule(...)` | 会话：`UserVfsTurnService.mkdir`；非会话：`VfsPartsService.createEntryDirectory`；默认规则：`WorkplaceOpsService.setDefaultDirRule` |
| `VfsEntryService.cycleFileInclusion` | 同上 | `VfsEntryManager` | `vfsRepository.cycleFileInclusion(...)` | `WorkplaceOpsService.cycleFileInclusion` |
| `VfsEntryService.toggleDirRuleEnabled` | 同上 | `VfsEntryManager` | `vfsRepository.toggleDirRuleEnabled(...)` | `WorkplaceOpsService.toggleDirRuleEnabled` |
| `VfsEntryService.moveBatch` | 同上 | `VfsEntryManager` | `vfsRepository.moveEntriesBatch(...)`（带会话适配器/保护路径回调） | `WorkplaceOpsService.moveEntriesBatch` |
| `VfsListService.reloadRows` | `apps/mobile/src/lib/service/vfs/port/vfs-list.port.ts` | `VfsListManager`，`apps/mobile/src/lib/service/vfs/impl/vfs-list.service.ts` | 无 workplace：`Container.get('vfs')().list(path)` + `CoreServices.get('workplaceOps')` 排序；有 workplace：`Container.get('workplace').listDir(rootPath, path)` + `workplaceOps` 标签映射 | 无 workplace：`VfsPort.list` + `WorkplaceOpsService.sortDirPaths/sortFilesForDir`；有 workplace：`WorkplacePort.listDir` + `WorkplaceOpsService.inclusionModeLabel/displayStateLabel` |
| `VfsRepositoryService.refreshRuleSnapshot` | `apps/mobile/src/lib/service/vfs/port/vfs-repository.port.ts` | `VfsRepositoryApi`，`apps/mobile/src/lib/service/vfs/impl/vfs-repository.service.ts` | `vfsRepository.refreshRuleSnapshot` → `CoreServices.get('workplaceOps').refreshRuleSnapshot(sessionId,{workplace: CoreServices.get('workplace'), workplaceRootPath})` | `WorkplaceOpsService.refreshRuleSnapshot` |
| `VfsRepositoryService.pickImportBytes` | 同上 | `VfsRepositoryApi` | `vfsIoRepository.pickImportBytes(format)`（系统选择器，读入字节） | 无核心 VFS 调用 |
| `VfsRepositoryService.importBytes` | 同上 | `VfsRepositoryApi` | `vfsIoRepository.importBytes(p)` → `CoreServices.get('vfsIo').import({format,targetDir,bytes,fileName,overwriteConfirmed})` | `VfsIoPort.import` |
| `VfsRepositoryService.exportBytes` | 同上 | `VfsRepositoryApi` | `vfsIoRepository.exportBytes(p)`：多选 zip → `exportZipOfPaths`；目录 zip → `exportZipArchive({...,assertDepth:'complete'})`；单文件 → `export({format:'file',path})` | `VfsIoPort.exportZipOfPaths` / `exportZipArchive` / `export` |
| `VfsRepositoryService.inclusionModeLabel` | 同上 | `VfsRepositoryApi` | `CoreServices.get('workplaceOps').inclusionModeLabel(mode)` | `WorkplaceOpsService.inclusionModeLabel` |
| `VfsRepositoryService.nextInclusionMode` | 同上 | `VfsRepositoryApi` | `CoreServices.get('workplaceOps').nextInclusionMode(current)` | `WorkplaceOpsService.nextInclusionMode` |
| `VfsRepositoryService.validateEntryName` | 同上 | `VfsRepositoryApi` | `CoreServices.get('vfsParts').validateEntryName(name)` | `VfsPartsService.validateEntryName` |
| `VfsRepositoryService.formatErrorForUser` | 同上 | `VfsRepositoryApi` | `CoreServices.get('vfsParts').formatErrorForUser(error)` | `VfsPartsService.formatErrorForUser` |
| `UserVfsTurnService.*` | `apps/mobile/src/lib/service/vfs/port/user-vfs-turn.port.ts` | `UserVfsTurnManager`，`apps/mobile/src/lib/service/vfs/impl/user-vfs-turn.service.ts` | `userVfsTurnRepository`（`createFile`/`mkdir`/`rename`/`save`/`delete`/`deleteEntryWithRulesCleanup`/`resetSessionCache`/`isUnifiedToolTurnEnabled`/`readUserVfsSaveBaseline`） | `UserVfsTurnService` 对应方法；`readUserVfsSaveBaseline` → `VfsPartsService.readUserVfsSaveBaseline` |
| `WorkplaceBlockService.clearSessionKkv` | `apps/mobile/src/lib/service/vfs/port/workplace-block.port.ts` | `WorkplaceBlockManager`，`apps/mobile/src/lib/service/vfs/impl/workplace-block.service.ts` | `userVfsTurnRepository.resetSessionCache({sessionId})` + `projectComposerStatusManager.refreshAfterSessionKkvCleared(...)` | `UserVfsTurnService.resetSessionCache` |
| `FilesService.sessionSaveFile` | `apps/mobile/src/lib/service/files/port/files.port.ts` | `FilesService`，`apps/mobile/src/lib/service/files/impl/files.service.ts` | `userVfsTurnManager.sessionSaveFile` → `userVfsTurnRepository.readUserVfsSaveBaseline` + `save` | `VfsPartsService.readUserVfsSaveBaseline` + `UserVfsTurnService.save` |
| `FilesService.pickBytes` | 同上 | `FilesService` | `vfsIoRepository.pickImportBytes('zip')` | 无核心调用 |
| `FilesService.sessionVfs` | 同上 | `FilesService` | 直接包装 `Container.get('vfs')`（`RevisionAwareVfsManager`）为 `VfsServiceHandle`，暴露 `list`/`relativePath`/`mkdir`/`read`/`write`/`delete`/`renamePath`/`renamePrefix` | `VfsPort` 同名方法 |
| `FilesService.openWorkplace` | 同上 | `FilesService` | 直接包装 `Container.get('workplace')`（`DefaultWorkplaceService`）为 `WorkplaceHandle`，暴露 `listDir`/`relativePath`/`getDirRule`/`setDirRule`/`setFileRule`/`renameRules`/`buildListRows`/`evaluateRuleView` | `WorkplacePort` / `DefaultWorkplaceService` 同名方法 |
| `FilesService.unifiedToolTurnEnabled` | 同上 | `FilesService` | `userVfsTurnRepository.isUnifiedToolTurnEnabled()` | `UserVfsTurnService.isUnifiedToolTurnEnabled` |
| `FilesService.sessionTemplatePull/Push` | 同上 | `FilesService` | `sessions.pullSessionTemplate/pushSessionTemplate`（会话服务行） | `SessionRuntimeService` / `SessionService` 模板方法（会话域） |
| `FileHistoryService.list` / `restoreToVersion` | `apps/mobile/src/lib/service/files/port/file-history.port.ts` | `FileHistoryService`，`apps/mobile/src/lib/service/files/impl/file-history.service.ts` | `fileHistoryRepository.listHistory` / `restoreToVersion`（`apps/mobile/src/lib/repository/file-history/impl/file-history.repository.ts`；仓储内部取 `CoreServices.get('fileHistory')`） | `VfsFileHistoryBound.listHistory` / `restoreToVersion`（核心 `FileHistoryView` → `FileHistory`） |

### 3. 桌面端

#### 3.1 渲染进程文件 → IPC 通道 → 主进程处理器 → 核心接口

说明：桌面端渲染进程经 `apps/desktop/renderer/ipc/invoke-registry.ts` 封装的 `ipc*` 方法发送通道；`apps/desktop/src/main/ipc/handler-registry.ts` 把通道绑到处理器对象。

| 渲染进程文件 | 发出的 IPC / 方式 | 通道 | 主进程处理器.方法 | 处理器内调用的核心接口 / 方法 |
|---|---|---|---|---|
| `apps/desktop/renderer/features/workspace/WorkspaceTree.tsx` | `ipcWorkplaceBuildListRows({rootPath})` | `nm:workplace/buildListRows` | `Workplace.buildListRows`（`apps/desktop/src/main/ipc/handlers/workplace.ts`） | `runtime.workplace.buildListRows(rootPath)` → `DefaultWorkplaceService.buildListRows` → `WorkplaceManager.buildListRows`；并用 `workplace.relativePath` 补 DTO 的 `relativePath` |
| 同上 | 经 `workspace-batch-dnd.ts`：`ipcVfsBatchExportStage`、`ipcVfsBatchClearStaging`、`ipcVfsBatchIngestFromPaths`、`ipcVfsPath`、`ipcVfsRename`；拖出经 `startDrag` → `ipcRenderer.send(VFS_START_DRAG)` | `nm:vfs/batchExportStage`、`nm:vfs/batchClearStaging`、`nm:vfs/batchIngestFromPaths`、`nm:vfs/path`、`nm:vfs/rename`、`nm:vfs/startDrag` | `Vfs.batchExportStage` / `Vfs.batchClearStaging` / `Vfs.batchIngestFromPaths` / `VfsPathIpc.pathOp` / `Vfs.rename`；`ipcMain.on(VFS_START_DRAG, ...)` | 见下方 `Vfs` 各行；`VfsBatchService.stage` → `runtime.vfsIo().planBatchExport`；`VfsBatchService.startDragExport` 仅调用 Electron `startDrag` |
| `apps/desktop/renderer/features/workspace/workspace-actions.ts` | 新建文件：`ipcVfsWrite({path,content:""})`；新建目录：`ipcVfsMkdir({path})` + `ipcWorkplaceSetDirRule` | `nm:vfs/write`、`nm:vfs/mkdir`、`nm:workplace/setDirRule` | `Vfs.write`、`Vfs.mkdir`、`Workplace.setDirRule` | 普通路径：`runtime.vfs().write` / `runtime.vfs().mkdir`（`VfsPort.write` / `VfsPort.mkdir`）；`runtime.workplace.setDirRule`（`WorkplacePort.setDirRule`） |
| 同上 | 改名：`ipcVfsPath({op:'join'})` + `ipcVfsRename` | `nm:vfs/path`、`nm:vfs/rename` | `VfsPathIpc.pathOp`、`Vfs.rename` | `Path.join`；`Vfs.rename` 调 `CoreServices.get('workplaceOps').migrateRulesForRename({workplace: rt.workplace, ...})` |
| 同上 | 删除：`ipcVfsDelete({path,recursive:true})` | `nm:vfs/delete` | `Vfs.remove` | 非会话：`VfsParts.deleteEntry(path,{recursive,cleanupRules:true})`（核心 `VfsPartsService.deleteEntry`）；会话：`runtime.userVfsTurn.deleteEntryWithRulesCleanup(...)` |
| 同上 | 文件纳入：`ipcWorkplaceSetFileRule({rootPath,path,inclusionMode})` | `nm:workplace/setFileRule` | `Workplace.setFileRule` | `runtime.workplace.setFileRule` → `WorkplaceManager.setFileRule`；若根路径是精确会话 workplace 根再 `workplaceOps.refreshRuleSnapshot` |
| 同上 | 读/存目录规则：`ipcWorkplaceGetDirRule` / `ipcWorkplaceSetDirRule` | `nm:workplace/getDirRule`、`nm:workplace/setDirRule` | `Workplace.getDirRule` / `Workplace.setDirRule` | `runtime.workplace.getDirRule` / `setDirRule`；`setDirRule` 后按精确会话 workplace 根条件调 `workplaceOps.refreshRuleSnapshot` |
| 同上 | 单文件导入：`ipcVfsFilePick`、`ipcVfsBatchIngestFromPaths` | `nm:vfs/filePick`、`nm:vfs/batchIngestFromPaths` | `Vfs.filePick`、`Vfs.batchIngestFromPaths` | `filePick` 仅弹 Electron 对话框；`batchIngestFromPaths` 的 `ingestBatch` 调 `runtime.vfsIo()` 的 `planBatchIngest`、`applyBatchIngest` 或 `applyBatchIngestWithWriter`（writer 内用 `runtime.userVfsTurn.mkdir/createFile/save` 与 `VfsParts.readUserVfsSaveBaseline`） |
| 同上 | 导出：`ipcVfsFileExport({logicalPath})` 或 `ipcVfsZipExport({directoryPath})` | `nm:vfs/fileExport`、`nm:vfs/zipExport` | `Vfs.fileExport`、`Vfs.exportZip` | `fileExport`：`runtime.vfsIo().planBatchExport([logicalPath])`；`exportZip`：`runtime.vfsIo().exportZipArchive({path,fallbackName,assertDepth:'magic'})` |
| `apps/desktop/renderer/features/workspace/workspace-batch-dnd.ts` | 拖入：`ipcVfsBatchIngestFromPaths`；拖出预物化：`ipcVfsBatchExportStage`；清理：`ipcVfsBatchClearStaging`；移动：`ipcVfsPath` + `ipcVfsRename`；拖出：`getDesktopBridge().startDrag` | 同上对应通道 + `VFS_START_DRAG`（send） | 对应 `Vfs.*`、`VfsPathIpc.pathOp`、`ipcMain.on(VFS_START_DRAG)` | 同上方 `Vfs.batchIngestFromPaths` / `Vfs.batchExportStage` / `Vfs.batchClearStaging` / `Vfs.rename` / `VfsBatchService.stage` / `startDragExport` |
| `apps/desktop/renderer/features/workspace/ExplorerPane.tsx` | 无直接 `ipc*`（组合 `WorkspaceTree`、`workspace-batch-dnd`、`WorkspaceHeaderActions`）；空白处右键/拖放经子模块发上述通道 | 同上 | 同上 | 同上 |
| `apps/desktop/renderer/features/workspace/DirectoryRuleModal.tsx` | 经 `workspace-actions.ts` 的 `loadDirRuleForm` / `saveDirRule` 发 `WORKPLACE_GET_DIR_RULE` / `WORKPLACE_SET_DIR_RULE` | `nm:workplace/getDirRule`、`nm:workplace/setDirRule` | `Workplace.getDirRule`、`Workplace.setDirRule` | 同上 |
| `apps/desktop/renderer/features/workspace/FileInclusionModal.tsx` | 经 `saveFileInclusion` 发 `WORKPLACE_SET_FILE_RULE` | `nm:workplace/setFileRule` | `Workplace.setFileRule` | 同上 |
| `apps/desktop/renderer/features/workspace/ImportFormModal.tsx` | 纯 UI 选择导入形式，提交回 `App.tsx` | 无直接 IPC | — | — |
| `apps/desktop/renderer/App.tsx` | ZIP 导入确认：`ipcVfsZipImport`；角色卡导入确认：`ipcVfsCharacterCardImport`；其余新建/改名/删除/导出经 `workspace-actions.ts` | `nm:vfs/zipImport`、`nm:vfs/characterCardImport` | `Vfs.importZip`、`Vfs.characterCardImport` | `importZip`：弹框选 zip 后 `runtime.vfsIo().importZipArchive({...,assertDepth:'magic'})`；`characterCardImport`：`VfsCharacterCardService.importWithDialog` → `runtime.vfsIo().import({format:'character-card',...})` |
| `apps/desktop/renderer/features/workspace/FileHistoryModal.tsx` | 列历史/还原：`ipcVfsFileHistoryList`、`ipcVfsFileHistoryRestore`；展示路径：`ipcVfsPath({op:'displayRelative'/'basename'})` | `nm:vfs/fileHistoryList`、`nm:vfs/fileHistoryRestore`、`nm:vfs/path` | `FileHistoryIpc.list`、`FileHistoryIpc.restore`、`VfsPathIpc.pathOp` | `runtime.fileHistory().listHistory(path)` / `restoreToVersion(path,version)`（核心 `VfsFileHistoryBound` → `FileHistory`）；`pathOp` 走 `Path` / `VfsRoots` |
| `apps/desktop/renderer/layout/PreviewPane.tsx` | 读文件：`ipcVfsRead`；保存：`ipcVfsWrite`；解析会话根：`ipcVfsResolveRoot({scope:'sessionWorkplace'})`；打开文件历史 Modal | `nm:vfs/read`、`nm:vfs/write`、`nm:vfs/resolveRoot`、`nm:vfs/fileHistory*` | `Vfs.read`、`Vfs.write`、`VfsPathIpc.resolveRoot`、`FileHistoryIpc.*` | `runtime.vfs().read`；`write` 普通路径 `runtime.vfs().write`、会话路径 `runtime.userVfsTurn.save`；`resolveRoot` 调 `VfsRoots.sessionWorkplace` |
| `apps/desktop/renderer/layout/PreviewEditorTabs.tsx` | 展示相对路径：`ipcVfsPath({op:'displayRelative'})` | `nm:vfs/path` | `VfsPathIpc.pathOp` | `VfsRoots.relativeToOwningRoot` |
| `apps/desktop/renderer/providers/ShellNavProvider.tsx` | 解析会话工作区根：`ipcVfsResolveRoot({scope:'sessionWorkplace'})`；取文件名：`ipcVfsPath({op:'basename'})` | `nm:vfs/resolveRoot`、`nm:vfs/path` | `VfsPathIpc.resolveRoot`、`VfsPathIpc.pathOp` | `VfsRoots.sessionWorkplace` / `Path.basename`；`projects` 视图直接设 `workspaceRoot="/"`（不调用 `projectWorkplace` scope） |
| `apps/desktop/renderer/features/workspace/WorkspaceHeaderActions.tsx` | 会话工作区模板拉取/推送：`ipcSessionsPullTemplate` / `ipcSessionsPushTemplate`（会话域） | `nm:sessions/pullTemplate`、`nm:sessions/pushTemplate` | `Sessions.pullTemplate` / `pushTemplate` | 会话服务的 `pullSessionTemplate` / `pushSessionTemplate`（会改项目工作区，属于会话域） |
| `apps/desktop/renderer/features/settings/SkillDetailView.tsx`、`SkillsManageView.tsx`、`features/skills/NewSkillModal.tsx` | 技能根（含项目 `meta/skills`）：`ipcVfsResolveRoot({scope:'skills',...})`、`ipcVfsPath`、`ipcVfsDelete`、`ipcVfsZipExport`、`ipcVfsZipPick` | `nm:vfs/resolveRoot`、`nm:vfs/path`、`nm:vfs/delete`、`nm:vfs/zipExport`、`nm:vfs/zipPick` | 对应 `VfsPathIpc.resolveRoot` / `pathOp`、`Vfs.remove`、`Vfs.exportZip`、`Vfs.pickZip` | `VfsRoots.skillRoot(domain, projectId)`；其余同上 |

另外：桌面渲染进程通过 `apps/desktop/shared/logic/vfs.ts` 与 `apps/desktop/shared/logic/workplace.ts` 直接调用 `CoreServices.get("vfsParts")`（`validateEntryName` / `formatErrorForUser`）和 `CoreServices.get("workplaceOps")`（`ruleStateLabel` / `inclusionModeLabel` / `displayStateLabel`），被 `App.tsx`、`workspace-actions.ts`、`vfs-tree-utils.ts`、`PreviewPane.tsx`、`DirectoryRuleModal.tsx` 引用；这些纯查询不走 IPC。

桌面主进程中 `VfsPathIpc.resolveChatLink` 也会按 `sessionWorkplace → projectWorkplace → globalWorkplace` 顺序调用 `vfs().read` 探测聊天链接目标；`Vfs.importZipBytes` 对应 `VfsIoPort.importZipArchive('magic')`；`VFS_ZIP_PICK`/`VFS_FILE_PICK` 仅弹系统对话框。

### 4. 两端对照与不一致

说明：下表按同一能力比较两端最终落到核心包的入口；“不一致”列只列实际看到的分工/方法差异。

| 能力 | 手机端路径 | 桌面端路径 | 是否同一核心接口 | 不一致事实 |
|---|---|---|---|---|
| 浏览目录/文件列表 | `VfsListManager.reloadRows` 有 workplace 时走 `WorkplacePort.listDir(rootPath,path)`，无 workplace 走 `VfsPort.list` + `WorkplaceOpsService` 排序 | `WorkspaceTree`/`FileReferencePicker` 走 `Workplace.buildListRows` → `WorkplaceManager.buildListRows`（`materializeLiveView` 全量行），界面自己展开树 | 两端都走核心 workplace/vfs，但方法不同 | 手机端项目工作区用 `listDir`（按目录取直接子项）；桌面端用 `buildListRows`（一次取根子树全部行，树在渲染端过滤展开）。桌面 handler 另补 `name/parentPath/relativePath` DTO 字段。 |
| 读文件 / 保存文件 | `FileEditorScreen` 经 `FilesService.sessionVfs().read/write` 最终 `VfsPort.read/write`；会话文件走 `UserVfsTurnService.save` | `PreviewPane` 发 `VFS_READ` / `VFS_WRITE` 调 `Vfs.read` / `Vfs.write`，普通路径 `VfsPort.read/write`，会话路径 `UserVfsTurnService.save` | 核心接口一致（`VfsPort.read/write`、`UserVfsTurnService.save`） | 手机端经 `VfsServiceHandle` 句柄直接包装核心 `vfs` 行；桌面经 IPC handler 包装。 |
| 新建文件 / 目录 | `VfsEntryService.createFile` 非会话 → `VfsPartsService.createEntryFile`；`createDirectory` → `VfsPartsService.createEntryDirectory`，再 `WorkplaceOpsService.setDefaultDirRule` | 新建文件 `VFS_WRITE` → `Vfs.write`（写空串）；新建目录 `VFS_MKDIR` → `Vfs.mkdir`，再单独发 `WORKPLACE_SET_DIR_RULE` | 不完全一致 | 手机端非会话新建走 `vfsParts` 的两个 entry 方法 + `setDefaultDirRule`；桌面端走 `VfsPort.write`/`mkdir` + 普通 `Workplace.setDirRule`，不是同一个方法，且桌面分两次 IPC。 |
| 删除 | `VfsEntryManager.deleteEntry` 非会话 → `vfs().delete`（`cleanupRules:true`）；会话 → `UserVfsTurnService.deleteEntryWithRulesCleanup` | `Vfs.remove` 非会话 → `VfsParts.deleteEntry`（`cleanupRules:true`）；会话 → `runtime.userVfsTurn.deleteEntryWithRulesCleanup` | 底层同一 `VfsPort.delete`，但非会话入口不同 | 手机端直取 `VfsPort.delete`；桌面端经 `VfsPartsService.deleteEntry`。会话删除两端一致。 |
| 改名 | `VfsEntryService.renameEntry` → `WorkplaceOpsService.migrateRulesForRename`（传 `workplace` 仅当 `workplaceRootPath` 存在） | `VFS_RENAME` → `Vfs.rename` → `CoreServices.get('workplaceOps').migrateRulesForRename`（始终传 `rt.workplace`，会话适配器走 `userVfsTurn.rename`） | 同一 `WorkplaceOpsService.migrateRulesForRename` | 桌面总是把 `workplace` 切片传入；手机非工作区宿主传 null。桌面未传 `isDir`（由核心用 `vfs().list(parent)` 探测）；手机从行数据传 `isDir`。 |
| 批量移动 | `VfsEntryService.moveBatch` → `WorkplaceOpsService.moveEntriesBatch`（核心一次批量编排，逐项失败汇总） | `workspace-batch-dnd.ts` 的 `moveVfsPathsToDir` 在渲染进程循环逐条发 `VFS_PATH` + `VFS_RENAME`，最终逐条 `migrateRulesForRename`；桌面未见 `moveEntriesBatch` 调用 | 不一致 | 批量移动的编排在手机端进了核心 `WorkplaceRuleOps.moveEntriesBatch`；桌面端在渲染进程循环调单条 rename，未复用核心批量编排。 |
| 文件纳入状态 | 行菜单切换 → `VfsEntryService.cycleFileInclusion` → `WorkplaceOpsService.cycleFileInclusion`（auto→show→hide 循环） | `FileInclusionModal` 选 auto/show/hide → `WORKPLACE_SET_FILE_RULE` → `Workplace.setFileRule` 直接写模式 | 同一底层 `WorkplacePort.setFileRule`，但编排不同 | 手机端用核心 `cycleFileInclusion` 循环并写规则；桌面端直接覆盖写 `setFileRule`，未见 `cycleFileInclusion`/`nextInclusionMode` 调用（桌面标签仍经 shared logic 调 `workplaceOps` 的标签方法）。 |
| 目录规则启用/编辑 | 行菜单切换 → `VfsEntryService.toggleDirRuleEnabled` → `WorkplaceOpsService.toggleDirRuleEnabled`；表单保存 → `WorkplaceHandle.setDirRule` | `DirectoryRuleModal` 读写走 `Workplace.getDirRule` / `setDirRule`；未见 `toggleDirRuleEnabled` | 读写同一 `WorkplacePort.setDirRule/getDirRule`，切换不同 | 手机端目录开关走核心 `WorkplaceRuleOps.toggleDirRuleEnabled`（带根目录锁定路径）；桌面无 toggle 方法调用，直接编辑规则表单。 |
| 规则快照刷新 | `useVfsDirNavigation` 仅在 `sessionId != null` 时调 `vfsApi.refreshRuleSnapshot`；项目工作区浏览器不传 sessionId | `Workplace.setDirRule/setFileRule` 后调 `refreshRuleSnapshotAfterRuleChange`，仅在 `rootPath` 精确等于某个会话 workplace 根时执行 | 同一 `WorkplaceOpsService.refreshRuleSnapshot` | 两端对项目工作区规则变更都不刷新会话快照；桌面在 handler 内条件刷新，手机在 hook 内条件刷新。 |
| 导入 | `VfsApi.pickImportBytes` + `importBytes(confirmed:false/true)` → `VfsIoPort.import`，支持 file/zip/character-card；单文件也走 `import` 两段式 | ZIP：`VFS_ZIP_IMPORT` → `VfsIoPort.importZipArchive(assertDepth:'magic')`；角色卡：`VfsIoPort.import({format:'character-card'})`；单文件：`VFS_BATCH_INGEST_FROM_PATHS` → `planBatchIngest` + `applyBatchIngest` | 同一 `VfsIoPort`，但使用不同成员 | 桌面 ZIP 走 `importZipArchive`、单文件走 batch plan/apply；手机统一走 `import`。桌面 ZIP 断言深度 `'magic'`；手机 `import` 内部 ZIP 断言深度未逐行核实。手机有统一 `pickImportBytes`（选择器 + 预读）；桌面分别由 main 的 dialog/文件选择完成。 |
| 导出 | `VfsApi.exportBytes`：zip 多选 → `exportZipOfPaths`；zip 单目录 → `exportZipArchive(assertDepth:'complete')`；单文件 → `export(format:'file')` | 单文件 → `VFS_FILE_EXPORT` → `VfsIoPort.planBatchExport([logicalPath])`；目录 → `VFS_ZIP_EXPORT` → `exportZipArchive(assertDepth:'magic')`；拖出 → `VFS_BATCH_EXPORT_STAGE` → `planBatchExport`（staging 落盘） | 同一 `VfsIoPort`，但成员不同 | 单文件导出手机用 `export(format:'file')`、桌面用 `planBatchExport`；ZIP 断言深度手机 `'complete'`、桌面 `'magic'`；桌面拖出另有 `planBatchExport` + staging。 |
| 文件历史 / 版本 | `FileHistoryService` → `FileHistoryRepository` → `CoreServices.get('fileHistory')` 的 `listHistory` / `restoreToVersion` | `FileHistoryIpc.list/restore` → `runtime.fileHistory().listHistory/restoreToVersion` | 同一 `VfsFileHistoryBound`（`FileHistoryView` → `FileHistory`） | 核心路径一致；差异只在手机多一层 `FileHistoryService` + `FileHistoryRepository` 薄包装，桌面由 IPC handler 直接调 runtime 入口。 |
| 展示路径 / 错误文案 / 名称校验 | 手机 `FormatError` → `vfsApi.formatErrorForUser` → `VfsPartsService`；名称校验 `vfsApi.validateEntryName` → `VfsPartsService`；标签经 `vfsApi` / `WorkplaceOpsService` | 桌面 shared logic 直接 `CoreServices.get('vfsParts')` / `CoreServices.get('workplaceOps')`，在渲染进程内翻译 | 同一核心 `VfsPartsService` / `WorkplaceOpsService` | 手机经服务行包装；桌面经 shared logic 直接取核心常驻行（无 IPC）。 |
| 路径根解析 | 手机直接 import 核心 `VfsRoots`（`WorkspaceVfsBrowser`、`FileHistoryScreen`、`useChatTabScope` 等） | 桌面渲染进程经 `VFS_RESOLVE_ROOT` / `VFS_PATH` IPC 由 main 调 `VfsRoots` / `Path` | 同一 `VfsRoots` / `Path` | 手机允许界面/服务直接引核心 `VfsRoots`（核心包 model 出口）；桌面渲染进程按约定不自拼根、经 IPC。桌面 renderer 实际只请求 `sessionWorkplace`（无 `projectWorkplace` 请求），`projects` 视图根固定为 `/`。 |

### 5. 已看到的事实问题（只列事实与位置）

1. **核心“服务端口”多处只是管理器接口的原样转出 / 薄门面。**
   - `packages/core/src/api/service/vfs/port/vfs-io.port.ts` 只是 `export type { VfsIoPort, ... } from "@/internal/domain/manager/vfs/vfs-io-port.manager.js"`，接口本体住在管理器层。
   - `packages/core/src/api/service/vfs/index.ts` 从 `@/internal/domain/manager/vfs/vfs.manager.js` 转出 `VfsPort`。
   - `packages/core/src/api/service/workplace/index.ts` 从 `@/internal/domain/manager/workplace/workplace.manager.js` 转出 `WorkplacePort`。
   - `packages/core/src/api/service/workplace/impl/workplace.service.ts` 的 `DefaultWorkplaceService` 每个方法都是一行转调 `CoreContainer.get("workplaceManager")`；`DefaultVfsIoService`（`api/service/vfs/impl/vfs-io.service.ts`）只做 format 分支；`FileHistoryView`（`api/service/vfs/impl/file-history-view.service.ts`）两个方法直接转调 `FileHistory`。

2. **同一个 workplace 能力有两个不一致的“对外接口面”。**
   - `WorkplacePort`（`internal/domain/manager/workplace/workplace.manager.ts`）有 `listDirRules`、`renderFileTree` 等 11 个方法；`DefaultWorkplaceService`（`api/service/workplace/impl/workplace.service.ts`）有意不实现它们（`core-set.port.ts` 与 `workplace.service.ts` 注释明确说明），但额外有两个不在 `WorkplacePort` 上的方法 `materializeLiveView`、`materializePersistBlock`。
   - `WorkplaceOpsService` 的端口文件存在（`api/service/workplace/port/workplace-ops.port.ts`），但 `api/service/workplace/index.ts` 没有转出 `WorkplaceOpsService` 类型；两端都通过登记表行名 `workplaceOps` 取。

3. **手机端端口文件混入其他领域 / 其他层的类型。**
   - `apps/mobile/src/lib/service/vfs/port/vfs-repository.port.ts` 同时承载：VFS 字节导入导出、规则快照刷新、纳入模式标签、下一纳入态、条目名校验、错误文案格式化；并从 `@/lib/repository/vfs-io/port/vfs-io.port` 引 `ExportBytesParams`、`PickedImportBytes`（服务端口依赖仓储端口类型），用 `ReturnType<VfsPartsService['formatErrorForUser']>` 引核心服务类型。
   - `apps/mobile/src/lib/service/vfs/port/vfs-entry.port.ts` 的 `RenameEntryParams` 等参数类型依赖 `user-vfs-turn.port.ts` 的 `ExecuteSessionUserVfsOpOptions`（会话 VFS 操作选项混进条目写服务端口）。
   - `apps/mobile/src/lib/repository/vfs/port/vfs.port.ts` 的 `VfsPort` 包含 `refreshRuleSnapshot`、`nextInclusionMode`、`cycleFileInclusion`、`toggleDirRuleEnabled`、`migrateRulesForRename`、`setDefaultDirRule`、`moveEntriesBatch` 等 workplace 规则操作；核心包已有 `WorkplaceOpsService` 做这些，但手机仓储又定义同形接口并转调。

4. **手机端服务层绕过 `lib/repository` 直接拿核心对象。**
   - `apps/mobile/src/lib/service/files/impl/files.service.ts` 的 `sessionVfs()` 直接包装 `Container.get('vfs')`（核心 `vfs` 行），`openWorkplace()` 直接包装 `Container.get('workplace')`（核心 `DefaultWorkplaceService`）；没有走 `vfsRepository` / `workplace` 仓储包装。
   - `apps/mobile/src/lib/service/vfs/impl/vfs-list.service.ts` 直接 `Container.get('vfs')`、`Container.get('workplace')` 和 `CoreServices.get('workplaceOps')`，未走 `vfsRepository` 行；而 `VfsRepositoryApi` 又经 `vfsRepository` / `vfsIoRepository` 行。
   - `apps/mobile/src/lib/service/skills/impl/skills.service.ts` 的 `vfs()` 再复制了一份 `VfsServiceHandle` 包装（与 `FilesService.sessionVfs()` 形状相同）。`VfsMoveTargetScreen.tsx` 用 `Container.get('skills').vfs()` 取 VFS 句柄，而不是 `files.sessionVfs()`。

5. **桌面端渲染进程经 shared logic 直接调用核心登记表，且与 preload 注释的分层约定不一致。**
   - `apps/desktop/shared/logic/vfs.ts` 顶部 `const VfsParts = CoreServices.get("vfsParts")`；`apps/desktop/shared/logic/workplace.ts` 顶部 `const workplaceOps = CoreServices.get("workplaceOps")`。
   - 这些文件被 `apps/desktop/renderer/App.tsx`、`features/workspace/workspace-actions.ts`、`features/workspace/vfs-tree-utils.ts`、`layout/PreviewPane.tsx`、`features/workspace/DirectoryRuleModal.tsx` 直接 import；而 `apps/desktop/src/preload/preload.ts` 注释写“Renderer must not import @novel-master/core”。在 renderer/shared 中未找到 `CoreServices.install`（实际运行时如何装配哪些核心行，没核实）。

6. **桌面端项目工作区没有独立的根解析入口。**
   - `apps/desktop/src/main/ipc/handlers/vfs-path.ts` 的 `VfsPathIpc.resolveRoot` 支持 `scope: "projectWorkplace"`，但 `apps/desktop/renderer` 中没有任何 `scope: "projectWorkplace"` 调用（grep 只看到 `sessionWorkplace` 与 `skills`）。
   - `apps/desktop/renderer/providers/ShellNavProvider.tsx` 在 `viewId === "projects"` 时把 `workspaceRoot` 设为 `"/"`（全库树根），`WorkspaceTree` 用 `ipcWorkplaceBuildListRows({rootPath: "/"})`；项目工作区在桌面端通过全库树浏览而不是按 `projectWorkplace(projectId)` 隔离的面板；`VfsPathIpc.resolveChatLink` 是唯一在 main 内用到 `VfsRoots.projectWorkplace` 的路径探测。

7. **两端项目工作区导入导出走的 `VfsIoPort` 成员不同。**
   - 桌面：`apps/desktop/src/main/ipc/handlers/vfs.ts` 的 `Vfs.importZip` / `Vfs.importZipBytes` 调 `importZipArchive(..., assertDepth: "magic")`；`Vfs.fileExport` 调 `planBatchExport`；单文件/拖入导入走 `planBatchIngest` + `applyBatchIngest` / `applyBatchIngestWithWriter`。
   - 手机：`apps/mobile/src/lib/repository/vfs-io/impl/vfs-io.repository.ts` 的 `importBytes` 调 `VfsIoPort.import`（所有 format），`exportBytes` 单文件调 `VfsIoPort.export`，zip 目录调 `exportZipArchive(..., assertDepth: "complete")`，多选调 `exportZipOfPaths`。
   - `VfsIoPort` 注释本身也写明 `assertDepth` 两端差异（desktop `'magic'` / mobile `'complete'`）。

8. **批量移动、新建条目、删除的非会话入口两端不统一。**
   - 手机 `apps/mobile/src/lib/service/vfs/impl/vfs-entry.service.ts`：删除走 `vfsRepository.deleteEntry`（内部直接 `CoreServices.get('vfs')().delete`），新建走 `vfsParts`，批量移动走 `WorkplaceOpsService.moveEntriesBatch`。
   - 桌面 `apps/desktop/renderer/features/workspace/workspace-batch-dnd.ts` 的 `moveVfsPathsToDir` 逐条 `ipcVfsRename`（没有 `moveEntriesBatch`）；`apps/desktop/src/main/ipc/handlers/vfs.ts` 的删除非会话走 `VfsParts.deleteEntry`，新建文件/目录走 `Vfs.write` / `Vfs.mkdir`。
   - 桌面 `Vfs.rename` 总是把 `workplace: rt.workplace` 传入 `migrateRulesForRename`；手机 `VfsEntryService.renameEntry` 仅当 `workplaceRootPath` 存在时才传 `workplace` 切片。

9. **文件纳入 / 目录规则切换的编排两端不同。**
   - 手机 `useVfsEntryActions.ts` 用 `cycleFileInclusion`、`toggleDirRuleEnabled`（`WorkplaceOpsService`），目录开关有根目录锁路径。
   - 桌面 `FileInclusionModal` 保存直接发 `WORKPLACE_SET_FILE_RULE`（`setFileRule`），`DirectoryRuleModal` 直接发 `WORKPLACE_SET_DIR_RULE`（`setDirRule`）；桌面 renderer/main 未见 `cycleFileInclusion` / `toggleDirRuleEnabled` / `setDefaultDirRule` / `moveEntriesBatch` 调用（grep `workplaceOps` 只剩 `refreshRuleSnapshot` 与 `migrateRulesForRename` 两处）。

10. **规则快照刷新对项目工作区实际不生效（两端都只对会话工作区根刷新）。**
    - 桌面 `apps/desktop/src/main/ipc/handlers/workplace.ts` 的 `refreshRuleSnapshotAfterRuleChange` 先判 `VfsRoots.sessionContextOfPath(rootPath)` 且 `rootPath === VfsRoots.sessionWorkplace(...)`，不满足直接 return。
    - 手机 `apps/mobile/src/lib/hooks/vfs/useVfsDirNavigation.ts` 的 `refreshSnapshotQuiet` 要求 `sessionId != null`；项目工作区浏览器 `WorkspaceVfsBrowser.tsx` 的 `useVfsFileManager` 不传 `sessionId`，因此项目工作区规则改动不触发 `refreshRuleSnapshot`。

11. **类型 / 类命名在多层重复且容易混淆。**
    - 核心管理器层有 `VfsPort`（`internal/domain/manager/vfs/vfs.manager.ts`），手机仓储层又有同名 `VfsPort`（`apps/mobile/src/lib/repository/vfs/port/vfs.port.ts`），且后者成员是 `deleteEntry`、规则操作等非同名能力。
    - 手机服务端口有 `VfsRepositoryService`（`lib/service/vfs/port/vfs-repository.port.ts`），实现叫 `VfsRepositoryApi`（`lib/service/vfs/impl/vfs-repository.service.ts`），容器行名 `vfsApi`；手机仓储实现又叫 `VfsRepository`（`lib/repository/vfs/impl/vfs.repository.ts`），容器行名 `vfsRepository`；“service / repository / api”三个词交叉。
    - `WorkplaceRuleOps` 端口 `WorkplaceRuleOpsSlice` 在手机仓储端口 `vfs.port.ts` 又本地定义了一份（`Pick<DefaultWorkplaceService, 'setDirRule' | 'setFileRule' | 'renameRules'>`），并复制了 `MigrateRulesForRenameParams`、`MoveEntriesBatchParams`、`MoveEntriesBatchReport`、`BatchMoveFailure` 等形状；与核心端口同名类型是两份声明。

---

user:
核心包、手机端、桌面端三步都做完后，负责人逐条点评：手机端文件树服务上为什么有 buildListRows / listDir / refreshRuleSnapshot / nextInclusionMode / 两个标签 / 两个排序；批量移动为什么不走会话通道；ls 返回的内容有元信息，应用端不能自己算吗；并要求以后并发开发按 nm-parallel-dev 来，可以适当分批提交。

assistant:
负责人说得对，我逐条认了并改成下面这样：
- 无状态的纯计算属于 `api/common`，应用端直接从核心包公共入口导入，不经过任何服务，也不破坏「界面不直接取核心包服务」的规矩。工作区评估本身就是纯计算：输入是 `tree` 拿到的根下全部条目元信息（带规则）加编译好的智能排序规则，输出是每个条目的显示状态、规则状态和排好的顺序；取某目录直接子项、平铺列表行是对结果的纯推导。落地为 `WorkplaceEval`（evaluate / compileSmartSortRules / listDir / buildListRows / nextInclusionMode / sortDirPaths / sortFilesForDir）与 `WorkplaceLabels`。页面显示由应用端自己算，只有组装提示词由核心包服务读库后调同一个纯函数。
- 工作区服务端口收成四个读库查询（evaluateRuleView / materializeLiveView / materializePersistBlock / renderFileTree）。
- 会话级规则快照（`rule_snapshot` 域、`RuleSnapshotCodec`、`refreshRuleSnapshot`）整个删除：规则只在条目上，组装提示词每轮直接评估，和首次加载同一条路；应用改完规则不再需要刷新缓存。
- 批量移动接进文件工具（`{action:"mv", paths, to}`）和会话通道（`moveBatch(sessionId, paths, targetDir)`），一轮操作、一个工具调用、一个事务；会话通道里「删完补规则清理」的残留一并删除。
- 手机端临时的 `api/workplace/workplace.service.ts` 删除。
我派任务时犯的错：一个子代理攥四件事、直接在主工作区派、没有巡检，跑了一个多小时被负责人指出。之后两端按 nm-parallel-dev 走工作流：四条线（手机端文件列表页、手机端条目操作与批量移动、桌面端工作区处理器、桌面端文件树处理器）文件互不重叠同时开，交卷后统一跑三端类型检查和两个门禁，没过的按端各派修复者。

---

user:
我现在准备重写导入导出了。放错位置的先调整；解释 vfs-zip-io.manager.ts 几个方法干什么、依赖什么仓储，testHook 是什么。随后逐条点评：export 转发没有意义；导出按路径查内容是一条 SQL 的事；VfsZipBuild 应是通用 zip 工具；清缓存和导入不能混在一起，应该是两个管理器由服务组合；规则已并在条目上不该再补规则；写入必须批量不该有「优先快速路径」；归档检查是什么；testHook 应该删除。

assistant:
- 放错位置的两个类挪到 internal/domain/manager/chat/：修正文件头的那个属于会话通道的失败补偿（我上次说属于消息回滚链，说错了），改名 mutating-path-heads.manager.ts；清缓存的那个清的是文件缓存、接口提示词占用、工具调用次数三样，和会话通道只清文件缓存的方法不重复。
- vfs-zip-io 的五个方法：export 转发、exportZipOfPaths 真正的导出、import 真正的导入、exportZipArchive / importZipArchive 带归档检查再起文件名。testHook 是只给测试用的故障注入开关，生产从不登记，7 个测试文件在用。
- 我认下全部点评：zip 零件去掉 Vfs 前缀成为通用工具；导出用条目表连接正文表的一条查询；导入管理器和导出管理器各一个，服务层组合并在成功后清会话缓存；补规则、快慢路径、自适应分片、失败补偿全部删除；归档检查并进 zip 解析并取消两个档位；测试钩子连同它的抛错分支删除；正文类改名仓储。
user: 一个事务，另外 push 下，开工。
assistant: 推送了 29 个提交。导入导出重写按一个事务开工：先写一页纸方案和名字表，再用工作流分三波并发——核心包底座（通用 zip、正文仓储改名与批量读写、会话通道批量写入）、核心包重写（导入管理器、导出管理器、服务与类型）、两端跟上（桌面端两条线、手机端两条线），最后统一检查核心包构建、两端类型检查和两个门禁。工作流运行号 dwfrun-3e0e6f6a。整个导入一个事务；会话子树内导入走会话通道的 writeBatch，一轮操作记进会话。

## user

（2026-12-20，指着 `smart-sort-rule.manager.ts`）「我理解我们 vfs 完全重构后，rule 直接就在 ls/tree 等返回了，完全不需要一个 rulemanager 吧？写入也有 meta manager，既然这样智能排序应该只有排序计算组件给 UI 使用？感觉这个 manager 整体应该删除？」

## assistant

- 只做了调查、没改代码。先分清两张表：`workplace_dir_rule` 是目录规则（文件树裁剪），它确实随文件树接口返回、由工作区管理器写；`smart_sort_rule` 是智能排序规则，是设置页里用户自己写的正则规则，独立一张表，和目录规则不是一回事。
- `SmartSortRuleManager` 管的是智能排序规则表：增删改、启停、调序与整表重排、恢复默认、YAML 导入导出。调用方两个：设置页的 `SmartSortRuleService`（两端都在用），以及 `WorkplaceManager` 算文件树视图时读规则来编译。所以它不是只剩一个排序计算组件，删不掉整张。
- 能瘦的部分：`matchPattern` 是对 `SmartSortPatternScanner` 的单行转手；`listCompiledRules` 只是「读表 + 编译」；`exportYaml` / `importYaml` 是薄壳；`updateRule` 在管理器里做「不传保持」的补丁合并；两个 private 方法、英文注释和英文报错、按类取仓储的旧写法，都是旧风格。等负责人定要不要按新仓储风格重写一轮。

## user

「我知道你意思了，如果是智能排序规则本身的增删改查，需要这么复杂冗余的代码吗？我理解按照 queryByParam、updateByParam 的思路重写应该非常简单？」「给我 manager 的 schema，我看看你的设计」。

## assistant

- 给出了设计稿（未实现）：仓储五个通用方法（`queryByParams`、`insert`、`insertBatch`、`updateByParams`、`updateSortOrders`、`deleteByParams`、`maxSortOrder`），管理器十个方法（`queryByParams`、`insert`、`updateByParams`、`deleteByParams`、`setEnabledByParams`、`moveById`、`reorderByIds`、`importRules`、`resetBuiltin`），`matchPattern`、YAML 导入导出、编译三样移出管理器。估管理器从四百多行降到一百五十行左右。
- 与 MCP 去镜像那波都要碰核心包的行登记和架构守卫清单，建议等 MCP 那波回来再派。等负责人看设计稿。

## user

「`moveById` 感觉没必要返回列表，这不算原子操作，移动成功后 app 端自己选择重查询更好。」「`reorderByIds(orderedIds)` 是干嘛的？没看懂。」「`resetBuiltin()` 这又干嘛的？」

## assistant

- 认了：写方法只报成没成（或改了几行），不回读列表，界面成功后自己重查。
- 解释了两个方法：`reorderByIds` 是桌面设置页拖拽整表排序（把整份新顺序一次交上来）；`resetBuiltin` 是设置页的「恢复默认」按钮，只把内置的几条规则换回出厂内容，用户自己写的规则不动。

## user

「`moveById` 和 `reorderByIds` 有必要两个接口吗？都是返回完整 id 顺序不就行了？纯冗余吧？」

## assistant

- 认了：只留一个。上下移、置顶置底由界面在已有的列表上算出新顺序，和拖拽一样交整份编号名单；`moveById` 和 `SmartSortRuleMoveTarget` 类型删除，手机端原来调的 `moveRule` 改成算顺序后调同一个方法。

## user

（2026-12-20，指着智能排序的 `ruleId = \`rule-${Date.now()...}-${Math.random()...}\``）「这个什么鬼？db id 用自增主键不就好了，这是搞毛呢？」

## assistant

- 只调查、没改代码。现状：`smart_sort_rule` 的主键是 `rule_id TEXT`；仓里文本主键的惯例是 `Random.uuid()`（项目、服务商、模型、消息都这样），只有三张表用 `INTEGER PRIMARY KEY AUTOINCREMENT`。
- 这个编号还有三个牵连：内置规则靠 `builtin-` 前缀识别（`isBuiltinId`）、启动时按固定编号种入；YAML 导出导入带着规则编号、导入时查重。
- 判断：这行拼接确实该换。两条路：A 改自增整数主键——语义最干净，但要重建表（主键类型变更）、内置规则改成单独的标记列或保留的固定编号、导入导出不再带编号；B 保持文本主键、换成 `Random.uuid()`——改一行，零迁移。等负责人定。

## user

「迁移，还有 `SmartSortRuleSchema.parseUpdateInput({...})` 这又是什么玩意？又不是 json 串搞什么解析？不就是一个 class 构造函数吗？」

## assistant

- 解释：那行是把已带类型的对象重新过一遍 zod，类型本来就从同一份定义推出，多做的只有非空、flags 字符、默认值三样。
- 负责人定了：智能排序规则主键改自增整数并做迁移；去掉对类型化输入的 zod 解析，`SmartSortRule` 改成只有构造的类。
- 派了后台子代理（与 MCP 的工具清单落库改造并行，注意行登记文件的并发）：主键 `id INTEGER PRIMARY KEY AUTOINCREMENT`，新增 `builtin` 标记列取代 `builtin-` 前缀，内置规则用固定整数编号种入；迁移把旧数据搬过去（内置按固定编号、其余按排序号依次自增），建表版本 29→30；YAML 导出导入不再带编号；`parseCreateInput` / `parseUpdateInput` 与 zod 定义删除，非空与 flags 检查并入草稿校验；两端调用点跟随。只写源码，测试欠着。

## user

（指着 `updateByParams` 里先查再校验那段）「这又是啥？草稿验证又是干嘛的？updateByParams 不是根据 id 更新吗？如果 id 不存在不就更新错误吗？为什么要 query 一次？」

## assistant

- 解释：草稿验证是保存前检查规则写得对不对（正则能否编译、flags 合法、捕获方式与捕获组相配）；先查一次只是为了把「只传了正则」和旧的 flags 拼起来一起验证；编号不存在时现在不报错、返回 0。
- 负责人问到了点子上，已给后台子代理追加口径：更新规则内容必须交完整字段（名字、正则、flags、捕获方式），直接按传入内容校验、不读旧行；`updateByParams` / `setEnabledByParams` / `deleteByParams` 改动行数为零就报 `SMART_SORT_RULE_NOT_FOUND`，返回类型改为 `Result<void>`，两端调用点跟随。

## user

（指着 `deleteByParams` 里合并 `ruleId` / `ruleIds` 的那一行）「这又是啥？为啥取个 rulesId 这么费劲？」

## assistant

- 认了：是我把删除参数设计成 `ruleId` 和 `ruleIds` 两个字段且可同时传（照 MCP 的样板），管理器才需要合并去重。
- 已给后台子代理追加口径：`SmartSortRuleDeleteParams` 只留 `ids: readonly number[]`，空数组不发语句，仓储与两端调用点跟随。
- MCP 的 `McpDeleteParams`、`McpQueryParams` 是同一个毛病，已向负责人提出要不要一起收，等答复。

## user

「`queryByParams()` 这怎么还能空查呢？不应该单独的 queryAll 吗？」「这个事务又是干嘛？就一条语句」（`reorderByIds`）。

## assistant

- 解释：仓储规矩是条件全可选、不给条件即查全部，所以出现了不带参数的调用；事务只包一条语句，留着是因为仓储那条语句没自己处理失败。
- 已追加口径：`reorderByIds` 去事务，`updateSortOrders` 自己返回 Result，管理器里凡事务只含一条语句的一律去事务；`queryByParams` 的参数改为必填，查全部明写 `queryByParams({})`，不另起 `queryAll`（单行转手）。已告知负责人若更想要 `queryAll` 这个名字可以换。

## user

「importRules 这里也是，由于 id 不是自增 id，搞得导入麻烦又冗余」。

## assistant

- 认了：编号是客户端生成的字符串时，导入要查清单编号重复、进事务先读现有编号再删。
- 已追加口径：YAML 清单只含用户规则、不带编号；导入 = 事务外逐条草稿校验 → 事务里删掉全部用户规则 → 按清单顺序整批插入，编号由数据库发；查询与删除条件各加一个可选的 `builtin` 条件。
- 代负责人做的一个产品选择（已告知，可改）：导出只导用户规则，导入只替换用户规则，内置规则不动。原行为是整表替换、连内置一起换。

## user

「resetDefaults 这里也是，直接清空表然后 batch insert 就完事了，这里啰嗦的不知道在干嘛」。

## assistant

- 已追加口径：`resetDefaults` 事务里只做两步——删掉全部内置行、整批插回出厂内置规则；不读表、不整表重排序号。
- 待负责人确认的一点：原话「清空表」若指整张表，会连用户自己写的规则一起删；我先按「只清内置行」让子代理实现，已向负责人说明，若确认要整表清空再改一个条件。

## user

「恢复默认这个功能的指向是谁？是全体 rules 吗？那就应该清空。如果是单个内置规则，那当前代码也不对。」

## assistant

- 核实：两端「恢复默认」都在规则列表顶部菜单、带确认框、不带规则编号 → 指向全体规则。
- 已改口径：`resetDefaults` = 事务里无条件清空整张表 → 整批插入出厂内置规则；仓储加独立的 `deleteAll`；两端确认框文案要写明会删除全部现有规则（含用户自建的）。

## user

（后台子代理「智能排序规则改自增主键」完成的系统通知，不是用户输入。）

## assistant

- 核对结果：主键 `id INTEGER PRIMARY KEY AUTOINCREMENT` 加 `builtin` 列；迁移 `smart-sort-rule-autoincrement-v1`（旧内置映射固定编号 1..7、其余按排序号从 8 起、幂等）；建表版本 29→30；`SmartSortRule` 改为只有构造的类，zod 解析删除；两端切到数字编号与 `builtin` 标记；恢复默认文案改为「清空全部规则（含用户自建规则）」。
- 子代理动过三个门禁基线文件（`tmp-rule-baseline.json` 等）：我核过，只是跟着改名 / 改行的文件更新键名与行号，没有藏新站点。
- 我又收了三处「先查再写」：`insert` 的末尾排序号改由 INSERT 语句里 `(SELECT COALESCE(MAX(sort_order), 0) + 1 ...)` 自己算，删掉 `maxSortOrder`；`reorderByIds` 不再先读整表校验覆盖，直接一条语句写序号；管理器的 `deleteByParams` 参数收成只有 `ids`，导入用的「删全部用户规则」下沉为仓储层条件（`SmartSortRuleDeleteWhere`）。
- 保留的一处先查再写：删除前读一次是为了认出内置规则并拒绝删除；不读就只能把「内置」和「不存在」混成一个错误码，留给负责人定。
- 验证：核心包类型检查与构建通过，`check:tmp-rule` / `check:branch` / `check:namespace` 通过，`check:iife` 仍是 6 处存量；桌面 9 处、手机 0 处非 MCP 的类型错误。
- 两个核心波次都收工后，派了桌面与移动两个子代理并行跟进 MCP 的两端调用点。

## user

「importRules 感觉没必要，没有需要导入的场合，而且现在也没有导出，做导入干嘛。」

## assistant

- 认了：导入导出是照别的域的样子带上的，没有真实使用场合。说明导出其实存在（服务层 `exportYaml`），只有导出没有导入等于半截功能，所以一对一起删。
- 派了后台子代理：删除核心包 `importRules`、`importYaml` / `exportYaml`、`SmartSortRuleIo` 及专属类型 / 错误码；两端菜单项、IPC 通道、处理器、手机端文件选择与分享辅助、专属文案 key 一并清理；仓储里只为导入存在的 `builtin` 删除条件回退（`insertBatch` 仍被恢复默认使用则保留）。只写源码，测试欠着。

## user

（后台子代理「删除智能排序导入导出」完成的系统通知，不是用户输入。）

## assistant

- 核对结果：改 29 个文件。核心包 `importRules`、`importYaml` / `exportYaml`、`SmartSortRuleIo` 与专属类型删除；两端菜单项、通道、处理器、手机端选文件与分享辅助、专属文案清理；仓储里只为导入存在的 `builtin` 删除条件回退，`SmartSortRuleDeleteWhere` 合并回 `SmartSortRuleDeleteParams`（只有 `ids`）。
- 现在管理器只剩七个方法：`queryByParams / insert / updateByParams / deleteByParams / setEnabledByParams / reorderByIds / resetDefaults`；仓储端口同样七个。全仓生产源码里剩下的导入导出字样都属于智能体域，没动。
- 我顺手把文件头注释里过期的「整表重排」改成「调序」。
