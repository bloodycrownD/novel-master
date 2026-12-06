# VFS 路径接口整改 — 技术方案

> 状态：**可开工（第 4 轮审查无 P0，用户裁定放行）**。
> 代码基线：`ui-tuning` 分支，核心层四层重构已合并（`34ceb4da4`）。路径与行号按 2026-12-06 的代码核对。
> 工作区：`D:\worktree\ui-tuning`。后台另有一条分词器任务在改核心层的分词器目录与两端驱动，与本方案基本不碰同一批文件。

## 1. 起因

统一路径重构之后，文件在库里住在 `/projects/<项目编号>/workplace/...` 这样的绝对路径下。那次重构只做了「存储层统一」，没有同步做「接口层收口」，结果内部结构从两个口子漏到了前端：

- **显示漏了**：项目工作区的面包屑直接把整条路径切开显示。手机端已修（`ef2070ecd`：只显示根以下各级），但修法是前端自己切片，治标。
- **拼接漏了**：前端拿着项目编号、会话编号，自己按约定拼根路径；拿到根之后又自己往后面拼文件名。手机端实测 13 处根路径模板拼接，桌面端界面进程 13 行根路径模板加 1 处字面量、另有一套自己的路径拼接工具，主进程 4 处拼接加 3 处反推（清单见 §8）。

## 2. 边界（用户 2026-12-06 定）

- 前端**可以**看到绝对路径，也**可以**把绝对路径回传给核心层（文件工具返回的就是绝对路径；列目录、读文件等操作都用绝对路径）。
- 前端**不可以**自己对绝对路径做拼接、截取、换算。这类计算一律由核心层做。
- 根路径要按**业务编号**向核心层要：给项目编号（或项目编号加会话编号），拿到根的绝对路径和相对路径。
- 列目录返回的每个条目同时带绝对路径和相对路径。

一句话：前端知道「项目」是合理的，前端知道「项目住在库里的哪个目录」不合理。

本方案对边界的细化（主代理按审查意见定，用户可否决）：

- **「计算由核心层做」的含义是：算法只有一份，在核心层。** 包括正反两个方向——编号变路径、路径变编号（反推某个路径属于哪个项目 / 会话），以及一切拼接、取父目录、取文件名、算相对路径。两端一律调用核心层函数，不自己写模板、切片或正则。
- **手机端直接调用核心层的函数**：`Path.*`、`VfsRoots.*` 都从核心层的对外入口导入。
- **桌面端界面进程不许引用核心层**（`apps/desktop/src/preload/preload.ts:3` 的既有规定，现状界面进程对核心层零引用）。界面需要的每一项路径计算都经 IPC 由主进程代做，结果数据里能带的字段（相对路径、文件名）由主进程直接带出来。
- **桌面端主进程算「使用方」，不算「核心层」**：IPC 处理函数、提示词组装等代码同样不许写死路径片段、不许自己写反推正则，要调核心层函数。
- **不产出新路径字符串的布尔判定不算「计算」**：拿一条已有路径问「它在不在某条已有路径之下」（`startsWith` / `hasPrefix` 形态），用于过滤、匹配、开关，两端都可以留在前端；但用来比较的前缀必须来自合法来源（§5.2 的纪律），不许为了做比较而临时拼一条路径出来。产出新路径字符串的（拼接、取父目录、取文件名、算相对路径）才算计算。
- **界面上凡是要走 IPC 的路径计算都不能放在渲染期**（组件函数体、`useMemo`、渲染循环）：改成在事件处理器里 `await`，或在 effect 里算好存进 state（结果未到位前按空态渲染）；高频显示用的字段（名字、父路径、相对路径）尽量由主进程在行数据里带出来，不走 IPC。

## 3. 用户的诊断

整个文件系统接口当初没有参考 Node 的 `fs` / `path`，路径操作是一个个具体需要冒出来才零散加的。

| Node 里的 | 现状（`packages/core/src/common/path.ts`） |
|---|---|
| `path.join(a, b)` | 没有，各处用字符串模板拼；桌面界面进程还有一份自己的 `utils/vfs-path.ts`（`joinVfsPath` + 手写规范化） |
| `path.relative(from, to)` | 没有，前端只能自己切 |
| `path.dirname(p)` | 换了名字放在别处（`domain/component/vfs/parent-dir.ts` 的 `ParentDir`） |
| `path.resolve(base, p)` | 只有 `normalize`（只收绝对路径、消解 `.` 和 `..`），没有「相对某个根来解析」 |
| `fs.readdir` 返回名字 | 只返回绝对路径 |

核心层现有的路径工具只有七个：`normalize`、`basename`、`stripTrailingSlash`、`ensureTrailingSlash`、`remapUnderDir`、`hasPrefix`、`subtreeRangeEnd`。散落的局部替代品：`VfsTreeCopy.relativeUnderPrefix` / `joinLogical`、`VfsBatchPath.joinTargetLogicalPath` / `relativePathUnderAnchor`、`VfsZipPath.entryNameRelativeToDirectory`、仓储里的一处内联 `slice`（`sqlite-vfs-entry.repository.ts:69`）、`skills.service.ts:192` 的 `slice`、`list-session-files.manager.ts:54` 的相对编码。核心层内部也有直接写死 `"/meta/skills/"`、`"projects/"` 字符串的地方。

## 4. 对外接口现状（2026-12-06 核对）

```ts
// 工作区服务：创建时绑定一个根。接口在 domain/model/workplace/workplace.ts，
// 工厂 WorkplaceServiceFactory.create(conn, rootPath) 在 bootstrap/workplace/。
interface WorkplaceService {
    readonly rootPath: string;
    listDir(dir: string): Promise<Result<WorkplaceDirEntry[], AppError>>;
}
type WorkplaceDirEntry =
    | { kind: "file"; path: string; mtimeMs: number; inclusionMode: InclusionMode; displayState: DisplayState }
    | { kind: "dir";  path: string; mtimeMs: number; rule: WorkplaceDirRule | undefined; fileCount: number };

// 文件系统服务：单树，入参是全树绝对路径。接口在 domain/model/vfs/vfs-service.ts。
interface VfsService {
    list(dir: string, options?: { recursive?: boolean; maxDepth?: number }): Promise<Result<VfsListEntry[], AppError>>;
    // read / write / replace / glob / grep / mkdir / delete / renamePath / renamePrefix / resetHeadToVersion / hardDelete …
}
interface VfsListEntry { path: string; kind: VfsEntryKind; label?: string; version?: number }
```

- 两个接口的入参都是「我要看哪个目录」的绝对路径，返回值只有绝对路径。
- `VfsListEntry.label` 是个**没有生产方的死字段**，三个 `list` 实现（默认、过滤、版本感知）都不填。本方案的 `relativePath` 由核心层服务负责填，是活的字段。
- 两个接口文件住在模型层目录里，是早于四层规则的既有欠账（文件头注释自己标的是端口）。本次**原地加方法、不搬家**，接口归位登记为后续独立项。
- `list` 的选项类型 `VfsListOptions`（`domain/model/vfs/vfs-options.ts:8-11`，只有 `recursive` / `maxDepth`）被接口签名、三个实现、仓储端口（`domain/repo/vfs/port/vfs-entry.port.ts:33`）共用，但接口与三个实现各自内联写了 `{recursive?, maxDepth?}`。
- 两端拿服务的方式：
  - 手机端：`runtime.workplace(rootPath: string): WorkplaceService`（`apps/mobile/src/lib/manager/runtime.port.ts:77`），直接转调核心层工厂。调用点五处：`FileReferencePicker.tsx:88`、`useChatTabScope.ts:707,740`、`vfs-entry.manager.ts:92`、`session-prompt-input.service.ts:81`。
  - 桌面端：主进程有同形的 `runtime.workplace(rootPath)`（`apps/desktop/src/main/runtime/types.ts:76`）；界面进程走 IPC，请求带 `rootPath`（合法值包括 `/`，即全库浏览器）；主进程用正则从路径反解 `sessionId`（`handlers/workplace.ts:31`、`handlers/vfs.ts:78-82`）和 `projectId`（`handlers/vfs.ts:316`），另有两处手写取父目录 / 文件名（`handlers/vfs.ts:68-70`、`:454`）。
  - 核心层内部：`AgentTurnRuntimePort.workplace(rootPath)`（`service/agent/impl/run-agent-turn.service.ts:142`），两处调用点自拼路径（:978、:1420）；`domain/component/vfs/import-target-context.ts:26-28` 的 `sessionFromPath` 与桌面主进程那段正则同形（第二份实现）。
- 核心层现成的「编号 → 根」函数只有两个、都很窄：`SessionFiles.workplaceRoot(projectId, sessionId)`（检查点专用）和 `skillRootFor(domain, projectId)`（`domain/component/skills/skill-paths.ts:24`，没有从对外入口导出）。
- `ParentDir` 是对外出口（`public/vfs.ts:54`），有四个通道：`ofNormalized`、`resolve`、`orNull`、`isStorageRoot`（后者零调用）。调用方全集：`domain/component/workplace/workplace-tree.ts:25-29,56,74`、`domain/manager/vfs/ensure-parent-dirs.manager.ts:16-25`、`domain/manager/message-checkpoint/ensure-directory-chain.manager.ts:36,39`、`domain/manager/workplace/workplace-rule-engine.manager.ts:59,100`、`service/vfs/impl/vfs.service.ts:64`、`service/workplace/impl/workplace.service.ts:184,203`、手机 `lib/common/vfs-row-mapper.ts:33`、核心层测试 `test/workplace/workplace-list-dir.test.ts:5,26`。**没有任何迁移文件引用它**（`bootstrap/schema-migrations/` 整个目录不导入 `parent-dir.ts`）。
- 所有消费方都拿绝对路径当身份（React key、展开集合、拖拽载荷、缓存键、排序、去重）。给条目加 `relativePath` 是纯增量。过滤包装器原对象透传（`filtering-vfs.service.ts:74`）、版本包装器纯转发（`revision-aware-vfs.service.ts:80-82`），不重填。`FsCommandResult.entries` 把 `{path, kind}` 字面量塞进了 `VfsListEntry[]` 类型（`domain/component/command/fs-command.ts:55`、`domain/manager/tool/fs-command.manager.ts:137-141`）。`restore-mutating-path-heads` 的回滚快照只抽 `{path, version}`（:57-72）。
- 桌面界面进程的数据来源：`WorkplaceListRowDto`（`shared/ipc-types.ts:650-657`）来自 `workplace(rootPath).buildListRows()`（`handlers/workplace.ts:46`），目录行有 `label?`、文件行没有名字字段；文件历史的 `path` 是界面传进去的参数（`handlers/file-history.ts:25` 原样回传），`VfsFileHistoryEntryDto` 上没有路径；预览选中项 `PreviewFileSelection`（:1331-1336）是界面自己造的状态 `{path, name}`，两条裸路径入口（聊天链接、工具卡 `ConversationPanel.tsx:984`）手里没有任何数据行。

## 5. 做法

### 5.1 路径工具向 Node 看齐

在 `packages/core/src/common/path.ts` 的 `Path` 上补齐（不引入 `node:path`——核心层同一份代码会被手机端打包）：

| 新增 | 语义 |
|---|---|
| `Path.join(base, ...segments): Result<string, AppError<"VFS_INVALID_PATH">>` | `base` 是绝对路径，`segments` 是相对片段（可带或不带前导 `/`，与被替代的 `joinLogical(prefix, relative)`、`${root}${target}` 两种现状都兼容）；拼接后规范化；任何会让结果逃出 `base` 的 `..` 段报错（不要 Node 的向上钻） |
| `Path.relative(from, to): Result<string, …>` | `to` 相对 `from` 的路径。`to` 不在 `from` 之下 → 错误（现有调用方没有一个需要 `../`）。**`to === from` 返回空串**（有意偏离 Node 的 `"."`）：被替代的三个函数都以「锚点自身返回空串」为契约，调用方靠 `length === 0` 跳过自身 |
| `Path.dirname(p): Result<string, …>` | 内部先 `normalize`（保留拒绝非法路径的通道），返回父目录；根返回自身 |

`path.resolve` 这一档本次不加：现有代码里没有任何调用点需要它（`join` 已经覆盖了「根 + 相对段」的全部场景），按「不为抽象而抽象」不预留，将来有真实需要再加。

- **`ParentDir` 整个删除**（调用方全部迁走后删 `parent-dir.ts` 文件，含零调用方的 `isStorageRoot`，撤 `public/vfs.ts:54` 的出口）：
  - `ofNormalized`、`resolve` 的调用方（`ensure-parent-dirs.manager.ts:16-25` 的 `ancestorChain`、`ensure-directory-chain.manager.ts:36,39`、`vfs.service.ts:64`）→ `Path.dirname`。`ancestorChain` 依赖 `resolve` 内部的规范化拒绝通道，`Path.dirname` 内部规范化后行为等价；两处 `while (ok && value !== "/")` 循环形态与「根返回自身」兼容。
  - `orNull` 的调用方 → `Path.dirname`，循环终止条件改成先判根或 `dirname(current) === current`，不能再靠 `null`：`workplace-tree.ts:25-29`（按新终止条件）、`:56`（有 `n !== root` 守卫）、`:74`（有 `d === normalized` 守卫）、`workplace-rule-engine.manager.ts:59,100` 与 `workplace.service.ts:184`（文件不可能是根）、手机 `vfs-row-mapper.ts:33`。手机这处的唯一消费方 `isDirectChild`（:37-39）要加 `childPath !== dirPath` 守卫，原因同下面 `workplace.service.ts:203` 那条。
  - **`workplace.service.ts:203` 不是循环，单独改写**：现状 `if (ParentDir.orNull(row.path) !== normalized) continue;` 靠 `orNull("/")` 返回 `null` 把根行挡在外面；`Path.dirname("/")` 返回 `"/"`，机械替换后当服务绑定 `rootPath === "/"`（桌面全库浏览器）并 `listDir("/")` 时根行会作为自己的子项出现。改成 `if (row.path === normalized || Path.dirname(row.path) !== normalized) continue;`。
- §3 列的散落替代品改调 `Path`，重复实现删掉。`normalizeRelativePath`（`vfs-batch-path.ts:34-36`，「任何 `..` 段直接拒绝」）**保留**，它是 `joinTargetLogicalPath` 的前置校验，比 `Path.join` 严格。`VfsZipPath` 越界时的错误码 `VFS_ZIP_INVALID_PATH` 是模型可见的（`format-vfs-error-for-llm.ts:17` 映射成 `ZIP_INVALID_PATH`）：改调 `Path.relative` 后在调用处把 `VFS_INVALID_PATH` 换回 `VFS_ZIP_INVALID_PATH`。
- 两端的同源拷贝归还：`isSelfOrAncestorPath(src, target)` 等价于 `Path.hasPrefix(target, src)`，`resolveMoveDestination` 等价于 `Path.join(targetDir, Path.basename(src))`，桌面的 `dropTargetDir`（`vfs-tree-dnd.ts:64-76`）**不是**纯 `dirname`：目录行取行自身路径、空落点取 `/`、只有文件行取父目录。它是「落点是哪一行」的选择而不是路径算法，保留；文件行分支改读行数据带出的 `parentPath`（§5.3），不再自己算。`isBlockedMoveTarget` 是它们的组合。手机 `lib/manager/vfs-move-path.ts`、`lib/repository/impl/vfs-io.repository.ts:197-199`（导出文件的名字 / 扩展名切片 → `Path.basename`）直接改调；桌面 `utils/vfs-path.ts`（`joinVfsPath`）、`vfs-tree-dnd.ts:36-59`、`workspace-batch-dnd.ts` 的工具函数删除，调用处改走 §5.4 的 `ipcVfsPath`。
- **收什么**：散落的模板字符串拼接和手写算法，两端与核心层都收。
- **不收什么**：根常量本身（如 `SKILLS_ROOT`）保留为单源常量，由 §5.2 引用；`bootstrap/schema-migrations/vfs-unified-path-v1/` 下迁移文件里的旧路径形态**原样保留**；`bootstrap/agent/seed-general-agent.ts:27` 的完整文件路径常量是种子数据的字面量，保留；`vfs-zip-validate.ts:66` 的 `"projects/"` 与 `"/projects/"` 两个小写字面量是 zip 条目名的黑名单拦截（拒绝跨域前缀），不是拼接、也没有 `VfsRoots` 对应物，原样保留；`vfs-tools.manager.ts:78,167-168` 是给模型看的工具描述文本，不是代码拼接，保留。`vfs-tools.manager.ts:78,167-168` 是给模型看的工具描述文本，不是代码拼接，保留。

### 5.2 根路径函数（单源）

新增 `packages/core/src/domain/component/vfs/vfs-roots.ts`，是「编号 ↔ 路径」的唯一来源。组件层放共用纯函数；`component/skills` 引用 `component/vfs` 之类跨功能引用已有四处先例（`attachment-xml-codec.ts:9`、`preview-skill-zip.ts:14`、`compile-smart-sort-rule.ts:15`、`workplace-tree.ts:11`），本次照此办理，不另立规则。同目录的 `import-target-context.ts:26-28` `sessionFromPath` 并入 `VfsRoots`，不留第二份实现。

| 函数 | 结果 |
|---|---|
| `VfsRoots.globalMeta()` | `/meta` |
| `VfsRoots.globalWorkplace()` | `/workplace` |
| `VfsRoots.skillRoot(domain, projectId)` | 全局技能根 `/meta/skills`，或项目技能根 `/projects/<编号>/meta/skills` |
| `VfsRoots.projectRoot(projectId)` | `/projects/<编号>` |
| `VfsRoots.projectMeta(projectId)` | `/projects/<编号>/meta` |
| `VfsRoots.projectWorkplace(projectId)` | `/projects/<编号>/workplace` |
| `VfsRoots.projectSessionsDir(projectId)` | `/projects/<编号>/sessions` |
| `VfsRoots.sessionRoot(projectId, sessionId)` | `/projects/<编号>/sessions/<编号>` |
| `VfsRoots.sessionMeta(projectId, sessionId)` | `…/<会话编号>/meta` |
| `VfsRoots.sessionWorkplace(projectId, sessionId)` | `…/<会话编号>/workplace` |
| `VfsRoots.sessionContextOfPath(path): {projectId, sessionId} \| null` | **等于会话根，或在会话根 `/<…>` 之下**才返回（与桌面 `handlers/vfs.ts:78-81` 现正则同口径；`/projects/p/sessions/s2` 相对会话根 `…/sessions/s` 是前缀相同但不是它的子路径，返回 `null`——朴素 `startsWith` 会误判）。否则 `null` |
| `VfsRoots.projectIdOfPath(path): string \| null` | 等于项目根或在项目根之下时返回编号，否则 `null` |
| `VfsRoots.relativeToOwningRoot(path): string \| null` | 按顺序判断归属：会话工作区 → 相对会话工作区根；项目工作区 → 相对项目工作区根；技能目录（`VfsRoots.skillRoot` 两种域）→ 相对技能根；全局工作区 → 相对 `/workplace`。都不属于（含会话元数据、项目元数据、任何根自身）返回 `null`，调用方退回显示文件名 |
| `VfsRoots.remapRuleRootAfterRename(oldPath): string` | 改名后目录规则的迁移根（原来写在桌面 `handlers/vfs.ts:280-285` 的六根推导）。口径：`oldPath` 等于某个业务根或在它的 `/<…>` 之下 → 返回该业务根；六个业务根都不命中（含 `/projects`、`/projects/<编号>`、`/projects/<编号>/sessions` 这些结构目录）→ 返回全树根 `/`。**这里有意收紧**：现状正则没有段边界，`/projects/p/workplacex` 这类同前缀兄弟路径会被误认成项目工作区根，改后落兜底 `/`；`renameRules` 是纯前缀改写、绑哪个根不影响改写范围，所以没有可见差异 |

- 中间层级的根（项目根、项目的会话目录、会话根）用 `Path.join` 从上面几个派生，是给核心层内部调用点用的（§8.1 核心层清单）。
- 技能根并入 `VfsRoots.skillRoot(domain, projectId)`：`skill-paths.ts` 的 `skillRootFor` 删除，调用方改引 `VfsRoots.skillRoot`。不采用「`skillRootFor` 转调 `VfsRoots`」的写法——`relativeToOwningRoot` 要认技能根，两个文件互相引用就成了模块环；依赖方向收敛成技能组件 → `vfs-roots.ts` 单向。`SessionFiles.workplaceRoot`（`list-session-files.manager.ts:21`）改为转调 `VfsRoots.sessionWorkplace`。`AGENTS_GLOBAL_DIR` / `projectAgentsDir`（`domain/repo/agent/impl/file-based-agent-definition.repository.ts:23,26`）改用 `Path.join(VfsRoots.globalMeta() | projectMeta(id), "agents")`。
- `Path` 已在 `common` 入口；`VfsRoots` 挂到 `public/vfs.ts`（`./vfs` 子路径导出已存在），`public/skills.ts` 不新增导出。
- **工厂签名不变**：核心层 `WorkplaceServiceFactory.create(conn, rootPath)` 与 `AgentTurnRuntimePort.workplace(rootPath)` 继续收绝对路径；核心层内部现在自拼的地方（§8.1 核心层清单）改调 `VfsRoots`。

两端怎么取：

```ts
// 手机端 runtime（apps/mobile/src/lib/manager/runtime.port.ts）。底层入口保留，便捷方法加在它上面。
runtime.workplace(rootPath);                        // 保留：绑定任意根
runtime.workplace.forProject(projectId);            // 新增：= workplace(VfsRoots.projectWorkplace(projectId))
runtime.workplace.forSession(projectId, sessionId); // 新增：= workplace(VfsRoots.sessionWorkplace(projectId, sessionId))
```

- **保留 `workplace(rootPath)` 的理由**：现有调用处有绑定任意根的——手机 `vfs-entry.manager.ts:92`（`p.rootPath ?? path`）、`FileReferencePicker.tsx:88`（选目录模式，根由调用方注入，可以是 `/`）；桌面主进程处理函数收界面传来的 `rootPath`（含 `/` 全库浏览器）与改名后的兜底根 `/`。六个业务根函数表达不了 `/`。
- 类型用交叉类型表达「函数上带两个方法」：`((rootPath: string) => WorkplaceService) & { forProject(id: string): WorkplaceService; forSession(projectId: string, sessionId: string): WorkplaceService }`。两端实现都是纯箭头函数（`create-mobile-runtime.ts:180`、`create-desktop-runtime.ts:213`），runtime 上没有「函数带属性」的先例，这是第一个；port 没有导出面快照测试，加方法不会红。
- **纪律**：传给 `workplace(rootPath)` 的绝对路径只能来自 `VfsRoots`、`ipcVfsResolveRoot` / `ipcVfsPath` 的返回、界面导航状态或服务返回的条目，不许自拼。写进 port 的注释，由 §5.5 守卫和代码评审把关。
- 桌面主进程的 `runtime.workplace` 同样保留底层入口并加 `forProject` / `forSession`。
- 服务对象上**不加** `relativeRootPath`（没有显示位置消费「根自身相对自己」的空串）。

### 5.3 列目录条目带相对路径

`relativePath` 是**必填**字段，由核心层服务负责填；**只用于展示，不许当路径用**——读、改名、删除、移动等操作一律回传 `path`（绝对路径），存储键、去重、排序也继续用 `path`。

| 接口 | `relativePath` 相对于 | 谁负责填 |
|---|---|---|
| `WorkplaceService.listDir(dir)` | 本服务的 `rootPath`（列根目录得 `设定`，列子目录得 `设定/人物`） | `service/workplace/impl/workplace.service.ts` 构造条目的两处（:206、:208） |
| `VfsService.list(dir, options)` | 新增的可选项 `options.relativeTo`，**默认等于入参 `dir`**（`readdir` 语义） | `DefaultVfsService.list` 统一填（`service/vfs/impl/vfs.service.ts`）；仓储端口与仓储实现不动、不知道 `relativeTo` |

- `listDir` **只接受 `rootPath` 自身或它子树内的目录**；子树之外（包括 `rootPath` 的祖先）报路径类错误。现状不拦，但绑会话工作区的服务去列 `/projects` 时必填的 `relativePath` 无解，而且没有任何调用方往上走。
- 选项类型：`relativeTo` 放服务级扩展类型 `VfsListServiceOptions extends VfsListOptions { relativeTo?: string }`，不进仓储也用的 `VfsListOptions`。类型定义放 `domain/model/vfs/vfs-service.ts`；仓储端口与实现不得引用它、不得读 `relativeTo`。接口签名与三个实现的 `list` 都改引它——现在各自内联，方法参数双向协变会让没同步的实现照常编译并静默忽略 `relativeTo`。
- `WorkplaceDirEntry` 的两个分支都加必填 `relativePath`。`FsCommandResult.entries` 的类型收窄为 `{path, kind}[]`，不再借用 `VfsListEntry`（下游 `format-tool-output.manager.ts:160-181` 只渲染 path 和 kind，`relativePath` 不会进模型可见文本）。
- 换算方法：
  - 两个方法都是**同步的纯方法**，没有 IO（内部就是 `Path.relative`；面包屑、标题这些在渲染期同步算的地方要用）：`relativePath(path): Result<string, AppError>`，参照点固定是 `rootPath`。
  - `relativePath(path, base): Result<string, AppError>`，就是 `Path.relative` 的服务入口。
  - 两者加在 §4 说的两个模型层接口文件上（原地，不搬家）。
- 列目录以外的方法（`glob`、`grep`、`read` 回显、`buildListRows`、`getDirRule`）本次**不加** `relativePath`。
- 改用相对路径显示的位置（落点见 §8.2）：面包屑、路径卡片、文件历史标题、文件历史还原确认文案、技能页的路径标签、受保护路径提示、预览标签页的悬停标题、文件引用选择器的当前目录文字。不属于任何业务根的文件（会话元数据等）显示文件名。
- **明确不改**：给模型看的提示词内容（`renderDisplay` / `renderFileTree`、`WorkplaceDisplayAssembler` 的产物）及其界面预览（手机 `PromptWorkplaceCard` / `RealPromptScreen`、桌面提示词预览）——是模型实际收到的原文，改了会失真，也牵动快照签名；聊天流里工具卡上的路径（`vfs-tool-path.ts`、`ToolCallCard` / `ToolResultViewer`）——是工具入参的再现；桌面端「全部项目」视图以 `/` 为根的全树节点名（会露出 `workplace` 这类内部段）——登记为后续独立项。

**桌面端的载具**（界面进程不引用核心层，见 §2）：

- 文件行 DTO 补名字：`WorkplaceListRowDto` 文件分支加 `name`（主进程用 `Path.basename` 填，落在 `handlers/workplace.ts:46-48` 的映射上——现在是原样透传）；目录分支已有 `label`，不重复加。两个分支都加 `parentPath`（主进程用 `Path.dirname` 填），供拖拽落点判定、上级导航这类渲染期的同步消费使用，不走 IPC。工作区树节点名（`WorkspaceTree.tsx:278`）、右键菜单标签（`workspace-actions.ts:190`）、预览扩展名判断（`preview-utils.ts:10`）改用 `name`，不再自己截取。
- 列表类 DTO 的 `relativePath` 由主进程补：`WorkplaceListRowDto` 调 `workplace(rootPath).relativePath(row.path)`；文件历史、预览选中项没有行数据，走下面的 `ipcVfsPath`。
- `PreviewFileSelection.name` 已存在、保留；两条裸路径入口（`openChatWorkspacePreview`、工具卡）补 `name` 的方式是调 `ipcVfsPath` 的 `basename`，不再 `slice`。

### 5.4 桌面端 IPC 契约

界面进程不持有 runtime，所有路径计算都过 IPC。新增三个 IPC，按现有模式各加四处：`IPC_CHANNELS` 常量、`shared/ipc-types.ts` 的请求响应类型、`src/main/ipc/handler-registry.ts` 一行、`renderer/ipc/invoke-registry.ts` 包装（preload 是通用透传，不用改）。

| IPC | 请求 | 响应 | 主进程做什么 |
|---|---|---|---|
| `ipcVfsResolveRoot` | `{scope: "projectWorkplace" \| "sessionWorkplace" \| "globalWorkplace" \| "skills", projectId?: string, sessionId?: string, skillDomain?: "global" \| "project"}` | `{rootPath: string}` | 按 `scope` 调 `VfsRoots.projectWorkplace` / `sessionWorkplace` / `globalWorkplace` / `VfsRoots.skillRoot(skillDomain, projectId)`；参数不全报参数错误 |
| `ipcVfsPath` | `{op: "join", base: string, segments: string[]} \| {op: "relative", path: string, relativeTo: string} \| {op: "basename", path: string} \| {op: "dirname", path: string} \| {op: "displayRelative", path: string} \| {op: "hasPrefix", path: string, prefix: string}` | `{path: string}`，或路径类错误；`displayRelative` 不属于任何业务根时 `{path: null}`；`hasPrefix` 返回 `{ok: true} \| {ok: false}` | 分派到 `Path.join` / `Path.relative` / `Path.basename` / `Path.dirname` / `VfsRoots.relativeToOwningRoot` / `Path.hasPrefix`。一个通道一个可判别的联合，避免六个几乎一样的 IPC |
| `ipcVfsResolveChatLink` | `{target: string, projectId?: string, sessionId?: string}` | `{path: string} \| null` | **意图识别留在界面**（`@shared/logic` 的 `ChatLinkResolver`：http 链接外跳、识别不出则静默，不动），界面把已解析的 `target` 传过来（已补前导 `/`、已消解 `.` 与 `..`）。主进程只做候选根探测：用 `VfsRoots` 建候选根（会话工作区、项目工作区、全局工作区，按序）、`Path.join(root, target)`、逐根 `vfs.read` 探测（目录算未命中），返回第一个命中的绝对路径；都不命中返回 `null`，界面据此用 `ChatLinkResolver.notFoundMessage` 弹「路径不存在」 |

- 界面侧的用法：新建文件 / 目录、拖拽移动的目的地、改名后的新路径，用 `join` 算出来再照旧发 `ipcVfsRename` / `ipcVfsWrite` / `ipcVfsMkdir`（这些请求的形状不变）；移动前的「不能移进自己或自己的后代」检查用 `hasPrefix`（替代被删掉的 `isSelfOrAncestorPath`）；`ipcVfsDelete({path})` 的技能文件路径用 `join`；上级目录导航、批注前缀判定用 `dirname` / `relative`；聊天链接跳转的探测只调 `ipcVfsResolveChatLink`，`chat-link-route.ts` 里的候选根参数与 `${root}${target}` 删除。现有带路径的请求形状都不改。
- 界面上现在是渲染期同步算的几个站点（§2 最后一条）：`ShellNavProvider.tsx:220-224` 的 `workspaceRoot`（`useMemo`）、`FileReferencePicker.tsx:55` 的初始根（`useState` 初值）、`SkillDetailView.tsx:238-244` 的 `visiblePath`（`useMemo`）改成 effect 里算好存 state，根未到位前按空态渲染；`SkillDetailView` 的路径标签（:348-349）改为直接显示技能内的相对路径 `selected`，不再拼根。`selectPreviewFile`、`shouldRenderMarkdownPreview` 增加 `name` 入参，两条裸路径入口先 `await` `basename`；`renameWorkspaceEntry` 算出新路径后返回，`App.tsx` 复用、不重算。`PreviewPane.tsx:76-77` 的批注闸门是布尔前缀判定（§2：允许保留），只把前缀的来源换成 `ipcVfsResolveRoot` 存下来的会话工作区根。
- 手机端同步站点（`SkillDetailScreen.tsx:103,146` 等）直接调核心层同步函数，`Result` 按 `ok` 解包；解不开按路径错误处理，不在渲染期抛异常。
- 界面拿到 `rootPath` 后存在导航状态里，后续请求照旧回传 `rootPath`。
- **主进程的反推改为调核心层，语义逐处保持不变**：
  - `handlers/vfs.ts:78-82`（`sessionContextOfPath`，服务写、建目录、删除、改名、批量导入的会话通道选择）→ `VfsRoots.sessionContextOfPath`，口径完全一致（等于会话根或在会话根之下）。
  - `handlers/workplace.ts:31` 现正则是**精确等于会话工作区根**才刷新规则快照。改写为：`const ctx = VfsRoots.sessionContextOfPath(rootPath)` 命中且 `rootPath === VfsRoots.sessionWorkplace(ctx.projectId, ctx.sessionId)` 才刷新。不放宽。
  - `handlers/vfs.ts:316` 现正则是**精确等于项目根**才用项目名当 zip 默认名（导出 `/projects/<编号>/workplace` 得到 `workplace.zip`）。改写为：`const id = VfsRoots.projectIdOfPath(directoryPath)` 命中且 `directoryPath === VfsRoots.projectRoot(id)` 才用项目名。默认文件名规则不变。
  - `handlers/vfs.ts:68-70`（`parentDirOf`）、`:454`（手写取文件名）→ `Path.dirname` / `Path.basename`。
  - 之所以是下沉而不是让界面显式传编号：界面在「全部文件 / 全库树」视图下操作会话文件时手里没有会话编号（手机 `GlobalTemplateScreen.tsx:35`、桌面 projects 视图 `ShellNavProvider.tsx:217-222`）。
  - `handlers/vfs.ts:280-285` 改名后的规则迁移根推导 → `VfsRoots.remapRuleRootAfterRename(oldPath)`（口径有意收紧，见 §5.2，无可见差异）。
- 主进程自拼根路径的其余三处（`handlers/sessions.ts:122`、`handlers/vfs.ts:84`、`services/session-prompt-input.service.ts:76-77`）改调 `VfsRoots`。
- 手机端路由 `FileEditor: {path, sessionId?}` **保持可选**，类型不改：显式传入时优先（`useChatTabScope.ts:627`、`SubagentSessionScreen.tsx:191,220,222` 已经在传）；没传时 `FileEditorScreen.tsx:44-46` 的回退保留，实现从正则换成 `VfsRoots.sessionContextOfPath(path)`。
  - **这是一处有意的行为变化**：旧正则只认「会话**工作区**之下」，换成核心层函数后「会话根之下」（含会话元数据文件）都算。即：从全部文件页打开一个会话元数据文件并保存，以前走普通写入通道，改后走会话写入通道——与桌面主进程的现有口径对齐。有测试锁住（§7）。

### 5.5 立规矩并用测试守住

手机端一份守卫（`apps/mobile/__tests__/vfs-path-usage-static-guard.test.ts`，jest，照 `chat-sessions-static-guard.test.ts` 的写法）；桌面端一份（`apps/desktop/test/vfs-path-usage-guard.test.ts`，**node:test**，照 `test/no-raw-console.test.ts` 自带 `listTsFiles` + `readFileSync` 的写法——桌面测试不走 jest，没有可复用的扫源码工具；**`listTsFiles` 的扩展名过滤要从只收 `.ts` 改成 `.ts` 与 `.tsx`**，界面进程的主犯全是 `.tsx`）。

| 项 | 规定 |
|---|---|
| 扫描范围 | 手机 `apps/mobile/src`；桌面 `apps/desktop/renderer` 与 `apps/desktop/src/main`。测试目录不扫（写字面量绝对路径是合法用法） |
| 禁用的写法 | 模板字符串 `/projects/${`、`/sessions/${`、`/meta/skills/${`；带引号的字面量 `"/projects/"`、`"/sessions/"`、`"/workplace"`、`"/meta/skills"`；正则字面量 `\/projects\/`、`\/sessions\/` |
| 豁免 | 只允许登记在守卫文件顶部的豁免表里，每条写明路径与理由；初始为空。§8 清单全部清零后没有需要豁免的站点 |
| 守卫管不到的 | `slice` / `split` / `startsWith` / `lastIndexOf` / `replace` 这类截取、换算、拼接无法用片段表可靠识别，不进守卫。§8.3 已知的逐处清零靠清单验收，新出现的靠代码评审把关 |

## 6. 验收标准

1. 两份守卫测试落地且通过，豁免表为空。
2. §8.1 清单逐处清零：手机 13 处根路径模板；桌面界面 13 行根路径模板加 1 处字面量；桌面主进程 3 处纯拼接、1 处规则迁移根推导、3 处反推、2 处手写取父目录 / 文件名；核心层内部清单。
3. §8.3「截取、换算与拼接」清单逐处清零，`apps/desktop/renderer/utils/vfs-path.ts`、手机 `vfs-move-path.ts` 的工具函数、桌面两个拖拽文件里的路径算法已删除。**范围以清单为准**：树结构的可见性、展开、搜索匹配这类布尔与结构判定（桌面 `vfs-tree-utils.ts` 一族等）不在清单里，本次保留在前端，由 DTO 带出的 `name` 能替换的显示截取（`FileReferencePicker.tsx:24-27`、`ChatComposer.tsx:210`）顺手替换。
4. `WorkplaceService.listDir` 的每个条目、`VfsService.list` 的每个条目都带 `relativePath`，参照点符合 §5.3；`listDir` 拒绝子树外的目录；`Path` 三个新函数（`join` / `relative` / `dirname`）有单元测试（含恒等返回空串、`/` 端点、越界、尾斜杠、`..`）；`VfsRoots` 十四个函数有测试（十个取根函数用快照锁字面量，四个反推 / 换算函数另测边界）。
5. §8.2 列出的显示位置不再出现 `/projects`、`/sessions`、`/meta` 这些内部段。
6. 核心层里散落的模板拼接清零（§5.1「不收什么」除外）；`parent-dir.ts` 文件已删、`npx knip@5` 无新增未使用导出；两端的路径工具拷贝、`SessionFiles.workplaceRoot` 里的重复模板、`import-target-context.ts` 的 `sessionFromPath` 已删除。
7. 行为不变的几处有测试证明：`ef2070ecd` 留下的「路径展示只取根以下各级」测试断言不变；「全部文件页打开会话工作区文件保存走会话通道」「全库树下改会话文件走会话通道」「改名后目录规则迁移根」「规则快照刷新只在精确等于会话工作区根时触发」「zip 默认名只在精确等于项目根时用项目名」「`rootPath === "/"` 时 `listDir("/")` 不把根行列成自己的子项」都有测试。行为变化的一处有测试锁住：「全部文件页打开会话元数据文件保存走会话通道」。
8. 门禁：核心层构建与全量测试；手机端类型检查、全量测试、真打包冒烟；桌面端类型检查、测试、**界面进程构建冒烟**（第一次改 DTO 与 IPC 注册，要确认能打包）；`nm-style check --changed`。

## 7. 测试计划

| 层 | 要做的 |
|---|---|
| 核心层 | `Path` 三函数单测（见验收 4）；`VfsRoots` 十个取根函数快照测试；四个反推 / 换算函数的边界（路径等于根自身、根的兄弟目录且前缀相同、落在根的下一级子目录下如会话元数据、`/`、不在任何根下；`remapRuleRootAfterRename` 六个业务根各一例 + 结构目录兜底 `/`）；`listDir` / `list` 填 `relativePath`（列根、列子目录、`relativeTo` 显式传与不传、`recursive` 时相对深度、`listDir` 子树外报错）；`relativePath` 方法越界报错；zip 路径换调 `Path.relative` 后错误码仍是 `VFS_ZIP_INVALID_PATH`；`orNull` 迁走后 `listDir("/")`、`workplace-tree`、规则引擎的既有测试不回归 |
| 核心层既有测试 | 条目字面量断言补 `relativePath`（`test/vfs/default-vfs.service.test.ts:187-193`、`test/workplace/workplace-list-dir.test.ts`、`test/tool/format-tool-output.test.ts:248,281,319-320`、`sqlite-vfs-entry.repository.test.ts` 等十余个文件）；`workplace-list-dir.test.ts:5,26` 直接用 `ParentDir` 算期望值的地方改写；`test/package-exports/public-subpath-allowlist.test.ts` 用的 `snapshots/public-vfs-allowlist.json` 同步更新（删 `ParentDir`、加 `VfsRoots`）；夹具里手拼根路径的改用 `VfsRoots` |
| 手机端 | 新守卫测试；`__tests__/use-vfs-file-manager.test.tsx:375` 与 `vfs-file-manager.breadcrumb.test.tsx` 的**断言不变**，夹具 `__tests__/helpers/vfs-file-manager-fakes.ts` 的 `listByPath` 字面量补 `relativePath`、fake 服务补 `relativePath` 方法；`vfs-row-mapper` 的 `orNull` 迁移测试；技能页、文件编辑页的既有测试按新文案改断言；**新增**文件历史文案、受保护路径提示、全部文件页打开会话工作区文件与元数据文件的保存通道四组测试（现在没有） |
| 桌面端 | 新守卫测试；三个新 IPC 的处理函数测试（含 `ipcVfsPath` 六种操作、`ipcVfsResolveChatLink` 的逐根探测顺序与都不命中）；`workplace-handlers.test.ts`、`vfs-rename-handler.test.ts`、`workspace-surface-unified-path.test.ts`、`session-prompt-input.service.test.ts`、`file-reference-picker.test.ts`、`preview-tab-sync` 测试按新请求形状与 DTO 字段改断言；`test/chat-link-route.test.ts` 里的探测顺序断言迁进新 IPC 处理函数的测试，意图识别断言保留并改写；**新增** `FileHistoryModal` 文案、规则快照刷新的精确根判定、zip 默认名的精确根判定、projects 视图下对会话文件的写 / 删 / 改名 / 批量导入仍走会话通道的测试 |
| 回归 | 两端各做一次手工冒烟（§9） |

旧测试断言的是已被取代的行为时，改写成新行为，不删除。

## 8. 改动范围清单（2026-12-06 实测，实施当天重数一遍）

### 8.1 自拼根路径与反推

**手机端 `apps/mobile/src`（13 处根路径模板 + 2 处非模板拼接）**

| 位置 | 用途 | 改成 |
|---|---|---|
| `lib/components/chat/ChatConversationPanel.tsx:359` | 会话工作区根 | `forSession` |
| `lib/components/chat/WorkspaceVfsBrowser.tsx:32` | 项目工作区根 | `forProject` |
| `lib/components/vfs/FileReferencePicker.tsx:82` | 会话工作区根（:88 的 `workplace(props.rootPath)` 选目录模式不动） | `forSession` |
| `lib/hooks/chat/useChatTabScope.ts:707,740` | 取工作区服务 | `forSession` / `forProject` |
| `lib/hooks/chat/useChatTabScope.ts:721,722` | 聊天链接导航的会话根 / 项目根 | `VfsRoots` |
| `lib/screens/chat/SubagentSessionScreen.tsx:203,204` | 子会话的聊天链接双根 | `VfsRoots` |
| `lib/service/chat/session-prompt-input.service.ts:81` | 提示词组装取服务 | `forSession` |
| `lib/components/skills/NewSkillModal.tsx:173` | 新建技能的目标目录 | `Path.join(VfsRoots.skillRoot(...), name)` |
| `lib/screens/skills/SkillDetailScreen.tsx:103` | 技能根 | `Path.join(VfsRoots.skillRoot(...), name)` |
| `lib/screens/skills/SkillsSettingsScreen.tsx:223` | 技能导出目录 | `Path.join(VfsRoots.skillRoot(...), name)` |
| `lib/service/chat/chat-link-nav.ts:49-53` | `${root}${target}` | `Path.join` |
| `lib/hooks/vfs/useVfsFileManager.ts:169-174` | 根前缀切片 + 逐段回拼 | `relativePath` / `Path.join` |

`lib/manager/vfs-entry.manager.ts:92`（`p.rootPath ?? path`）保持 `workplace(rootPath)` 调用，不改。

**桌面端界面进程 `apps/desktop/renderer`（13 行根路径模板 + 1 处字面量，全部改调 `ipcVfsResolveRoot`；技能根传 `scope: "skills"` 加 `skillDomain` 加项目编号）**

`features/chat/FileReferencePicker.tsx:55`、`features/chat/ChatComposer.tsx:170`、`features/skills/NewSkillModal.tsx:164,165`、`features/settings/SkillsManageView.tsx:179,180`、`features/settings/SkillDetailView.tsx:225,241,242`、`layout/PreviewPane.tsx:76`、`providers/ShellNavProvider.tsx:222,346,347`（模板）与 `:348`（`"/workplace"` 字面量）。其中 `ShellNavProvider.tsx:344-356` 的整条候选根探测由 `ipcVfsResolveChatLink` 取代。

**桌面端主进程 `apps/desktop/src/main`（3 处纯拼接 + 1 处规则迁移根推导 + 3 处反推 + 2 处手写取父目录 / 文件名）**

`ipc/handlers/sessions.ts:122`、`ipc/handlers/vfs.ts:84`、`services/session-prompt-input.service.ts:76-77` 改调 `VfsRoots`；`ipc/handlers/vfs.ts:280-285` 改调 `remapRuleRootAfterRename`；`ipc/handlers/workplace.ts:31`、`ipc/handlers/vfs.ts:78-82,316` 改调两个反推函数并保持各自的精确判定；`ipc/handlers/vfs.ts:68-70`（`parentDirOf`）与 `:454` 改调 `Path.dirname` / `Path.basename`。

**核心层内部**：`bootstrap/chat/chat-service-factory.ts:206`、`bootstrap/session-fs/create-session-fs-service.ts:52`、`service/agent/impl/run-agent-turn.service.ts:978,1420`、`service/agent/impl/agent-runner.service.ts:168`、`domain/manager/chat/project-lifecycle.manager.ts:29,101-105`、`domain/manager/maintenance/purge-deleted.manager.ts:51,58,154-162`、`domain/manager/template/initialize-session-workspace.manager.ts:36,42,43` 与 `push-session-workspace.manager.ts:28-29`、`domain/repo/tool/overflow-sink.ts:104`、`domain/component/vfs/agent-allowed-paths.ts:21-25`、`domain/component/vfs/import-target-context.ts:20,25`（`sessionFromPath` 并入 `VfsRoots`）、`domain/repo/agent/impl/file-based-agent-definition.repository.ts:23,26`。

### 8.2 显示位置

| 位置 | 现状 | 改成 |
|---|---|---|
| 手机 `lib/screens/files/FileHistoryScreen.tsx:155`（标题）、`:71`（还原确认） | 整条绝对路径 | `VfsRoots.relativeToOwningRoot(path)`，`null` 时显示 `Path.basename` |
| 手机 `lib/screens/skills/SkillDetailScreen.tsx:146` | `path.slice(skillRoot.length)` | `Path.relative` |
| 手机 `lib/hooks/vfs/useVfsFileManager.ts:166-177` → `VfsFileManager.tsx:161-163` | 前端切片算面包屑 | 条目的 `relativePath` + `service.relativePath` |
| 手机 `lib/hooks/vfs/useVfsEntryActions.ts:112` | 受保护路径提示带绝对路径 | `relativeToOwningRoot`，回退文件名 |
| 桌面 `features/workspace/FileHistoryModal.tsx:149,160` | 整条绝对路径 | `ipcVfsPath` 的 `displayRelative`，`null` 时显示 `basename` |
| 桌面 `features/chat/FileReferencePicker.tsx:126-127` | 裸显示当前目录全路径 | `ipcVfsPath` 的 `relative`（相对浏览根） |
| 桌面 `layout/PreviewEditorTabs.tsx:38` | 删除态标签悬停标题是整条路径 | `ipcVfsPath` 的 `displayRelative` |
| 桌面 `providers/ShellNavProvider.tsx:311,436`、`App.tsx:273-276` | `slice` 取文件名、手写拼接 | 行数据带出的 `name`；裸路径入口调 `ipcVfsPath` 的 `basename` / `join` |
| 桌面 `layout/PreviewPane.tsx:76-77`、`features/chat/FileReferencePicker.tsx:93`、`features/workspace/WorkspaceTree.tsx:278`、`workspace-actions.ts:190`、`preview-utils.ts:10` | 前缀判定、上级目录、取名字 | `ipcVfsPath` 的 `relative` / `dirname` / `basename`，行数据的 `name` |

不露内部段、不用改的：树缩进深度。

### 8.3 截取、换算与拼接（守卫管不到，靠清单验收）

手机：`useVfsFileManager.ts:166-177`、`SkillDetailScreen.tsx:146`、`FileEditorScreen.tsx:44-46`（换调核心层反推，口径有意放宽见 §5.4）、`chat-link-nav.ts:49-53` 与 `probeFileIn` 的父目录切片（:55-60，改 `Path.join` / `Path.dirname`）、`lib/common/vfs-row-mapper.ts:33`（`ParentDir.orNull` 迁走）、`lib/repository/impl/vfs-io.repository.ts:197-199`（改 `Path.basename`）、`lib/manager/vfs-move-path.ts:6-37`（工具函数删除）。
桌面主进程：`handlers/vfs.ts:68-70,78-82,280-285,316,454`、`handlers/workplace.ts:29-31`。
桌面界面：`utils/vfs-path.ts:2-11`（整个工具删除）、`features/workspace/workspace-actions.ts:79,107-108`（新建与改名的新路径改 `ipcVfsPath` 的 `join`）、`features/workspace/vfs-tree-dnd.ts:36-59` 与 `workspace-batch-dnd.ts`（移动目的地工具函数删除，改 `join`）、`features/chat/chat-link-route.ts:64-73`（整条探测搬主进程）、`providers/ShellNavProvider.tsx:311,344-356,436`、`layout/PreviewPane.tsx:76-77`、`App.tsx:273-276`。

## 9. 兼容与回归

- **不改数据**：绝对路径仍是存储与回传的键；`relativePath` 是纯增量的展示字段，不落盘、不进回滚快照（`restore-mutating-path-heads` 只抽 `path` 与 `version`）、不进云同步。
- **没有数据库迁移**，不升结构版本。
- **IPC 是内部契约**：主进程与界面进程同包发布，新增三个通道、现有带路径的请求形状都不改，不需要兼容旧界面。
- **行为必须不变、且有测试的六处**（见验收 7）：全部文件页 / 全库树下操作会话工作区文件仍走会话写入通道；改名后目录规则迁移根不变；规则快照刷新仍只在精确等于会话工作区根时触发；zip 默认文件名规则不变；zip 导出的模型可见错误码不变；`rootPath === "/"` 时列目录不含根行自己。
- **有意的行为变化一处**：手机从全部文件页打开会话元数据文件并保存，改后走会话写入通道。
- 手工冒烟（真机 / 桌面各一次）：项目工作区面包屑、会话工作区面包屑、文件历史标题与还原、技能详情页路径、`@` 引用文件的当前目录文字、从聊天链接跳进文件并返回（两端）、**从全部文件页打开一个会话文件并保存**、**桌面在全部项目视图的全库树里改、删、改名一个会话文件**、**桌面批量导入文件到会话工作区**、桌面端改名一个带目录规则的目录、桌面端导出一个项目工作区（默认文件名仍是 `workplace.zip`）与一个项目根本身（默认文件名是项目名）、桌面新建 / 重命名文件与目录、桌面拖拽移动文件、技能 zip 新建与导入（两端）。

## 10. 风险与未决项

| 项 | 说明 |
|---|---|
| 桌面改动面比预想大 | 界面约 25 处、主进程 9 处、三个新 IPC、DTO 字段、删一整个界面路径工具；首次给界面进程构建加冒烟 |
| 界面进程每条路径计算多一次 IPC 往返 | 新建、拖拽、改名等本来就要发 IPC 的操作，多一次往返在交互上感知不到；面包屑等高频显示用的是 DTO 带出的字段，不走 IPC |
| `relativePath` 设为必填 | 核心层十余个测试文件的条目字面量、两端测试夹具、桌面 DTO 都要补；选必填是为了不出现「有的条目有、有的没有」 |
| `ParentDir` 迁移的编译窗口 | 核心层删文件的同时手机端 `vfs-row-mapper` 要跟着改，放同一条提交（§11） |
| 组件层跨功能引用 | 技能组件引 `vfs-roots.ts`，按已有四处先例办理，依赖单向（技能 → 路径根）；「同层不互引」是否给纯函数放开，留给用户另定 |
| 后续独立项 | 桌面「全部项目」全树视图露出内部段；提示词预览是否换相对显示（产品口径）；模型层两个接口文件的归位 |
| 需要用户过目的设计决定 | §2 四条细化；`Path.relative` 恒等返回空串；保留 `workplace(rootPath)` 底层入口；反推下沉而不是删除；桌面用三个 IPC 覆盖界面全部路径计算、现有带路径的请求形状不改；`listDir` 新增「只接受子树内目录」的限制；手机会话元数据文件的保存通道有意放宽 |

## 11. 实施顺序

1. 核心层：`Path` 三函数 → `VfsRoots` 十四函数（技能根并入）→ 列目录加 `relativePath`、两个 `relativePath` 方法、`listDir` 子树限制、`FsCommandResult.entries` 收窄 → 核心层内部调用点收编 → `ParentDir` 调用方迁走并删文件（撤出口与手机端 `vfs-row-mapper` 的改动放同一条提交，不留编译断档）→ 删散落替代品。每步跑核心层测试。
2. 手机端（可与 3 并行，无共享文件）：runtime 加 `forProject` / `forSession` → 13 处调用点 → 显示位置 → 删 `vfs-move-path.ts` 工具函数 → 守卫测试 → 全量测试与打包冒烟。
3. 桌面端（可与 2 并行）：三个新 IPC 与 DTO 字段 → 界面根路径站点 → 删 `utils/vfs-path.ts`、改新建 / 改名 / 拖拽 / 聊天链接 → 主进程收编与反推下沉 → 显示位置 → 守卫测试 → 类型检查、测试、界面构建冒烟。
4. 手工冒烟；更新 `nm-rn-style` 里涉及路径的约定；port 注释写上「根路径不许自拼」。

## 12. 审查记录

| 轮次 | 结论 | 意见 |
|---|---|---|
| 1 | 不可开工 | `relativePath` 参照点未定、技能根无接口、桌面 IPC 契约缺失、守卫扫描范围未定、无验收与测试计划。已闭合 |
| 2 | 不可开工 | 反推不能删只能下沉、桌面界面进程不许引用核心层、`workplace(rootPath)` 任意根入口须保留、`VfsRoots` 缺中间层级根、`ParentDir` 的处置、`Path.relative` 恒等语义、zip 错误码。已闭合（其中「`ParentDir` 被迁移引用」是误判，第 3 轮纠正） |
| 3 | 不可开工 | 桌面界面进程的「根 + 名字」拼接与聊天链接探测没有载具；`ParentDir`「因迁移引用保留」前提为假，应整文件删；`sessionContextOfPath` / `projectIdOfPath` 替换会让两处精确判定与手机回退悄悄变宽；`workplace.service.ts:203` 机械替换会让根行变成自己的子项；`relativeTo` 不该进仓储共用的选项类型；`listDir` 列子树外目录时必填字段无解；清单漏项若干。已在 §5.1–§5.4、§6–§11 闭合 |
| 4 | **可开工**（用户裁定：无 P0 即放行，不再复审） | 无 P0。剩余 P1/P2 已直接写进方案：桌面渲染期同步站点改 effect 存 state、布尔前缀判定允许留在前端、聊天链接意图识别留界面、技能根并入 `VfsRoots` 避免模块环、行数据补 `parentPath`、`dropTargetDir` 保留、`ipcVfsPath` 加 `hasPrefix`、两个 `relativePath` 方法是同步纯方法、`Path.resolve` 本次不加、导出清单快照测试进计划、`remapRuleRootAfterRename` 口径有意收紧。未再复审，实施中以代码为准 |

第 4 轮之后不再派复审（用户 2026-12-06：「无 P0 就行」）。方案里 §10「需要用户过目的设计决定」各条按主代理的取舍执行，实施中如与代码现实冲突以代码为准并回写本文件。
