---
date: 2026-12-02
---

# mobile VFS 文件管理器重构 技术规格（SPEC）

需求来源：`docs/Iterations/mobile-refactor-vfs-manager/prd.md`（R1–R7，验收 A1–A17）。前置：`docs/Iterations/mobile-refactor-chat-sessions/spec.md`（文件浏览器已下沉到 `lib/` + `ui/vfs-file-manager/`）。

## 设计目标

1. 项目工作区的界面与交互和会话列表同构：卡片基座、批量头部、标签行按钮随标签变化。
2. 列目录一次 core 调用拿齐；导入导出一个 core 接口按格式分支；删除与规则清理同事务。
3. 本轮碰到的文件按 nm-rn-style §6 的依赖方向落位、按 nm-code-style §9 定形态；跨功能共用的控制器 hook 与类型留在 `lib/`，不为迁移而违反分层。

## 总体方案

### A. core：`WorkplaceService.listDir`

新端口方法，返回某目录的直接子项，顺序即排序结果：

```ts
type WorkplaceDirEntry =
    | {kind: 'file'; path: string; mtimeMs: number; inclusionMode: InclusionMode; displayState: DisplayState}
    | {kind: 'dir'; path: string; mtimeMs: number; rule: WorkplaceDirRule | undefined; fileCount: number};
listDir(dir: string): Promise<Result<WorkplaceDirEntry[], AppError>>
```

- 实现走既有 `evaluateCachedView`（`impl/workplace.service.ts:206-250`），零新增 SQL：按 `ParentDir.orNull(row.path) === dir` 逐行过滤保序（DFS 的直接子项不连续，不能截连续段）；`mtimeMs` 取缓存 `value.ctx.mtimeByPath / dirMtimeByPath`，缺失为 0；`fileCount` = 该目录直子文件数。
- **口径**：目录只返回有真实目录行的（mobile 现行孤儿过滤语义，`vfs-file.manager.ts:187-188`），需把真实目录路径集（`workplace.service.ts:277-283` 的局部变量）补进缓存上下文；文件行只来自 live 文件，有规则行但没有文件的幽灵路径不产生行。
- **边界**：`dir` 不是目录行且不是根 → `VFS_NOT_FOUND`；`dir` 指向文件 → `VFS_NOT_A_DIRECTORY`；根目录 `/` 永远合法。
- `rule` 无规则行时返回 `undefined`，消费侧按 `DEFAULT_WORKPLACE_DIR_RULE` 处理。
- `buildListRows` 原样保留（桌面端整树、CLI、目录选择器仍用全量）。

mobile 侧 `reloadRows` 从「`VfsRepository.list` + `buildListRows` + `getDirRule` 三并发 + 建 Map 过滤排序」变成一次 `workplace.listDir(path)`；`lib/vfs/vfs-direct-children-order.ts`、`VfsRowMapper.countFilesInDir`、`remapDirectChildRows`、`fetchWorktreeRows` 与 `metaByPath/childPaths` 构建段整体删除。纳入状态切换（`cycleFileInclusion`）、目录规则保存后不再局部重映射，直接再调一次 `listDir`。面包屑 label：逻辑 scope 下列表不再调 `vfs.list`，label 用路径末段；没有 workplace 的两类宿主（全库模板页的物理树、技能详情页的 meta 域逻辑 VFS）仍走 `vfs.list`，`labelByPath` 聚合保留给这条分支；这条分支的排序也保持原样——`VfsDirectChildrenOrder` 只删 worktree 行对齐那一段，保留「无 worktree 行时按 `WorkplaceEval.sortDirPaths / sortFilesForDir` 客户端排序」的 orphan 段。

### B. core：`VfsIoService`

新 port + 实现，按 format 分支；三个旧服务的实现文件保留为内部协作对象，旧 port 文件删除、三个旧工厂方法删除（硬切；CLI 不处理）。**批量协议（plan / apply / writer / batch export）作为新 port 的成员保留**，桌面端的批量导入、单文件另存、拖拽导出 staging 三条链路继续用它，对外行为不变。

```ts
type VfsImportFormat = 'zip' | 'file' | 'character-card';
type VfsImportRequest = {format: VfsImportFormat; targetDir: string; bytes: Uint8Array; fileName: string; overwriteConfirmed: boolean};
type VfsImportOutcome = {kind: 'done'; written: number; skipped: number} | {kind: 'needs-confirm'; conflicts: string[]; unit: 'subtree' | 'file'};
type VfsExportRequest = {format: 'zip' | 'file'; path: string};
type VfsIoService = {
    import(scope: VfsScope, req: VfsImportRequest): Promise<Result<VfsImportOutcome, AppError>>;
    export(scope: VfsScope, req: VfsExportRequest): Promise<Result<Uint8Array, AppError>>;
    // 以下从 VfsBatchIoService 原样迁入，签名不变
    planBatchIngest(...): Promise<Result<BatchIngestPlan, AppError>>;
    applyBatchIngest(...): Promise<Result<BatchApplyReport, AppError>>;
    applyBatchIngestWithWriter(...): Promise<Result<BatchApplyReport, AppError>>;
    planBatchExport(...): Promise<Result<BatchExportPlan, AppError>>;
}
```

- 确认不再用闭包、也不解析字节：zip / 角色卡首次调用（`overwriteConfirmed: false`）**无条件**返回 `needs-confirm{unit:'subtree', conflicts: []}`（此时字节尚未解析，连损坏字节也一样先返回待确认），与现行「导入前必确认」语义一致；单文件首次调用走 `planBatchIngest`，有同名冲突返回 `needs-confirm{unit:'file', conflicts:[路径…]}`，无冲突直接写入。调用方确认后带 `overwriteConfirmed: true` 用同一份字节再调一次。首调即 `overwriteConfirmed: true` 直接写入。
- 解析前能判的体积闸（角色卡 48MB 原始输入）先于 needs-confirm 返回；需要解析才能判的闸（ZIP 解压后总量 32MB / 5000 条）在确认后的那次调用返回。
- 三种格式的上限、校验器、错误码、i18n descriptor 全部原样保留在各自分支，不合并校验器。单文件导入保留「非 UTF-8 跳过」，`skipped` 为计数；底层 `BatchApplyReport.failed` 非空时返回 `Result.err`（沿用现有 partial 失败口径），不映射成 `done`。
- 工厂：`VfsServiceFactory.createIo(conn, options?: {testHook?: VfsIoTestHook})`，`VfsIoTestHook` 合并原三组 hook 的形状；删 `createZipIo / createBatchIo / createCharacterCardImport`。
- 导出面：`public/vfs.ts` 导出 `VfsIoService` 与上述类型，撤三个旧 service 类型；`BatchIngestPlan / BatchApplyReport / BatchIngestWriter / BatchIngestRawEntry / BatchExportPlan` 等数据类型迁到 `vfs-io.port.ts` 并保持导出。allowlist 快照只收运行时命名导出，类型导出不进快照；`VfsIoService` 是纯类型、`VfsServiceFactory` 删方法不减顶层名，预期快照无变化、无需同步。旧 option 类型 `VfsZipImportOptions / ZipPathOptions / CharacterCardImportOptions / CreateCharacterCardImportServiceOptions` 随旧 port 删除不迁，mobile 侧对前三者的消费随 Step 12 收敛一并消除。

### C. core：规则接口改名 + 删除同事务

- `WorkplaceService.deleteRulesUnderLogicalPrefix(prefix)` → `deleteRules(prefix)`；`renameRulesUnderLogicalPrefix(old, new)` → `renameRules(from, to)`。domain repo port、sqlite 实现、service port、service impl、mapper xml 与 generated 同步改名。
- 现状：repo 的 `deleteRulesUnderLogicalPrefix` 两条 DELETE 直接跑在 `this.conn` 上、无事务（`sqlite-workplace.repository.ts:179-188`）；自开事务的是 `renameRulesUnderLogicalPrefix`（:202）。本轮不改 repo 签名：`deleteRules` 仍用构造时传入的连接执行，删目录时用 `new SqliteWorkplaceRepository(tx)` 实例即可落进外层事务（zip 导入段 R 已有同款先例）。`renameRules` 的内层事务不动。TDBC 事务不可嵌套，不能依赖 `runInTransactionOrConn` 对 `NESTED_TRANSACTION` 的降级。
- `VfsService.delete(path, {recursive, ruleScope?})`：带 `ruleScope: WorkplaceScope` 时，`RevisionAwareVfsService.delete` 在事务回调**开头**执行 `new SqliteWorkplaceRepository(tx).deleteRules(WorkplaceScope.key(ruleScope), path)`——key 必须取自 `ruleScope`，**不能**用事务回调里 VFS 的 scopeKey（session 域两套 key 不同：VFS 是 `session:{pid}:{sid}`，规则表是 `session:{sessionId}`，用错会静默清不到规则），再走原删除流程——放在开头是为了让「路径不存在 + recursive」的早退分支（`revision-aware-vfs.service.ts:116-122`）也清掉幽灵规则。规则清理失败整个事务回滚，错误经既有边界 catch 收进 `Result.err`。`ruleScope` 与 `VfsService` 自身 scope 不一致时不校验（规则按 scopeKey 写，不一致只会清不到规则，调用方装配时保证一致）。
- 目录重命名：`renameRules` 调用方改为检查 Result 并把失败报给用户，但**不**并入 VFS 改名事务（项目域改名走 `VfsMove.move` 域函数，不经 `VfsService`，本轮不扩）。
- 会话域（userVfsTurn）删除：写入通道不同，规则清理仍在删除后执行，但改为检查 Result、失败提示。mobile 与桌面端两条链都按此处理。

### D. mobile：目录落位与对象化

原则：被 `features/chat`、`ui/`、`lib/`、老 screens 四处消费的控制器 hook 及其类型是跨功能基础设施，按 nm-rn-style §6「要共用就提升到 ui/ 或 lib/」留在 `lib/`；`features/files/` 只收只被本功能内部使用的东西。

```text
apps/mobile/src/
├── ui/
│   ├── list-card/ListCard.tsx                 从 SessionRow 抽出的卡片基座（图标块/标题/副标题/徽标/行尾槽；选中只换描边色）
│   ├── sheet/BottomSheetMenu.tsx              ← components/sheet/BottomSheetMenu.tsx（10 处生产消费 + 测试改 import）
│   ├── vfs-file-manager/DirectoryRuleSheet.tsx ← components/sheet/DirectoryRuleSheet.tsx（唯一消费方 VfsFileManager）
│   ├── dialog/ModalShell.tsx  PickerListModal.tsx  AppModal.tsx   ← components/ui/（本轮迁入 ui/ 的组件依赖它们；消费点以 tsc 红点为准全部改 import）
│   ├── vfs-file-manager/
│   │   ├── VfsFileManager.tsx                 纯组件：导航条 + 动作按钮（可由宿主接管）+ 批量条 + 进行中横幅 + 列表；styles.ts 并入后删除
│   │   ├── VfsRow.tsx                         文件/目录卡片行（ListCard + 徽标 + 行尾槽：⋯ 或勾选框）
│   │   ├── VfsIcons.tsx                       ← components/icons/TabIcons.tsx 的 ParentDir / SyncPull / SyncPush
│   │   ├── VfsTransferBanner.tsx              「正在导入… / 正在导出…」横幅
│   │   ├── VfsPromptModal.tsx  VfsMoveDirPicker.tsx  TemplateSyncButton.tsx  dir-rule-form.ts   原地
├── lib/
│   ├── io/  rn-file-io.ts ← services/；document-io.ts ← services/（并入 document-pick 与两个 *-document-pick 的 MIME 表）
│   ├── hooks/  useDismissOverlaysOnBlur.ts ← hooks/；use-batch-selection.ts 原地（删老转出口 hooks/useBatchSelection.ts）
│   ├── vfs-file-manager/                     控制器模块（跨功能共享，留 lib）
│   │   ├── types.ts                          VfsFileManagerHandle / Controller / MenuModel / 行模型
│   │   ├── useVfsFileManager.ts              编排壳
│   │   ├── useVfsDirNavigation.ts  useVfsEntryActions.ts  useVfsTransfer.ts  useVfsTemplateSync.ts  use-vfs-batch.ts
│   ├── manager/  vfs-list.manager.ts ← vfs-file.manager.ts 的列表装配部分；vfs-entry.manager.ts ← 同文件的条目写操作（含 userVfsTurn 分支）；vfs-import-copy.ts ← 同文件的 4 个导入文案函数（namespace VfsImportCopy）；user-vfs-turn.manager.ts 原地
│   ├── repository/  vfs.repository.ts（瘦身后）；vfs-io.repository.ts（Step 12 收成 VfsIoRepository）
│   └── vfs/  vfs-row-mapper.ts（文案/徽标映射 + `isDirectChild`，后者被 FileReferencePicker 消费，保留）；vfs-move-path.ts 原地；vfs-direct-children-order.ts 只留 orphan 排序段
└── features/files/
    └── service/  files.service.ts（功能出口，承接对话页需要的动作）
```

- `components/chat/FileReferencePicker.tsx` 与 `ui/vfs-file-manager/VfsMoveDirPicker.tsx` **本轮不迁**：前者是 chat 域组件、三个消费者两个在 chat；后者是 ui/ 对老目录的既有豁免。两者登记为过渡债务，留到 chat 页重构轮。`features/files/` 本轮不新增 components 与 hooks。
- `lib/io/document-io.ts` 并入 `document-pick` 后依赖 `services/app-toast`（老目录）：`app-toast` 本轮一并迁 `lib/toast/app-toast.ts`。
- `components/chat/composer-at-path.ts` 不动（本轮没有文件迁入 features/ 后依赖它）。

形态判定（nm-code-style §9.3）：

| 模块 | 判定 | 形态 |
|---|---|---|
| `vfs-file.manager.ts` 的 namespace `VfsFileManager`（与 UI 组件同名，hook 里被迫别名 `VfsFileManagerManager`） | 名字撞车、角色说不清 | 拆：列表装配 → `VfsListManager`（R4 后只剩 reload）；条目写操作与目录规则操作（`cycleFileInclusion`、`toggleDirRuleEnabled`，含 userVfsTurn 分支，依赖 `UserVfsTurnManager`，必须留在 manager 层）→ `VfsEntryManager`；单行转手 `remapPathUnderDir` 删除（调用方直呼 `Path.remapUnderDir`）；4 个导入文案函数 → `lib/manager/vfs-import-copy.ts` 的 `VfsImportCopy` namespace |
| `VfsRepository` 17 个函数里 13 个 1:1 转发（list / rename / readSaveBaseline / buildListRows / getDirRule / setDirRule / setFileRule / deleteRules / renameRules / scopeRootPath / pullSessionTemplate / pushSessionTemplate / listCompiledRules） | PASS_THROUGH | 删 13 个转发，调用方直接用 core 服务对象（`scopeRootPath` 直呼 `WorkplaceScope.rootLogicalPath`）；留 4 个有加工的：`deleteEntry`（传 ruleScope）、`createFile` / `createDirectory`（core 的 `VfsEntryOps` 失败靠 throw；现状 repo 层没 catch、异常直接上飞，Step 7 补 catch → `Result.err`，成为真正的边界）、`refreshRuleSnapshot`（参数聚合） |
| `vfs-io.repository.ts` 三门面 | 无状态多函数 | Step 12 收成单 namespace `VfsIoRepository{importBytes, exportBytes, pickImportBytes}`，参数收 `io: VfsIoService` + `DocumentIo`；`pickImportBytes(format)` 承接技能包导入预检（现 `files.service.pickBytes`：选文件 + 拷缓存 + 读字节 + 归档检查），角色卡文件名校验 `assertFileName` 并进 `lib/io/document-io.ts` |
| `VfsDirectChildrenOrder` | 单函数 namespace | 删 worktree 行对齐段；orphan 排序段改名 `sortOrphanEntries` 留给无 workplace 宿主 |
| `VfsCharacterCardService`（单函数 const 对象）、`FillPolicyMobile`（单函数 namespace） | 单函数 | 前者随合并消解；后者并进 `DirRuleForm.normalizeFillPolicy` |
| `useVfsFileManager.ts` 832 行 | hook 是状态边界，不对象化 | 按关注点拆成 4 个子 hook + 批量 hook，壳 hook 只做组合；全部子 hook 在壳内调用，key 重挂语义不变 |

### E. mobile：标签行、动作按钮与批量态通道

hook 向宿主暴露的东西全部挂在扩展后的 handle 上（现 handle 只有 `canGoUp / goUp / reload`）：

```ts
type MenuModel = {visible: boolean; items: readonly {key: string; label: string; subMenu?: MenuModel}[]; open(): void; close(): void; onSelect(key: string): void};
// handle 新增
toolbar: {busy: boolean; canSelect: boolean; enterBatch(): void; newMenu: MenuModel | null; moreMenu: MenuModel | null};
batch: {active: boolean; count: number; canMove: boolean /* = count > 0，与 remove 置灰同条件 */; allSelected: boolean; move(): void; remove(): void; selectAll(): void; exit(): void};
```

- 「导入」二级菜单用 `subMenu` 表达，`BottomSheetMenu` 递归渲染一层（子列表里选项后父子菜单一起收起，子列表的取消只关子级）；`MenuModel` 不带 icon（`BottomSheetMenu` 本就不渲染 icon）。
- 菜单的开关状态仍由 hook 持有（现 `moreOpen`），宿主按钮只调 `newMenu.open()` / `moreMenu.open()`，不自持 visible。只读场景（`readOnly`）：`newMenu / moreMenu` 为 null，`canSelect` 为 false（不显示多选、长按不进批量）。
- 机制不变：仍由 `ChatTabScreen` 持有 `projectVfsRef`、`WorkspaceVfsBrowser` 写入 handleRef，返回键那套「只在标签可见性变化时注册、按键时才读 ref」的时序（d51334255）原样保留；只扩 handle 的类型（加 `toolbar / batch`）。另加一个轻量状态镜像：`WorkspaceVfsBrowser` 在 `toolbar` 与 `batch` 变化时经 `onModelState(snapshot)` 通知 `ChatTabScreen` 触发重渲染（ref 本身不触发渲染），`ChatSubrow` 只读快照，动作仍经 ref 调。`ChatSubrow.batchActive` 语义改为「会话批量 ‖ 文件批量」。

**动作按钮与批量头部落在哪，按宿主定**（`VfsFileManager` 新增 prop `actionsInHost: boolean`，默认 false）：

| 宿主 | `actionsInHost` | 新建 / 更多按钮 | 批量头部 | Tabs |
|---|---|---|---|---|
| 项目工作区标签（`WorkspacePanel`） | true | `ChatSubrow`：多选 / 新建 / 更多 | `ChatSubrow`（文件域） | 批量态隐藏 |
| 会话工作区（`ChatConversationPanel` 的 `SessionVfsBrowser`） | false | `VfsFileManager` 导航条右侧照旧渲染（含模板同步按钮） | `VfsFileManager` 内批量条 | 不涉及 |
| 技能详情页 | false | `VfsFileManager` 导航条右侧照旧 | `VfsFileManager` 内批量条 | 不涉及 |
| 全库模板页（只读） | false | 不渲染 | 无 | 不涉及 |

`actionsInHost` 为 true 时 `VfsFileManager` 不渲染新建 / 更多按钮、不渲染批量条，其余宿主行为与改前一致（保住 A16）。`VfsFileManager` 内的批量条补齐移动 / 全选能力（复用 `ui/batch` 三件套）。

会话批量与文件批量不会同时激活：互斥接线放 `ChatTabScreen`（Step 11）——进入文件批量时调会话 `useBatchSelection.exit()`，进入会话批量时经 ref 调 `handle.batch.exit()`。

### F. 导入导出不卡界面

先量后改。Step 0 用 logger 打点（读字节 / 解析 / 每片写库三段耗时，`LogFactory.create('vfs.import')`），再按结果做：

1. mobile 侧 `useVfsTransfer`：`transfer` 状态 + 一把 in-flight 守卫覆盖**全部**写入口——导入导出（标签行菜单、行菜单、会话工作区的导入导出）与模板拉取/推送；`VfsTransferBanner` 显示进行中，结束后 toast；`toolbar.busy` 置灰标签行按钮与行菜单里的导入 / 导出 / 规则项。进行中允许返回上级、切标签、退出页面，任务继续，完成 toast 由全局 ToastHost 兜底。
2. core 侧无条件做：分片从「固定 200 文件」改为按时间预算切片（每片写库预算 ≤ 50ms、片间 `yieldToEventLoop`；**保留每片 ≤ 200 文件的硬上限**；片大小按**上一片实测写库耗时**自适应（`VfsImportChunk.chunkAdaptive`：首片 8 个，低于预算一半翻倍、超 50ms 减半、最少 1 个；片数随机器快慢而定，需要确定片数的测试用 `testHook.fixedShardSize` 钉死。原「静态成本模型、片数确定」的设计在真机上预算永不触发，见 measure.md）；新导入（目标路径无历史 revision）走快路径——`batchInsertFileEntriesWithHash` + `batchAppendWithRefCount` 批量写，替代每文件 6～7 条语句；快路径失败回退逐条路径。
3. 视打点结果决定：读字节改 `react-native-blob-util` 的 `fs.readStream(path, 'ascii')` 拼字节、导出写临时文件改 `writeStream('ascii')`，去掉 base64 中间串。只有「读字节」段在真机上 > 100ms 才做。

## 变更点清单

core（packages/core/src）
- `service/workplace/workplace.port.ts`：加 `listDir`；两个规则方法改名。
- `service/workplace/impl/workplace.service.ts`：实现 `listDir`；缓存上下文补真实目录路径集（字段定义在 `domain/workplace/model/workplace-rule-view.ts` 的 `WorkplaceRuleContext`；`dirPathSet` 现为 `workplace.service.ts:277-282` 的局部变量，`allDirs` 含隐含目录不能替代）。
- `domain/workplace/model/workplace-types.ts`：`WorkplaceDirEntry`；`public/workplace.ts` 导出它。
- `domain/workplace/repositories/workplace.port.ts`、`impl/sqlite-workplace.repository.ts`：改名（签名不变）。
- `resources/sql/mapper/workplace-{dir,file}-rule.mapper.xml` + 重新生成 `src/infra/sql-template/generated/*.generated.ts`。
- `domain/vfs/ports/vfs-service.port.ts`、`service/vfs/impl/revision-aware-vfs.service.ts`：`delete` 加 `ruleScope`，事务回调开头清规则。
- 新 `domain/vfs/ports/vfs-io.port.ts`、`service/vfs/impl/vfs-io.service.ts`；`vfs-zip-io.port.ts`、`vfs-batch-io.port.ts`、`character-card-import.port.ts` 删除（batch 数据类型迁入新 port）；三个 impl 保留改为内部协作对象。
- `service/vfs/vfs-service-factory.ts`：`createIo`，删三个旧工厂方法。
- `service/vfs/vfs.port.ts`：撤对旧 zip port 的 re-export，改指 `vfs-io.port.ts`。
- `ruleScope` 的类型穿透链（四处都要显式加，不能靠 TS 参数双变隐式透传）：`domain/vfs/ports/vfs-service.port.ts`、`service/vfs/internal-vfs.port.ts`、`service/vfs/impl/scoped-vfs.service.ts`（手写窄签名转发，同步加字段）、`domain/vfs/logic/vfs-entry-ops.ts`（`deleteEntry` 的 options，桌面端与 mobile 都经它传参）。
- `public/vfs.ts`、`test/package-exports/snapshots/public-vfs-allowlist.json`。
- `domain/vfs/logic/vfs-import-chunk.ts`：时间预算切片；`seed-live-head-revisions.ts`：批量快路径。

mobile（apps/mobile/src）
- 新：`ui/list-card/ListCard.tsx`、`ui/vfs-file-manager/{VfsRow,VfsIcons,VfsTransferBanner}.tsx`、`lib/io/*`、`lib/vfs-file-manager/`（types + 5 个 hook）、`lib/manager/{vfs-list,vfs-entry}.manager.ts`、`lib/toast/app-toast.ts`。
- 迁入（←）：`ui/sheet/BottomSheetMenu.tsx`、`ui/vfs-file-manager/DirectoryRuleSheet.tsx`、`ui/dialog/{ModalShell,PickerListModal,AppModal}.tsx`、`lib/io/{rn-file-io,document-io}.ts`、`lib/toast/app-toast.ts`、`lib/hooks/useDismissOverlaysOnBlur.ts`。迁入 `ui/` 的组件同步把 `@/theme/ThemeProvider` 换成 `@/ui/theme/ThemeContext`（同形状 token，机械替换）；`ModalShell` 对老 `hooks/useAndroidModalKeyboardAvoid` 的依赖本轮不动，登记豁免。
- 改：`ui/vfs-file-manager/VfsFileManager.tsx`（`actionsInHost`、`VfsRow`、横幅、批量条补齐）、`lib/hooks/useVfsFileManager.ts` → `lib/vfs-file-manager/`、`features/chat/components/{ChatSubrow,WorkspacePanel,WorkspaceVfsBrowser,ChatConversationPanel}.tsx`、`features/chat/screens/ChatTabScreen.tsx`、`features/chat/components/SessionRow.tsx`（改用 ListCard）、`features/files/service/files.service.ts`、`lib/repository/{vfs.repository,vfs-io.repository}.ts`、`lib/vfs/vfs-row-mapper.ts`、`runtime/create-mobile-runtime.ts`（挂 `vfsIo`）、`components/skills/NewSkillModal.tsx`（`createZipIo` → `runtime.vfsIo`）。
- 迁移波及的消费点（只改 import 路径；以 tsc 全量红点为准，下列为已核实的）：`rn-file-io` 的 `db/db-file-path.ts`、`lib/repository/project-icon.repository.ts`、`webview-host/webview-asset-uri.ts`、`services/{db-maintenance,db-backup}.service.ts`、`services/{log-export,log-sink.mobile,yaml-shared}.ts`、`services/document-io.ts`、`lib/repository/vfs-io.repository.ts`（它 import `rn-file-io` 并调两个 MIME 表）；`document-io` 的 `services/{db-backup.service,log-export,yaml-shared,yaml-document-pick}.ts`；`hooks/useBatchSelection` 的 6 个老文件（`components/agent/AgentList.tsx`、`components/provider/FetchModelsSheet.tsx`、`screens/stack/{ProvidersScreen,ProviderDetailScreen,SkillsSettingsScreen,SmartSortRulesScreen}.tsx`）；`useDismissOverlaysOnBlur` 的 8 个消费点；`BottomSheetMenu` 的 10 处生产消费；`useVfsFileManager` 搬家的 9 个消费点：`features/chat/components/{ChatConversationPanel,ChatTabProvider,WorkspacePanel,WorkspaceVfsBrowser}.tsx`、`features/chat/screens/ChatTabScreen.tsx`、`lib/hooks/useVfsBackNavigation.ts`、`screens/stack/{GlobalTemplateScreen,SkillDetailScreen}.tsx`、`ui/vfs-file-manager/VfsFileManager.tsx`。
- 删：`ui/vfs-file-manager/styles.ts`、`lib/manager/vfs-file.manager.ts`、`lib/hooks/useVfsFileManager.ts`、`lib/hooks/use-vfs-batch.ts`、`components/sheet/{BottomSheetMenu,DirectoryRuleSheet}.tsx`、`components/ui/{ModalShell,PickerListModal,AppModal}.tsx`、`services/{document-io,document-pick,rn-file-io,vfs-single-file-document-pick,character-card-document-pick,app-toast}.ts`、`hooks/{useDismissOverlaysOnBlur,useBatchSelection}.ts`。
- `app-toast` 迁移的 7 个消费点（只改 import）：`services/{document-pick,mcp-oauth.service}.ts`、`components/chrome/ToastHost.tsx`、`features/chat/hooks/useChatTabScope.ts`、`hooks/useBatchDeleteConfirm.ts`、`runtime/novel-master-context.tsx`、`screens/stack/SubagentSessionScreen.tsx`。
- 本轮不迁、登记过渡债务：`components/chat/FileReferencePicker.tsx`、`ui/vfs-file-manager/VfsMoveDirPicker.tsx`。
- i18n：`packages/core/resources/i18n/ui/zh-CN/vfs.yaml` 只加进行中文案（「新建」菜单复用既有 `menu_create_directory` / `create_file` 两键）；改后重建 core dist。

desktop（apps/desktop/src/main）
- `ipc/handlers/vfs.ts`：`export`（zip）→ `createIo().export`；`fileExport`（单文件另存）→ `createIo().planBatchExport`；`ingestBatch` → `createIo().planBatchIngest / applyBatchIngest(WithWriter)`；`remove` 的非会话分支删独立规则清理、改传 `ruleScope`，会话分支保留删除后清理并检查 Result；两处 `renameRulesUnderLogicalPrefix` 改名并改为检查 Result、失败经 IpcResult 错误返给渲染层。
- `services/vfs-zip.service.ts`、`services/vfs-character-card.service.ts`：改用 `VfsIoService`；角色卡那个顺手修旧账——现在不检查 `Result.ok`、失败也返回 imported，改为检查后失败经 IpcResult 返给渲染层。
- `services/vfs-batch.service.ts`：`planBatchExport` 改经 `createIo`；batch 类型仍从门面 import，不变。

## 详细实现步骤

- Step 0 — phase-measure — blocking: yes — qa: manual_user：真机打点量导入导出三段耗时（读字节 / 解析 / 每片写库）与当前 reload 的调用数，记入 `docs/Iterations/mobile-refactor-vfs-manager/measure.md`，作为 Step 12 的取舍依据。
- Step 1 — phase-core-list — blocking: yes — qa: auto：core 加 `WorkplaceDirEntry` 与 `WorkplaceService.listDir`（含边界口径），缓存上下文补真实目录路径集，`public/workplace.ts` 导出类型。
- Step 2 — phase-core-rules — blocking: yes — qa: auto：规则两方法全链改名（port / repo / service / xml / generated / 测试）；`VfsService.delete` 加 `ruleScope`，事务回调开头清规则。
- Step 3 — phase-core-io — blocking: yes — qa: auto：新增 `VfsIoService` port（含迁入的批量成员）+ impl + `createIo`；zip / 角色卡未确认时无条件 needs-confirm 且不解析；删三个旧 port 与工厂方法；更新 `public/vfs.ts`（batch 类型的 re-export 源改指 `vfs-io.port.ts`，desktop 仍从 `@novel-master/core/vfs` 门面拿、不深引内部路径）；跑 allowlist 快照测试校验，预期无变化。
- Step 4 — phase-core-desktop — blocking: yes — qa: auto：桌面端五条链路适配（见变更点清单）；重建 core dist，desktop tsc 与全量测试通过。
- Step 5 — phase-import-yield — blocking: yes — qa: auto：分片改按上一片实测耗时自适应（预算 50ms、上限 200）；新导入走批量快路径（失败回退逐条）；core 现有导入测试全绿（含分片失败补偿）。
- Step 6 — phase-mobile-move — blocking: yes — qa: auto：纯路径迁移（不改逻辑）：D 节「←」文件搬到目标位置，`useVfsFileManager.ts` 及类型搬到 `lib/vfs-file-manager/`；全部生产消费点与测试的 import、`jest.mock` 路径同步；`placement-rules.test.ts` 的 STEP0_MIGRATED 豁免清单与 `chat-sessions-static-guard.test.ts` 的路径断言更新：不再引 `@/components/` 的迁入件删掉豁免；`VfsPromptModal.tsx` 与搬到 `lib/vfs-file-manager/useVfsFileManager.ts` 的壳 hook 仍引 `@/components/chrome/ToastHost`（本轮不迁），这两条豁免按新路径改名保留；同时扩展守卫断言面：`ui/` 不引 `lib/manager`、`lib/repository`、老 `theme/`（Step 9 起生效）；登记 `ModalShell` → 老 `hooks/` 豁免条目。单独一个提交。`vfs-io.repository.ts` 在本步只同步 import 与 MIME 表调用（改成 `lib/io` 的新接缝），**不改三门面的对外签名与行为**（那是 Step 12 的事）。
- Step 7 — phase-mobile-hooks — blocking: yes — qa: auto：把 `useVfsFileManager` 拆成 5 个子 hook + 编排壳；`VfsFileManager` namespace 拆成 `VfsListManager` / `VfsEntryManager` / `VfsImportCopy`；`VfsRepository` 删 13 个转发、`createFile` / `createDirectory` 补 catch → `Result.err`；`renameRules` 与会话域删除的规则清理改为检查 Result、失败 toast；`FillPolicyMobile` 并进 `DirRuleForm`。测试锁名同步。
- Step 8 — phase-mobile-list — blocking: yes — qa: auto：`reloadRows` 改一次 `listDir`；`vfs-direct-children-order` 只留 orphan 排序段（无 workplace 宿主用）、删 `countFilesInDir`、`remapDirectChildRows`、`fetchWorktreeRows`；纳入切换后直接重调 `listDir`；逻辑 scope 面包屑 label 改路径末段；`FileReferencePicker` 仍用全量 `buildListRows`。
- Step 9 — phase-mobile-card — blocking: yes — qa: auto：抽 `ui/list-card/ListCard`；`SessionRow` 改用；新 `VfsRow`（图标块用 Material 图标 `folder` / `file-document-outline`，副标题与徽标沿用 `VfsRowMapper`）；`VfsFileManager` 行渲染换 `VfsRow`，`styles.ts` 并入；主题取用统一为 `@/ui/theme/ThemeContext`：`ui/vfs-file-manager/` 下原地的 `VfsFileManager.tsx`、`TemplateSyncButton.tsx`、`VfsPromptModal.tsx` 三个文件一并换掉老 `@/theme/ThemeProvider`。
- Step 10 — phase-mobile-batch — blocking: yes — qa: auto：批量状态机与行内表现：勾选框移到 `VfsRow` 行尾 40×40 槽位、全选状态、删空自动退出、`canSelect`（只读不进批量）；`VfsFileManager` 内批量条补齐移动 / 全选（给会话工作区与技能页用）。
- Step 11 — phase-mobile-toolbar — blocking: yes — qa: auto：hook 产出 `toolbar / batch / enterBatch`；`ChatSubrow` 按标签渲染按钮并承接文件批量头部，`batchActive` 改合成布尔；`WorkspacePanel` / `WorkspaceVfsBrowser` / `ChatTabScreen` 接线；`VfsFileManager` 加 `actionsInHost`，为 true 时不渲染新建 / 更多与批量条；`BottomSheetMenu` 支持一层 `subMenu`。
- Step 12 — phase-mobile-transfer — blocking: yes — qa: auto：`useVfsTransfer` 的进行中状态、一把 in-flight 守卫覆盖全部写入口、`VfsTransferBanner`、toast；`vfs-io.repository.ts` 收成 `VfsIoRepository` 并切调用点（hook 与 `files.service.ts` 走 `VfsIoRepository`；`NewSkillModal.tsx` 换 `runtime.vfsIo`——字节已在手、首调即确认，不经 picker 链）、挂 `runtime.vfsIo`；i18n 文案；`runImport` 改两段式编排（选文件 → `importBytes(confirmed:false)` → `needs-confirm` 时按格式弹既有确认文案 → 同一份字节 `importBytes(confirmed:true)`），确认框因此从「选文件之前」变为「选文件之后」；按 Step 0 的数据决定是否做 F.3，做则在本步内完成并记录前后耗时。
- Step 13 — phase-leftovers — blocking: yes — qa: auto：上轮 CR 遗留三项：`session.repository.get` 零消费 → 删导出；`startup-cleanup` 两处重复包裹的 Result → 改判内层；`IconPickerSheet` 的 `renderItem` 加 `useCallback`。
- Step 14 — phase-style-gate — blocking: yes — qa: auto：`nm-style check --all` 循环到 PASS；`gate dup` / `gate bare` 过（新增重复组逐条写保留理由后重建基线）；未处理项报告写入 `cr-fix-spec` 同目录的 `style-report.md`（本轮门禁全过、无未处理项，未产生报告）。
- Step 15 — phase-gates — blocking: yes — qa: auto：core / desktop / mobile tsc 0 错误；core 四组测试、desktop 800、mobile 全量 Jest（先 `build:webview`，`--maxWorkers=2`）通过。
- Step 16 — phase-device — blocking: no — qa: manual_user：真机验收 A1～A17；logger 确认每次刷新一次调用、导入 200+ 文件 ZIP 的分片耗时 ≤ 100ms；通过后打 tag `mobile-03-vfs-manager`。

依赖：Step 1、2、3 互相独立，可并行；Step 4 依赖 2、3；Step 5 依赖 3（改的是 Step 3 重构后的导入链消费的模块）；Step 6 先于 7–12；Step 7 依赖 2（规则新方法名）与 6；Step 8 依赖 1、7（改的是 Step 7 拆出的 hook）；Step 10 依赖 9；Step 11 依赖 7、10（改的是 Step 7 拆出的 hook）；Step 12 依赖 0、3、5、7；Step 13 独立；Step 16 依赖 0、15；Step 14–16 最后。

## 测试策略

### 测试用例

core
- T-C1 — blocking: yes — `listDir('/')` 返回顺序与 `buildListRows` 的 DFS 直接子项序一致（Step 1）
- T-C2 — blocking: yes — `listDir` 对目录行返回 `fileCount` = 直子文件数；无规则行的目录 `rule` 为 undefined（Step 1）
- T-C3 — blocking: yes — 只有规则没有目录行的幽灵目录不出现在 `listDir`；有 live 文件但无目录行的隐含目录不出现，其文件照常返回；只有规则没有文件的幽灵文件规则不产生行（Step 1）
- T-C4 — blocking: yes — 规则变更 / 文件新增后 `listDir` 反映新状态（缓存签名失效）（Step 1）
- T-C13 — blocking: yes — `listDir` 对不存在的目录返回 `VFS_NOT_FOUND`、对文件路径返回 `VFS_NOT_A_DIRECTORY`（Step 1）
- T-C5 — blocking: yes — `VfsService.delete(dir, {recursive, ruleScope})`：project 域与 session 域各一例，规则行随删除消失（session 域用 `session:{sessionId}` 规则 key）；故障注入用 delete 链新增的 `createWorkplaceRepo` 型测试钩子（照 zip / 角色卡链先例）；规则清理抛错时 vfs_entry 行仍在、返回 `Result.err`；成功时规则行同时消失；路径不存在的早退分支也清掉幽灵规则（Step 2）
- T-C6 — blocking: yes — `deleteRules` 用 tx 构造的 repo 实例在外层事务内执行，不抛 `NESTED_TRANSACTION`（Step 2）
- T-C7 — blocking: yes — zip / 角色卡首次调用（未确认）返回 `needs-confirm{unit:'subtree'}`、零写库，给损坏字节也返回待确认而不是解析错误（证明未解析）；确认后二次调用写入成功；首调即确认直接写入（Step 3）
- T-C8 — blocking: yes — 单文件导入同名冲突返回 `needs-confirm{unit:'file', conflicts:[path]}`；`overwriteConfirmed` 后覆盖成功；无冲突时未确认也直接写入（Step 3）
- T-C9 — blocking: yes — 三种格式各自的上限与错误码不变（解压后总量超 32MB 的 ZIP → `VFS_ZIP_PAYLOAD_TOO_LARGE`；角色卡原始输入超 48MB 且未确认时先返回 `VFS_CHARACTER_CARD_TOO_LARGE`）（Step 3）
- T-C10 — blocking: yes — 导出 zip 与单文件的字节与改前一致（Step 3）
- T-C11 — blocking: yes — 5000 文件导入切成 ≥ 25 片（片数下限由 200 上限保证，`fixedShardSize` 钉片）、片间有让步；`testHook.throwOnInsertLogical` 注入到第 ≥ 2 片时已写入的新树被补偿删除（Step 5）
- T-C12 — blocking: yes — 新导入路径走批量快路径后，revision 与 ref_count 与逐条路径结果一致；快路径失败时回退逐条并成功（Step 5）

desktop
- T-D1 — blocking: yes — `Vfs.remove` 非会话分支删目录后规则同步消失、不再单独调规则服务；会话分支删除后仍清理规则，清理失败时返回错误；目录改名时 `renameRules` 失败以错误返回（Step 4）
- T-D2 — blocking: yes — 桌面端 zip 导入导出、角色卡导入经 `VfsIoService` 行为不变；角色卡导入失败（损坏字节）时 IPC 返回错误而不是 imported（Step 4）
- T-D3 — blocking: yes — 批量导入（含 `needs_confirm` 的逐条目 conflicts、`skippedBinary`、`report.failed`）、单文件另存、拖拽导出 staging 三条链路经 `createIo` 后返回的 DTO 与改前一致（Step 4）

mobile
- T-M1 — blocking: yes — 静态守卫：本轮涉及文件没有老目录 import；`ui/` 不依赖 `features/`、`lib/manager`、`lib/repository`、老 `theme/`（最后一条 Step 9 起生效；`ModalShell` → 老 `hooks/` 的豁免除外）；`lib/` 不依赖 `features/`；`features/chat` 不引 `features/files` 内部（Step 6、9、14）
- T-M2 — blocking: yes — `useVfsFileManager` 单次 reload 只调一次 `listDir`，不调 `vfs.list` / `buildListRows`；纳入切换后同样只调一次 `listDir`（Step 8）
- T-M3 — blocking: yes — 无 workplace 的两类宿主（全库模板页物理树、技能详情页 meta 域 VFS）reload 走 `vfs.list`，行无徽标，面包屑 label 仍来自 list，排序结果与改前一致（Step 8）
- T-M4 — blocking: yes — `VfsRow` 渲染图标块、标题、副标题、徽标；目录与文件徽标文案与改前一致（Step 9）
- T-M5 — blocking: yes — 批量态：进入后 `batch.active` 为 true；行尾槽显示勾选框；全选切换在全部选中后变为取消全选；删除当前目录全部条目后自动退出；只读场景 `canSelect` 为 false（Step 10）
- T-M6 — blocking: yes — `ChatSubrow` 在项目工作区标签渲染多选 / 新建 / 更多，在会话标签渲染新建会话 / 多选；`batchActive` 为合成布尔，文件批量态下不渲染 Tabs；文件批量头部绑定 `handle.batch`；会话批量激活时进入文件批量，会话批量态退出（反向同理）（Step 11）
- T-M7 — blocking: yes — 点「新建」弹 `newMenu` 两项；点「更多」弹三项，导入带一层 `subMenu`；只读场景两菜单为 null 且不渲染按钮；`actionsInHost` 为 true 时渲染结果不含新建 / 更多按钮与批量条（渲染断言，保 A1 导航条只剩返回与路径）；为 false 时照旧渲染（保 A16）（Step 11）
- T-M8 — blocking: yes — 导入进行中 `transfer` 非空、`toolbar.busy` 为 true、再次触发被忽略（含行菜单导入、模板拉取）；结束后 `transfer` 为 null 并弹 toast（Step 12）
- T-M9 — blocking: yes — 导出进行中显示横幅，连点两次只触发一次；失败弹失败 toast（Step 12）
- T-M10 — blocking: yes — 删除带规则目录失败时提示且列表不变；目录改名后规则迁移失败时提示（Step 7）
- T-M11 — blocking: yes — 重挂语义：切换会话 / 刷新令牌变化后 hook 状态整体重置（沿用现有集成测试）（Step 7）
- T-M13 — blocking: yes — zip / 角色卡导入：先选文件，首调未确认，收到 `needs-confirm` 才弹确认框，确认后用同一份字节二次调用写入；确认文案与改前一致；用户取消时不写入（Step 12）
- T-M12 — blocking: yes — 批量移动：勾选混有目录与文件时全部移入目标目录并刷新源目录（沿用并改名现有用例）（Step 10）

## 风险与回滚方案

- **硬切 IO 接口波及桌面端五条链路**：批量协议作为 `VfsIoService` 成员保留，桌面端只换调用入口；Step 3 与 Step 4 同一波次交付，T-D1～T-D3 与桌面端全量测试作门槛；出问题整体回滚 Step 3–5 的提交。
- **`listDir` 的隐含目录口径与现行不同**：现行 mobile 会滤掉无目录行的隐含目录，新接口在 core 统一这个口径；桌面端整树视图不走 `listDir`，不受影响。
- **确认框顺序变化**：zip / 角色卡从「先确认后选文件」变为「先选文件后确认」，已写入 PRD A4；真机验收按新顺序判。
- **key 重挂语义**：拆 hook 时任何子 hook 被提到宿主层都会复发 v1.5.30～33 的跨会话残留；用 T-M11 与现有 `vfs-file-manager.session.integration` 锁住。
- **测试锁名面大**（manager / repository / vfs-io 三层 60+ 用例直接 import 断言，`vfs-io.repository` 被 3 个测试整模块 mock）：Step 6 纯路径迁移单独提交且不碰 `vfs-io.repository`，Step 7 改名与 mock 接缝同一提交，Step 12 才动 `vfs-io.repository`，三段可分别二分。
- **时间预算切片与批量快路径改变写入形态**：保留逐条路径作为回退，T-C11、T-C12 与现有分片补偿测试作门槛。
- **readStream 的 ascii 模式在 Hermes 上的行为未验证**：只在 Step 0 数据证明读字节段 > 100ms 时才做，且以 Step 12 内的前后耗时记录为验收。
- **`FileReferencePicker` 与 `VfsMoveDirPicker` 未迁**：仍是 ui/ 与 chat 对老目录的既有豁免，留到 chat 页重构轮。
- **CLI**：本分支 HEAD 上 CLI 本就编译不过，本轮删除旧工厂方法会再增加其断链，不处理、不回归。
