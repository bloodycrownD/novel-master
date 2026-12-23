---
date: 2026-12-21
topic: skills 管理器重写（设计讨论 + 落地）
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

## user

（点评上一版设计）`SkillDomain` 不就是 `"global" | "project"` 类型？`listByDomain` 改名 `queryByParam`；`LongTaskHooks` 是干嘛的？`queryByLocation` 有需求吗，不该按 skill name + domain 查吗？`writeEntrySource` 不就是 `updateByParam`？让参考项目命名习惯。取全部条目不要 repo 引 repo，建议另写 SQL 或在 manager 编排；manager 的名字风格也不对。

## assistant

- 答复：`SkillDomain` 是已有类型别名（`api/model/skills/skill.schema.ts`），`SkillLocation` 已有 `domain + projectId? + name`；`LongTaskHooks` 是 `api/common/cancel/abort-scope.ts` 的长任务取消/让路钩子，挂在服务 `listSkills(scope, hooks?)` 上，不进仓储。
- 命名按项目习惯改：仓储 `SkillPort` / `SkillRepository`（`skill.port.ts` / `skill.repository.ts`）；参数对象 `SkillQueryParams { domain, projectId?, name? }`、`SkillChanges { domain, projectId?, name, source }`；方法 `queryByParams`、`updateByParams`（返回改到行数）；DO `Skill` 放 `internal/domain/model/skills/skill.ts`；删 `queryByLocation`、`listByDomain`、`writeEntrySource`。
- 数据访问改为技能仓储自带 mapper（`resources/sql/mapper/skill.mapper.xml` → `internal/generated/sql/skills/skill.mapper.generated.ts`），直接查/写 `vfs_entry` 与 `vfs_content_blob`，不 repo 引 repo；解压复用 `ZlibCodec`；不写 revision/不动 `head_version`。
- 管理器公开方法名一律沿用现有 `SkillService`（listSkills / effectiveSkills / setDisabled / updateSkillInfo / deleteSkill / moveSkill 等），只换内部取数与去掉注册表同步。

## user

「LongTaskHooks这种入参不能改成InFlightRequest返回吗？我觉得终止不要在传入签名体现，应该在返回值上体现」「公开方法名一个不改？我说了要改，这tm是重写，而且很多方法很冗余」。

## assistant

- 取消改为返回值表达：`queryByParams(params)` 返回 `InFlightRequest<Skill[]>`（`result: Promise<Outcome<Skill[]>>` + `abort()`），去掉 `hooks?: LongTaskHooks` 入参；调用方 `await req.result`，要取消就 `req.abort()`（参照 McpService.refreshTools / ModelService.fetchByProviderId / DuckDuckgoManager.run）。
- 服务面收成 8 个方法：`queryByParams`（原 listSkills）、`effectiveByProjectId`（原 effectiveSkills）、`readFile` / `writeFile`（原 readSkillFile / writeSkillFile，改参数对象）、`previewZip`、`create`（合并 createSkillDoc + importSkillZip，source 判别 doc/zip，返回 void，删 SkillImportOutcome）、`updateByParams`（合并 setDisabled + updateSkillInfo + moveSkill，changes 带 location / newName / description / displayName / disabled / moveTo）、`deleteByParams`（原 deleteSkill）。删 `assertSkillNameNotReservedForCreate`（UI 未调用，校验留在 create/writeFile 内部）。
- DO `Skill` 放 `api/model/skills/skill.ts`（对齐 WebsiteSite / McpServer），服务直接返回 `Skill[]`；删 `SkillListItem` / `SkillSummary`；`SkillChanges` 改为服务面统一补丁对象。
- manager 公开方法名与服务一一同名；repo 仍是 `SkillPort` / `SkillRepository` 的 `queryByParams` / `updateByParams`（自带 mapper 直读 vfs_entry / vfs_content_blob，不 repo 引 repo）；表与 front matter schema 口径不变（不建表、drop skill_register、status 弱校验）。
- 两端 IPC / mobile service handle / 屏幕调用点按新方法名改；会话技能面板开关改传技能自身位置。

## user

改名 `effectiveByProjectId` → `queryValidSkillByProjectId`；`readFile`/`writeFile` 很奇怪，update 不包含 SKILL.md 吗？`previewZip` 又是干什么的？`previewZip` 改 `insert` 吧；`SkillWriteFileParams` 哪里来这么多 params，用 do / changes 就行；`SkillZipScanner.preview` 又是干嘛的，不是 repo 吗，怎么不直接重写或删除？

## assistant

- 服务面再收到 6 个方法：`queryByParams`（InFlightRequest<Skill[]>）、`queryValidSkillByProjectId`（合并视图 EffectiveSkill[]）、`insert`（原 create，模板新建 / ZIP 导入二合一，返回 void）、`updateByParams`（SkillChanges 含 `source` 更新 SKILL.md 原文、字段、disabled、newName、moveTo）、`deleteByParams(location)`、`previewZip`（只读预检，选 zip 后新建弹窗预填用，不落盘）。
- 去掉 `readFile` / `writeFile` 及对应 params 类型：SKILL.md 内容放 `Skill` DO（`source`、`version`），更新走 `updateByParams.source`；辅助文件是普通 VFS 文件，桌面端改用 VFS IPC（手机端本来就是 VFS 文件浏览器）；核心工具 / 附件读取用 `queryByParams` 拿 DO 的 `source`；seed 走 manager 内部通道。
- 参数类型收成 `SkillLocation`（既有）、`SkillQueryParams`、`SkillInsertParams`、`SkillChanges`；不再有 Read/Write/Create/Info/Move 各自的 Params。
- `SkillZipScanner` 不是 repo，是旧 component 纯函数；本次删除该文件，ZIP 解析/预检逻辑并进 `SkillsManager` 内部供 `previewZip` 与 `insert` 共用；`NewSkillDoc` 模板拼装一并并进 manager。`SkillFrontMatterParser` / `Rewriter` 保留（迁移与重写多处共用）。
- 表 / 迁移 / front matter status 弱校验口径不变。

## user

`previewZip`？什么预检不预检，不涉及 io，这是组件的活，app 导入 zip 后解析，然后展示，与后端有什么关系？

## assistant

- 承认：zip 解析是纯组件，不归服务/manager/IPC。`SkillService` 去掉 `previewZip`/`previewSkillZip`，收成 5 个方法：`queryByParams`、`queryValidSkillByProjectId`、`insert`、`updateByParams`、`deleteByParams`。
- 纯解析放对外 model 组件：`api/model/skills/skill-zip.ts` 导出 `SkillZip.parse(bytes): Result<SkillZipInfo, AppError>`（类型由 `SkillZipPreview` 改名、字段不变：name/description/skillMd/fileCount/valid）；`SkillFrontMatterParser` 从 `internal/domain/component/skills` 迁到 `api/model/skills/skill-front-matter.ts` 同一份，内部 repo/manager/迁移与纯解析共用；旧 `SkillZipScanner` 删除。
- app 流程：拉取 zip 字节（桌面 `ipcVfsZipPick`、手机 `pickImportBytes('zip')`）→ 本端直接 `SkillZip.parse(bytes)` 解析并预填表单，无 IPC/服务调用；确认后 `insert({source: {kind:"zip", bytes}})` 后端再 `ZipParse.parse` 全量落盘。桌面经 `shared/logic/skills` 再导出，手机直接 import `@novel-master/core/model/skills`。
- 删桌面 `SKILLS_PREVIEW_ZIP` 通道/handler/client/`SkillsPreviewZipRequest`/`SkillZipPreviewDto`，删 mobile `SkillsServicePort.previewSkillZip` 句柄。

## user

「这回差不多了，开工吧」

## assistant

- 落地核心包：`Skill` DO 与纯解析 `SkillZip.parse` / `SkillFrontMatterParser` 收进 `api/model/skills`；`Skill` 新增 `version`，服务导出 5 方法（`queryByParams` 返回 `InFlightRequest<Skill[]>`、`queryValidSkillByProjectId`、`insert`、`updateByParams`、`deleteByParams`）。
- 自建技能仓储：`SkillPort` / `SkillRepository`（`skill.mapper.xml` → `SkillSql`），直查 `vfs_entry` 与 `vfs_content_blob`，固定根 `/meta/skills`、`/projects/{pid}/meta/skills`；只按 SKILL.md content_hash 批量取正文；更新只插内容 blob 并改 entry 的 content_hash/mtime，不写 revision、不动 head_version。
- 去掉 `skill_register` 概念与全部连带（SQL DDL / mapper / 端口 / 实现 / GC / db-maintenance / purge-deleted / project copy）；新增 `skill-register-drop-v1` DROP TABLE 迁移并 bump `SCHEMA_BOOT_VERSION=32`；历史 `skill-register-v1` 保留。
- front matter `status` 弱校验：仅字符串 `disabled` 为禁用，其他值/缺省按启用，不判无效；`SkillFrontMatterRewriter` 支持写 `status`；启用写回 `status: enabled`。
- `SkillsManager` 重写为 5 个公开方法，拆掉旧管理器冗余；内置技能 seed 走 `queryByParams` + `updateByParams(source)` / 直接 VFS 写；核心内部（skill tool、attachment hydrator、agent turn、prompt preview）改新 API。
- 两端：桌面 IPC 通道/客户端/共享类型同步改名（`ipcSkillsQuery/Insert/Update/Delete/Effective`）；`SkillDetailView` 的 SKILL.md 保存走 `updateByParams(source)`、辅助文件走 VFS；新建/导入用纯 `SkillZip.parse` 预检；手机端服务迁到 `src/api/skills/skills.service.ts`（按规范路径落位）；`SkillPanelScreen/SkillFormScreen/SkillsSettingsScreen` 改新接口；无效技能不显示启停开关。
- 顺手清掉门禁里基线的 IIFE/throw-audit 旧站点（具名本地函数 / `nm-throw: keep`），相关文件名字注释同步；核心包/桌面/手机 typecheck 与全部门禁通过。未跑旧 skills 测试（按负责人此前「不用管测试」口径）。

## user

「queryByParams(params: SkillQueryParams): InFlightRequest<Skill[]> 话说skill查询为什么要可终止？就简单的select也不卡吧？」

## assistant

- 同意：技能查询是本地 SQLite 聚合查询，原 InFlightRequest 的 abort 只在 await 后丢弃结果，无法中断 SQL，且全仓无调用方实际 abort。
- 改成普通 `Promise<Result<Skill[], AppError>>`：SkillService 端口/实现、SkillsManager、技能窄切片接口（attachment/agent-runner/builtin-tool-context）与桌面 IPC、手机 skills.service/页面调用点全部去掉 `.result` 与 Outcome 分支；核心/桌面/手机 typecheck、核心 build 与全部门禁通过。

## user

「这两个validator直接抽到组件不好吗？而且我看 SkillName.validate(name);改成返回Result就完全没有抽这个func的必要了，而且我感觉好像还有一些其他validor也不是返回Result，导致一些没必要的二次封装」

## assistant

- 新增组件 `internal/domain/component/skills/skill-location.validator.ts`（`SkillLocationValidator.rootOfDomain`），经理和 `SkillRepository` 原本各自重复的根解析/缺 projectId 校验统一收进组件。
- `SkillName.validate` / `validateDisplayName` 改返回 `Result<void, AppError>`（失败为 `SKILL_INVALID_NAME` 带 descriptor；displayName 可带 skillName）；经理删掉 `assertValidSkillName`，四处改直接调用 `SkillName.validate`；桌面 shared/logic 和手机表单改消费 Result + `ErrorMessage.userOf`。
- 核心/桌面/手机 typecheck、核心 build、全部门禁通过；旧测试仍按此前约定未改。

## user

「统一吧」（回应上一轮提到的 `VfsEntryNameValidator` 与 `SkillPathsResolver` 也统一成 Result）

## assistant

- `VfsEntryNameValidator.validate` / `validateRelativePath` / `assertValid` 全返回 `Result<void, VFS_INVALID_NAME AppError>`，错误带 descriptor + path；删掉重复且未使用的 `validatePathSegments`；`VfsEntryNameValidation` 公共类型与文件退役。
- `VfsService.validateEntryName` 端口/实现/手机端薄转发改为 `Result<void, AppError>`；桌面 `shared/logic/vfs` 的 `validateVfsEntryName` 改 `Result<void, string>` 经 `ErrorMessage.userOf` + `coreT` 翻译；桌面 App / workspace-actions 与手机 VfsFileManager 调用同步 `.error` / ErrorMessage 取原因。
- `SkillPathsResolver.resolveRelPathCore` 改名 `resolveRelPath` 并返回 `Result<string, SKILL_INVALID_PATH AppError>`（empty / dotdot / escape descriptor，Path.normalize 失败原样透传），`fs-command.manager` 改读 `.value`。
- 核心/桌面/手机 typecheck、核心 build、全部门禁通过；旧测试仍按之前口径未改。

## user

Skill DO 的 `files`（目录清单）完全没用还把 repo 搞复杂：skill tool 与编辑页只关注 SKILL.md，其他文件走文件管理器。

## assistant

- `Skill` 去掉 `files`；仓储 SQL 改为 `path GLOB {root}/* OR path GLOB {root}/*/SKILL.md`（点名时落到具体技能），只收一级目录行与 SKILL.md 行，不再遍历整棵子树。
- `skill` 工具输出去掉 `files` 与「附属文件」文案，format-tool-output 同步删掉清单渲染。
- 桌面 `SkillDto` 去掉 `files`；桌面技能详情页删掉左侧文件列表、新建/删除辅助文件，改为只用 `source` 看改 SKILL.md，保存走 `ipcSkillsUpdate`；对应样式删除。
- 核心包/桌面/手机 typecheck 与门禁通过；旧测试里对 `files` 的断言未改。

## user

技能仓储查询写得乱：行类型判断、截名字、分步查正文都在 TS 里，应该在 SQL 里 where + join 一次查完。

## assistant

- 改成一句 `querySkills`：技能目录行左连 `SKILL.md` 文件行再左连 `vfs_content_blob`，`substr(d.path, length(rootPrefix)+1)` 直接出 name，`ORDER BY d.path` 出序；缺入口文件/正文的列自然为 NULL。
- 仓储循环只剩：列空 → `new Skill(name, domain, projectId, version)`；否则解压 → `new Skill(..., source, parse(source))`。删掉 `queryContents` 与桶归并、TS 排序。
- 教训：上一轮改了 XML 没重新生成 mapper（生成物仍是 rootPath 版本，运行期会错），这次 `gen:sql-mapper` 后用内存 SQLite 冒烟过；以后改 mapper XML 必须重跑生成。

## user

insert 不该把模板新建和 ZIP 导入按 `source.kind` 硬混在管理器里；统一成 `files[]`（path + content）：人工新建只有一条 SKILL.md，导入多几条。

## assistant

- `SkillInsertParams = { location, files: readonly SkillFile[] }`（`SkillFile = { path, content }`），删掉 `source` 联合与 description / displayName 入参。
- 管理器 `insert` 只剩：校验名 → 查重 / 保留名 → 必须含 SKILL.md → 逐条 `SkillPathsResolver.resolveRelPath` 校验相对路径 → `vfsImportManager.replaceSubtree` 落盘。
- ZIP 解码与校验（__MACOSX / .DS_Store、路径、目录条目、重复、UTF-8 往返）整体搬进纯组件 `SkillZip.parse`，结果带 `files`；front matter 重写器迁到 `api/model/skills` 对外导出；新增纯 `SkillDoc.create` 拼人工新建的 SKILL.md。
- 两端表单自己拼 `files`：手进 `SkillDoc.create`；导入用解析出的文件，表单值与包内不同时本地重写 SKILL.md 的 front matter。桌面 `SkillsInsertRequest`、手机 `SkillImportPayload`（去掉 bytes）同步。
- 丢弃旧规则：zip 内 `projects/` 前缀拒绝（相对技能目录后无意义）；zip 空目录不再保留（只按文件推导目录）。

## user

`assertSkillNameNotReservedForCreate`（内置名保留门）删掉；`assertSkillNameFreeForCreate` 只有一处引用，内联。

## assistant

- 内置名保留门拆除：seed 的规则是「技能在且台账版本不落后就不写」，用户自建同名技能不会被覆盖，这道门没有存在理由；连带退役错误码 107007 与 `error.skill.builtin_name_reserved`（yaml / keys / catalog 同步重生成）。`BUILTIN_SKILL_NAMES` 保留，仍用于「内置全局技能不可改名 / 移动」。
- 同名查重内联进 `insert`（项目域缺 projectId 报错 → `queryByParams` 查到即 SKILL_ALREADY_EXISTS）。

## user

`updateByParams` 写复杂了：改名和移动本质都是改技能目录前缀；`moveTo` 改成 `newLocation`（和 location 同形），要求目标位置没有技能；名字校验不用到处写。

## assistant

- `SkillChanges`：`newName` + `moveTo` 合并为 `newLocation?: SkillLocation`；`SkillMoveTarget` 删除。
- 管理器 `updateByParams` 重排：查当前技能（顺带校验名）→ `newLocation` 与当前位置不同才算换位置（校验新名、全局内置技能拒绝、目标位置 `queryByParams` 查到即拒）→ 展示名查重 → 由 `baseSource` 推导要写的 SKILL.md（name 随 target.name 走）→ 事务里 `mv(oldDir, newDir)` 再写正文。删掉 `finalDomain / finalProjectId / finalName / finalLocation` 那套中间量、路径比较的重复根解析和事务内二次查重。
- 两端调用同步：桌面 `SkillsUpdateRequest.newLocation`、改名弹窗；手机改名 `{...editTarget, name}`、换范围 `{...to, name}`。
- `SkillLocation / SkillQueryParams` 形似但保留：后者 name 可选、用于查询条件。

## user

`SkillQueryParams` 和 `SkillLocation` 长得一样，查询的 param 也换成 location。

## assistant

- 删除 `SkillQueryParams`，改为 `SkillLocationFilter = Omit<SkillLocation, "name"> & { name?: string }`（唯一差别：name 可省，省了列整域）。
- 技能查询方法统一改名 `queryByLocation(location)`：服务端口/实现、管理器、仓储、seed、agent-runner / 内置工具上下文 / 附件 hydrate 的窄切片、skill 工具、桌面 IPC handler、手机服务与三个技能页。

## user

`skill-entry-file.ts` 与 `builtin-skill-names.ts` 两个常量合并；`EffectiveSkill` 和 `Skill` 没区别。

## assistant

- 合并为 `api/model/skills/skill-constants.ts`（`SKILL_ENTRY_FILE` + `BUILTIN_SKILL_NAMES`），两个旧文件删除，引用改路径。
- `EffectiveSkill` 退役，合并视图直接返回 `Skill[]`：`Skill` 新增 `overridden`（只在合并视图里为 true）与派生 getter `effective = valid && !disabled`；`disabledByGlobal` 随之删除（桌面 DTO 同步）。
- `Skill.with(patch)`（`SkillPatch` = disabled / overridden）用于合并视图标 overridden 与手机端开关乐观翻转——类实例不能靠对象展开复制（会丢原型上的 getter）。
- `EffectiveSkillsCalculator.compute` 改普通 for 循环；`resolveRef` 入参改 `Skill[]`；core 窄切片、两端类型同步。

## user

`updateByParams` 为什么还这么复杂？展示名不是唯一键；操作对象应该是 Skill 实体而不是文件；实体与文本之间只是一个 converter；各种防御性检查多余。

## assistant

- 写接口统一为「交 Skill 实体」：`insert({ skill, files? })`、`updateByParams(location, skill)`（location 是现位置，skill 是改后实体；位置变了搬目录，再整篇替换 SKILL.md）。
- 新增 `SkillText.from(skill)`：实体 → SKILL.md 文本（只重写 name / description / displayName / status 四行，无效技能原样返回）；反向就是 `SkillFrontMatterParser.parse`。两者都从 `@novel-master/core/model/skills` 导出。
- `Skill.with(patch)` 可改字段放宽到 name / domain / projectId / description / displayName / disabled / overridden。
- 拆掉的防御：空变更短路、展示名查重、全局内置技能不可换位、无效技能不可启停、写 0 行复查；错误码 107008 / 107010 / 107011 与三条文案退役。唯一保留：目标位置已有同名技能。
- 教训：Edit 脚本 heredoc 过长会被截断，改用 Write 落到 `C:/Users/BLOODY~1/AppData/Local/Temp` 再执行；改 mapper XML 必须重跑 `gen:sql-mapper`。
- 后续待办（用户已定方向）：VFS 导入导出加「开始 / 结束」事件，手机端 `vfs-io.service` 暴露订阅，界面只做全局加载条，不做进度、不拆同步计算。

## user

导入导出才是最需要事件订阅的（会话 / 项目是伪删除，耗时不长）；只要加载条，目标是导入导出不卡界面。技能的 zip 导入导出也一样。zip 解析改成异步即可，用 promise 处理加载条不麻烦。子代理一律异步派。

## assistant

- 核心包新增 `VFS:IMPORT_STARTED / IMPORT_FINISHED / EXPORT_STARTED / EXPORT_FINISHED` 四个事件（`event-types.ts` + `EventPayloadMap`，负载 `{ path }`），由服务层发布：`DefaultVfsIoService` 用 `transfer(kind, path, run)` 包住五个导入导出方法（finally 里发结束）；核心 `SkillsService.insert` 带附加文件（ZIP 导入）时发导入事件。技能 ZIP 导出走的就是文件树导出，自动覆盖。
- 手机端：`api/vfs/vfs-io.service.ts` 订阅四个事件统计进行中数量，暴露 `subscribeTransfers(listener)`；全局宿主 `shell/providers/VfsTransferHost.tsx` 挂在 App 根（与 ToastHost 平级），hook `lib/hooks/vfs/useVfsTransferActivity.ts`，文案 `ui.common.processing`，`pointerEvents="none"` 不挡点击。页面内原有的 `VfsTransferBanner` 保留。
- `SkillZip.parse` 改成 async：动手前和每 64 个条目让出一次线程（`setTimeout(0)`）。手机端 `skills.parseZip(bytes)` 包住它并在前后发导入事件，`use-skill-zip-pick` 改调它；桌面端 `NewSkillModal` 加 `await`。
- 手机端技能服务的依赖统一走私有 getter（vfsIoService / vfsIoDocumentManager / projectService / eventBus），`exportZip` 默认文件名逻辑内联。
- 桌面端没做全局加载条（导入导出在主进程，本来不卡界面）。
- 已知限制：`ZipParse.parse` 的解压本身仍是一次同步计算，让出只发生在条目之间。
- 工具教训：Python 脚本里成段的中文三引号替换串容易写坏，少量改动直接用 Read + Edit 工具更稳。

## user

事件和 service 不直接关联，手机端专门做一个 EventService 管理监听，不要零散在各个服务里；只集中手机端的监听，核心包发事件不动。

## assistant

- 新增 `apps/mobile/src/api/event/event.service.ts`：`subscribeProjectChanges` / `subscribeSessionChanges` / `subscribeTransfers`（三个 `ChangeNotifier`，和项目 / 会话服务原来同一个写法）+ `active` 只读属性（构造期挂四个导入导出事件计数）。它是手机端唯一直接订阅核心事件总线的类。
- 项目、会话、导入导出三个服务变回纯转发，各自的 `changes` / `subscribeChanges` / `subscribeTransfers` 删除；容器与服务登记表加 `eventService` 行；调用点（useChatTabScope、useSessionList、useVfsTransferActivity）改 `Container.get('eventService')`。
- 口径沉淀：手机端服务只做薄转发；界面订阅走 EventService；另存为、选文件是界面动作，界面自己调系统文件管理器（`skills.exportZipToFile` 已删，界面分两步调）；发事件留在核心包动作发生处。手机端 `skills.parseZip` 仍是发事件的一侧（为了让加载条盖住解析阶段）。
- 脚本教训：按 ASCII 标记删行块时，`rfind` 到的「上一行」可能不是注释而是相邻 import，删完必须回读文件头核对 import。

## user

skill / agent 可以有版本：VFS 工具编辑它们时本来就会产生版本。给 skill 的 update 加一次 vfs version manager record 即可（一行）；agent 同样。下个任务：重写 agent 管理器，参考 skills 风格；agent 文件格式与路径不变、general 与「项目层同名展示名覆盖全局」规则保留。

## assistant

- `SkillManager.updateByParams` 事务内：仓储替换正文后调 `vfsVersionManager.record([newDir + "/SKILL.md"], "user", "valid")`。`record` 以 entry.contentHash 与最新 active 修订比较：相同不多出版本只对齐 head，不同则取全局 max+1 起新修订并推进 entries 的 head_version/content_hash/mtime。所以自建仓储写入后补一次 record，版本号安全（全局取号，不是 head+1）、历史连续。
- skill 的 insert 走 vfsImportManager.replaceSubtree 本身已 record；rename/move 后在新路径 record 会自然开新版本。
- agent 重写将以同样方式处理：update 后 record。等用户给开工信号。

## user

（评审 `agent.manager.ts`，提交 b0534c12b）逐条意见：`validName` 箭头函数改私有方法；单行 `if` 要带大括号；`queryMergedByProjectId` 用一个 Map（先全局后项目，项目自动覆盖）；`getByProjectId` 签名与含义不符——应拆成只查项目层、只查全局层两个方法，project 查不到就没有；`prepareForWrite` 用 zod 更方便；删除里的 `state` 是什么；`createBlank` 空白 agent 不该在后端落库，应是前端表单。另外两个被否决的想法：VFS `locked` 只读保护（回滚，嫌像权限系统，可能改权限位，日后再议）；skill/agent 编号全局唯一以去掉合并（放弃，比覆盖更麻烦）。

## assistant

- 合并清单：`Map` + 私有 `mergeKeyOf`（有效条目取展示名，无效条目 `#层:id` 各占一格不参与覆盖）+ `isGeneral`。
- `getByProjectId` → `getFromProject(projectId, agentId)` / `getFromGlobal(agentId)`，各只查本层、不回落；共用的「有效取定义否则 AGENT_NOT_FOUND」收成私有 `validDefinitionOf`。两层解析挪到调用方：`AgentRunShared.resolveDefinitionForProject`（先全局兜底、带 projectId 再取项目层有效定义），`AgentProjectResolver` 与 `resolveCurrentDefinition` 调它；桌面 `chat-prompt-tokens` 两步调用；其余原传 `undefined` 的调用方改 `getFromGlobal`。命名未用 `getFromDomain`（agent 的层叫 layer，domain 在技能域含全局与项目，指代不清）。
- `prepareForWrite`：删掉手写补 `prompts.persist/dynamic` 默认值（schema 已 `.default({})`，缺 prompts 由写入门禁拒绝）；name trim 挪进 `agentDefinitionSchema.toWire`。行为变化：完全不带 `prompts` 的定义现在报 `prompts_shape` 而非静默补空。
- `state`：持久状态里的「当前选中智能体」指针；删到当前选中的要重置，否则指针悬空、每次跑回合报找不到。保留。
- `createBlank` 从核心（管理器/服务/端口）与两端删除：点「新建」不发请求，两端在本地构造 `Agent` 草稿（`agent-${Date.now()}`、global、`AgentDefault.build(name)` + mode、默认名取第一个未占用的 `agentN`），保存才 `insert`，成功后切编辑模式走 `updateByParams`；新建模式隐藏删除/复制/YAML 导入导出。桌面删 `AGENT_REGISTRY_CREATE_BLANK` 整条 IPC 链，顺手清掉 DTO 里回滚 locked 遗留的 `locked` 字段；手机路由 `AgentEditor: {agentId?, mode?}`。
- 遗留（已告知未改）：手机 `stream-token-estimator` 一直只查全局层，项目层智能体的模型 pin 读不到。
- 验证：core typecheck/build、desktop 主进程 + 渲染层生产代码 0 错、mobile tsc 0 错、八项门禁全过。旧测试未动。

## user

手机端 token 估算一直只查全局层：修复吧。

## assistant

（提交见下）手机 `StreamTokenEstimator.resolveVendorModelId` 现在按两层解析 agent 定义：先 `getFromGlobal` 兜底，再用会话读口 `get(sessionId)` 拿所属项目，项目层 `getFromProject` 有定义则优先——与核心 `AgentRunShared.resolveDefinitionForProject` 同口径。`StreamTokenEstimatorDeps.sessions` 增加 `get`、`agentService` 增加 `getFromProject`；两处装配点（`chat-prompt-tokens.service` 的 `sessions` 行、`TokenEstimatorFactory` 的 `sessionRuntimeCoreService`）本来就带 `get`，结构兼容无需改。修前项目层智能体的模型 pin 在实时估算里读不到，只能走会话 modelId 或缺省编码。

## user

prepareForWrite 怎么还有啊？不是换成 zod 了吗？

## assistant

删掉了 `AgentManager.prepareForWrite`：`insert` / `updateByParams` 直接调 `AgentText.from(agent)`（内部 zod 序列化即校验），同层展示名查重单独成私有 `assertDisplayNameUnique`（两处调用）。连带的取舍：写路径不再调 `AgentDefinitionValidator.validate`，即「工具策略引用未注册工具名」不再在落盘时拦（agent 工具路径 run-agent-turn 仍自行校验）；为防 `toWire` 对形状不符入参抛 TypeError，`AgentYamlCodec.encode` 补了 try/catch 转译成 `AGENT_INVALID_SCHEMA`。校验器里 `assertModel` 选项 manager 本来就没传。

## user

合并清单排序不要特殊处理 general，正常排序；`mergeKeyOf` 改成 Agent 自己的类方法；`validDefinitionOf` 直接内联；`assertDisplayNameUnique` 没必要循环查重，按位置查一下就行。

## assistant

- `queryMergedByProjectId` 只按 id 排序；`Agent.mergeKey()` 成为实体方法；两个 get 方法各自内联「不存在/无效 → AGENT_NOT_FOUND」。
- 展示名查重整个删除：`insert` 改为按位置 `queryByParams`，已被占用报 `AGENT_DUPLICATE_NAME`（文案「Agent 名称已存在」里的名称即文件名/编号）；`updateByParams` 不再查重。
- 连带：原来三处「未指定 agent 时默认选谁」靠「合并清单第一项是 general」——`AgentRunShared.resolveCurrentId`（新增私有 `defaultAgentOf`）、`session.manager` 新建会话、桌面 `sessions.ts` handler——改成显式找 valid general、再退到第一个有效条目。
- 已告知的风险：同层两个不同编号的智能体现在可以展示名相同；合并按 `mergeKey`（展示名）覆盖，后者会在合并清单/选择器里盖掉前者。

## user

manager 不能引用 Service，只能引用 manager。

## assistant

规矩已写进 `docs/apm/RULE.md`「实现禁令与坑」。`AgentManager.state` 由 `persistentStateService` 改取 `persistentStateRepository`（该服务本就是仓储逐方法转调）；同写法的 `AgentRunShared.state`、`SessionManager.state` 一并改掉，核心管理器里 `persistentStateService` 归零。仍未处理的管理器引用服务（历史遗留，未在本次评审范围）：`agent-runner` / `prompt-preview` / `session-prompt-input` 三个管理器取 `skillsService`，`cloud-sync-config` / `persistent-preferences` 两个管理器取 `kkvService`。

## user

取仓储的 getter 名字要写全（`persistentStateRepository`）；删除智能体时「清当前指针」那段判断删掉——注入的仓储不会为空，而且不需要清，等下次新建会话或发请求时报「agent 不存在」即可，软处理更好。

## assistant

- 三个管理器（`AgentManager` / `AgentRunShared` / `SessionManager`）的 `state` getter 改名 `persistentStateRepository`。
- `AgentManager.deleteByParams` 删掉清指针那段，getter 随之无人用而删除；`resetCurrentAgentId` 生产代码零调用方，从仓储端口/实现与服务端口/实现一并撤掉。指针悬空时由 `getFromProject` / `getFromGlobal` 报 `AGENT_NOT_FOUND`。与旧行为的差别：以前清掉后新建会话会默认回落 general，现在会带着已删的编号、发请求时报不存在。

## user

（盘点 `internal/domain/manager/agent` 后）你先清理一波吧，清理完我再看。

## assistant

（本轮未提交，留工作区待审查）
- 删除薄包装 `AgentProjectResolver`（文件、登记行、端口类型）：其 `resolve(projectId, sessionId)` 并入 `AgentRunShared.resolveDefinitionForSession`，四个调用方（run-agent-turn 服务、prompt-preview / session-prompt-input 管理器、session-agent-meta-resolver）改调它。
- 管理器不再引用服务：`skillsService` → `skillManager`（agent-runner / prompt-preview / session-prompt-input）；`kkvService` → `kkvManager`（cloud-sync-config / persistent-preferences）；`sessionRuntimeService` → `sessionManager`（agent-run-shared / prompt-preview）。getter 名同步写全（`skillManager` / `kkvManager` / `sessionManager` / `agentRunShared`）。
- 修两处过期 `@module` 头（agent-activity-tracker / agent-run-shared）。
- 未动：三处「不是管理器却叫 .manager」的文件（agent-stream-registry / agent-activity-tracker / session-agent-meta-resolver）改名要连登记行一起动；其他域管理器里仍有 10 处引用服务（agent-runner 的 modelRequests / compaction 相关、chat-agent-session 与 session-prompt-input 的 messageRuntimeService、manual/run-compaction、rollback-with-draft、session-run-unit 等），各自该换成哪个管理器需逐个确认。

## user

`SessionAgentMetaResolver` 并进 `SessionManager`；原逻辑写得太复杂。口径：输入会话编号 + 项目编号 → 查智能体 → 查会话的模型 → 查模型 → 查服务商。`hasDedicatedModel` / `modelSource` 是遗留可删；`modelDisabled` 不要二次查询，模型仓储只查启用的即可。

## assistant

（与上一波目录清理一起留在工作区未提交）
- 事实更正：会话上只存 agentId + 可选 modelId（`chat_session.agent_config_json`），没有服务商编号；服务商编号取自模型行，所以是「模型 → 服务商」串联。
- `SessionManager.getSessionAgentMeta(sessionId, projectId)`：读会话配置 → `AgentRunShared.resolveDefinitionForProject` → 智能体绑定的模型优先于会话覆盖 → `modelRepository.queryById({ id, enabled: true })` → `providerRepository.queryById` → 标签。智能体已删除返回 `agentId: null`。
- `SessionAgentMeta` 缩成 `{ agentId: string | null; agentName; modelLabel }`。对外方法从 `AgentService.resolveSessionAgentMeta` 挪到 `SessionService.getSessionAgentMeta`；`session-agent-meta-resolver.manager.ts` 与登记行删除。
- 两端跟随：桌面 `Prompt.agentMeta` 调 `rt.sessions.getSessionAgentMeta`，`PromptAgentMetaResponse` / `AgentResolveCurrentResponse` 去掉遗留字段，`SessionDetailDrawer` 的「（已关闭）」后缀删除；手机端 `ChatAgentMeta` 同步缩字段，`isDeleted` = `agentId == null`。
- 行为变化（已告知）：① 已关闭的模型显示为「模型不存在」；② 手机端能否发送 = 有工作区可用模型 且 标签不是「模型不存在」，智能体自带模型不再能绕过「工作区无模型」；③ 手机端模型选择器的锁定只剩「未加载 / 智能体已删除」，智能体自带模型时选择器可改但运行时仍以智能体绑定的为准。

## user

「DefaultAgentRunner 有 1000 多行，肯定有问题，react 核心逻辑没这么复杂。从底表模型层开始重写」——逐条点评 `model-request.manager.ts`：私有 `send` 只有一处使用应内联；类名 `DefaultModelRequestService` 不对；同时取 `providerManager` 和 `providerRepository` 不合理；`onAttempt` 回调不该透传，应返回 `InFlightRequest`；请求对象用字面量拼要改成真正的构造函数（不能假装构造）；这个类和 `LlmProtocolManager.chat` 的区别是什么。随后追问：agent 的 react 循环调的是这个类吗，这些逻辑理论上该放循环里（循环持有模型和完整消息），再封一层的意义是什么。

## assistant

- 答复（未动代码）：`LlmProtocolManager.chat` 是按协议种类分发到三个协议实现的一行开关；中间那个类的职责是「用一个已保存的模型发一轮对话」（查模型、确认启用、查服务商、取密钥、取采样参数与思考强度、拼请求、发出去），重试规则也在它里面。
- 已核事实：三个协议实现内部都没有重试，各自返回可终止的在途请求，终止本来就下沉在协议实现里；重试规则是三路共用同一 HTTP 工具报出的同一套错误码，目前靠正则从错误文案里抠「HTTP 429」判断能否重试。
- 负责人拍板：① 不给 `ModelManager` 加「返回发请求全部字段」的查询，循环里自己查模型、查服务商；② 终止下沉到协议实现（已在）；③ 重试不放协议层，放应用层也就是循环里；`LlmProtocolManager.chat` 的职责定位为统一各协议的 chat 错误。
- 提出的改法（等负责人点头）：删中间类及其登记行、空壳端口与两端死引用；循环开头查模型 / 服务商 / 取密钥与采样参数（一轮一次，不再每步查）；每圈直接调 `LlmProtocolManager.chat`，请求对象走构造函数；HTTP 工具把状态码作为字段放进错误，重试规则读字段不读文案。模型层剩 `ModelManager` / `ProviderManager` / `LlmProtocolManager` 三个。
- 未决：上一波（目录清理 + `getSessionAgentMeta` 合并）42 个文件仍在工作区未提交，等负责人审查；三处行为变化待负责人定。

## user

「sess_88247062-00ec-4863-933e-60567d8b4327 读 history 回复记忆」（新会话恢复上下文）。

## assistant

- 读了该会话的首尾与 `docs/apm/memory` 下两份记忆，恢复上下文：分支 `novel-master-version2-update`，工作区未提交的是目录清理 + 会话标签合并；下一步是模型层重写的方案确认。没有改代码。

## user

「按照原始方案继续干活吧，model-request.manager.ts 直接删掉对吧？」「你知道我们的方案吧，就是 model-request.manager.ts 的拆分？不要咱们有 gap」。

## assistant

- 先复述方案确认无 gap：不是改名也不是拆，是整个删掉——查挪到循环开头、发挪到循环每一圈直调 `LlmProtocolManager.chat`、重试留在循环、HTTP 工具把状态码放进错误字段。然后落地（未提交）：
  - `model-request.manager.ts`、空壳端口 `model-request.port.ts`、登记行 `modelRequestService`、`ProviderServiceBundle.modelRequests`、`agent-turn.port` 的 `modelRequests`、两端启动代码与运行时端口里的死引用全部删除；`scripts/branch-baseline.json` 与 `throw-audit-baseline.json` 里该文件的两条基线同步摘掉。
  - `LlmChatRequest` 从接口改成真正的类，新文件 `internal/domain/model/llm/llm-chat-request.ts`（入参 `LlmChatRequestInit`，构造函数逐个字段赋值）；三个协议实现与 `LlmProtocolManager` 改从新路径引。
  - `DefaultAgentRunner.run` 开头：`modelRepository.queryById({ id, enabled: true })` → `providerManager.queryById` → `providerManager.queryApiKeyByProvider`，采样与思考参数、协议（`provider.protocol`）一轮只解析一次；每步不再调 `fromModelId` 二次查模型和服务商。
  - 每步直接 `new LlmChatRequest` 调 `llmProtocolManager.chat`，终止直接拿在途请求；重试规则原样内联在循环里（最多再试两次、指数退避带抖动、已吐字不重试），能重试的失败是首包前超时、429、5xx。
  - `PROVIDER_HTTP_ERROR` 的 details 加 `status`，`HttpUtil.assertOk` 带上状态码；重试判定读字段，不再正则抠文案。
  - 连带：runner 删掉只为查模型存在的 `repos` getter 与 `SqliteModelRepository` 直引；`fromModelId` 仍被 prompt-preview 使用，保留。
- 行为变化（已告知）：模型查不到和已关闭现在同一个报错，文案里的模型名一律显示模型编号（以前已关闭的显示模型名）；循环开头多出「服务商不存在」「密钥未设置」两种前置失败，以前是发请求时才报。
- 验证：核心 typecheck/build、桌面主进程与渲染层、手机 typecheck 全部零错误；八项门禁全过；`nm-style check --changed` 剩 3 条 INLINE_CANDIDATE 都在上一波的 `SessionManager`（三个单用途私有 getter），本轮未动。
- `ProviderServiceBundle` 去掉 `modelRequests` 后全仓零消费，只剩 `api/model/provider/index.ts` 的转出，是个假公开，待负责人定删不删。

## user

「一起删吧。然后审查 agent-runner.manager.ts，1000 多行没法直接看，先讲流程，再讲这些 DI 注入的对象各是干什么用的。」

## assistant

- 删除 `provider-service-bundle.ts` 与 `api/model/provider/index.ts` 里的转出；核心 typecheck/build、两端 typecheck、public-ownership 与 throw-audit 门禁通过。
- 讲解 runner（未改代码）：`run` 分「前奏 → 每一步 → 收尾」三段。前奏解析模型 / 服务商 / 密钥 / 采样 / 思考、读偏好、建死循环检测器与工具定义、算工作区根，发 STARTED。每一步：读可见消息 → 组装工作区展示 → `promptAssembler.prepare` 附附件 → `promptBuilder.llmInput` 渲染 → 评估并在需要时压缩 → 协议导出 / 思考剥离 / 孤儿工具结果归一 → 发请求（带重试）→ 落 assistant → 无工具调用即完成；有则查死循环、并行跑工具、动了文件就抓 checkpoint、落工具结果。收尾发 FINISHED、写 token 用量。
- 指出 runner 取依赖有两种写法并存：12 个私有 getter，加上 `run` 里直接 `CoreContainer.get` 的 8 个行（workplaceManager、promptAssembler、promptBuilder、llmExport、orphanToolResults、compactionConditionsService、messageRuntimeService、compactionOps）。

## user

（点评上轮讲解）子代理是落库的；「建状态」说不清；两个收尾闭包应该是私有方法；提示词模板不该在 react 循环里组装；子代理也得压缩；流式增量应该落库；`agentTurnExtras` 很怪。随后拍板：先重写 `session.manager.ts`（参考 model / skill / mcp 的 queryByParams / updateByParam 写法）；「insert 和 create 分开，insert 是按模板内容插入，session 的场景是新建空会话，所以 create 问题不大」；子代理压缩和流式落库「也要做，可以不并行」。

## assistant

- 更正：子代理落库（`run-agent-turn.service.ts` 传 `persistMessages: true`）；不落库的内存临时会话（`EphemeralOverlayAgentSession`）现在全仓没有调用方传 `persistMessages: false`，是死代码，待删。
- `SessionManager` 重写（未提交）：`queryByParams(params)`（只列未删除）、`queryById(id)`（返回 `Session | null`）、`updateByParams(changes)`（标题 / 草稿 / 智能体绑定三列合一；只改草稿不动 `updatedAtMs`；绑定真变了才清提示词占用缓存）、`deleteByParams({ ids })`；`create` / `createSubSession` / `copy` / `resumeCopies` / `pullSessionTemplate` / `pushSessionTemplate` / `getSessionAgentMeta` 保留。15 个方法收到 11 个。
- 改口保留 `getSessionAgentConfig`：核心里 10 处消费，每处都要「会话在 + 配置列不为空」，删了会变成 10 份重复。
- 入参类型放 `internal/domain/model/session/session.ts`（`SessionQueryParams` / `SessionDeleteParams` / `SessionUpdateChanges`；门禁要求文件名出现在导出名里）。
- `SessionService` 端口、`DefaultSessionService`、`DefaultSessionRuntimeService`（两个服务实现方法体完全相同，是重复）同步；task 工具的会话切片改 `queryById`；桌面 3 个 handler、手机 `SessionService` / `SessionsApi` / 草稿持久化 / 作用域 / 两个 hook / `ModelPickerModal` / 流式估算器依赖类型全部迁移。手机面向界面的 `SessionsApi` 保留 `get` / `listByProject` / `rename` 名字，只是方法体改走新接口。
- 行为变化：`listByParentSession` 并进 `queryByParams` 后父会话不存在不再报错，返回空列表；草稿读写改为整行读写。
- 子代理压缩：`includeCompactionOrchestrator` 子代理处改 `true`（原来 false，注释只写「不走压缩编排」没有理由；`CompactionOps.run` 的会话编号是入参，子会话走得通）。未做运行验证。
- 验证：核心 typecheck/build、桌面主进程与渲染层、手机 typecheck 全部零错误；八项门禁全过；`nm-style check --changed` hygiene 归零。
- 流式增量落库未做，给出设计等拍板：现状增量只进事件总线与内存登记表，assistant 行等一步结束才整条落库；消息仓储只有 `updateContent` 没有按列更新；改成边生成边写要定「提前插行还是另存半截内容」「失败时半截行怎么收」「用量和模型名怎么回填」。

## user

（点评上轮）流式落库三条拍板：半截内容直接放 assistant 行（前一种）；失败不删半截行，正文和错误分开、由前端展示错误，不要把错误写进 message；消息 manager / 仓储按 mcp / skill 的 queryByParam / updateByParam 风格重写。另：`SessionManager` 没写成 getter 风格；模板拉取 / 推送不该由会话管理器转发，「搞个 templateService 不行吗」；括号要换行，不许只写一行；`getSessionAgentConfig`「既然 Session 中有 agent，转发啥呢」；`getSessionAgentMeta` 的编排该在应用层（查到 session 后分别查 agent、服务商）；去掉 `get("repositoryManager")` 换 getter；「后台复制？完全没意义」；`project.manager.ts` 也改 getter 风格。

## assistant

- `SessionManager` 取依赖全部改成私有 getter（`sessionRepository` / `projectRepository` / `persistentStateRepository` / `agentManager` / `sessionKkv` / `messageRepository`）。`messageRepository` 那条 getter 内部仍经 `repositoryManager` 组装 `SqliteMessageRepository`，要等消息仓储重写时一起去掉。`ProjectManager` 同样改成五个 getter，事务回调里经 `self.xxx` 取（`self` 是事务内实例，绑定事务连接）。
- 新增核心 `TemplateService`（`api/service/template`，登记行 `templateService`）：`pullSessionTemplate` / `pushSessionTemplate`。桌面和手机的运行时都加了 `templateService` 成员，手机 `FilesService` 直接调它。
- `SessionManager` / `SessionService` 拿掉 `getSessionAgentConfig`：核心内 10 处调用点改成 `queryById` 后自己读 `agentConfig`，会话不在或没绑定时各自报 `CHAT_NOT_FOUND`。`getSessionAgentMeta` 也从管理器和服务上删掉：手机 `ChatAgentMeta` 改成收会话 / 智能体 / 模型 / 服务商四个依赖在应用层拼；桌面 `prompt.agentMeta` handler 在 handler 里拼（模型标签复用从 `agent.ts` 导出的 `resolveModelLabel`）。
- 应用层只能拿到服务（手机 `CoreServices.get` 的键有名单限制，拿不到 `sessionCopyOps` 这种管理器行），所以 `resumeCopies` 留在 `SessionService`（端口 + 两个实现，直接调 `sessionCopyOps`，不再过会话管理器），启动时的续复制调用点没动。「后台复制整个功能要不要删」没有拍板，未动。
- 手机 chat 仓储 / 服务 / 端口上那条没人消费的 `getSessionAgentMeta` 转调链删掉。
- 写法：新代码里「短条件提前 return、后面跟着长主体」按 branch 门禁改成「长主体进肯定条件的 if、短返回放最后」，共 7 处（核心会话管理器 2 处、`agent-run-shared` 1 处、手机 2 处、桌面 2 处）；不写单行 if。
- 验证：核心 typecheck / build、桌面主进程与渲染层、手机 typecheck 非测试代码零错误；branch / namespace / tmp-rule / throw-audit / iife / ci-gates / public-ownership / encoding 全过。桌面 `test/agent-registry-handlers.test.ts` 仍是旧口径的错误，没动。全部未提交。
- 下一步（等负责人点头）：消息 manager / 仓储按 queryByParam / updateByParam 风格重写，顺带做流式增量提前插 assistant 行、失败不落「[生成失败]」消息（错误交给前端展示）、删流式登记表和 `agentTurnExtras`。

## user

「我让你拆你怎么没拆？」（`TemplateService` 还在转调 `templatePullManager`）；「不是后台复制没意义，是续后台复制没意义」——`resumeCopies` 删掉。

## assistant

- 模板：原来三个管理器（`TemplatePullManager` 只做转调、`SessionWorkspaceInit`、`SessionWorkspacePush`）合成一个真正干活的 `TemplateManager`（`internal/domain/manager/template/template.manager.ts`，登记行 `templateManager`）：`pull(projectId, sessionId, { clearCheckpoints })`（项目模板整树覆盖到会话工作区；主动拉取才清 checkpoint、revision 和 prompt 缓存，新建会话初始化不清）和 `push(projectId, sessionId)`（会话工作区覆盖回项目模板）。两个方向的「先删目标子树再整树拷贝再补父目录行」抽成私有 `replaceTree`。旧三个文件和登记行删除；`SessionManager.create` 改调 `templateManager.pull`；`TemplateService` 负责按会话找项目再转交。
- 复制：`SessionCopyOps.resume`（扫全部 `copying` 占位续做）和单飞槽删除，改成 `run(sessionId)` 只搬运刚落库的那一个占位；`resumeCopies` 从会话端口和两个核心实现删除；核心 `SessionService.copy` 落占位后自己后台 `run`（失败只记日志）；桌面启动、手机启动清理、手机会话服务里的续做调用全部删除。状态机按「找占位 → 来源复查 → 清残留与拷树与读消息 → 分批写入」拆成四个私有方法，取依赖改 getter。
- 后果（负责人拍板接受）：应用中断留下的 `copying` 占位不再续做，会一直停在「复制中」。
- 验证：核心 typecheck / build、两端非测试代码零错误，八项门禁全过。未做运行验证，未提交。

## user

（点评 `SessionManager`）`create` 里拉合并清单再 filter 找默认智能体是烂逻辑，应该「`queryAgentFromProject` 为空才查 `queryAgentFromGlobal`」；绑定对象不用分有无 modelId 两种写法；`updateByParams` 里的可变映射类型难懂，还有两次 `queryById`，更新不该这么复杂，「不就是一个 updateSelective」。

## assistant

- `AgentManager.getFromProject` / `getFromGlobal` 改名 `queryAgentFromProject` / `queryAgentFromGlobal`，查不到（或定义无效）返回 null，不再报 `AGENT_NOT_FOUND`；端口、服务、两端包装与全部调用点跟着改。`AgentRunShared.resolveDefinitionForProject` 两层都没有时仍报 `AGENT_NOT_FOUND`。
- 默认智能体三处（`SessionManager.create`、`AgentRunShared.resolveCurrentId`、桌面 `setAgentBinding`）改成「项目层的 general → 没有再查全局的 general」，删掉 `defaultAgentOf` 和两处清单 filter。`queryMergedByProjectId` 只剩真正的清单消费（选择器行、子代理候选、重名检查）。
- 行为变化：general 两层都没有时不再回落「第一个有效智能体」——新建会话报智能体缺失，当前智能体解析为未配置。
- `SessionManager.create` 绑定直接写 `{ agentId, modelId }`。`updateByParams` 收成：按给到的字段填 `SessionChanges`（`SessionChanges` 去掉 readonly）→ 一次 `updateById` → 一次读回；删掉更新前那次 `queryById` 和 schema 校验；带了 `agentConfig` 就清提示词占用缓存（不再比较是否真变了）。
- 验证：核心 typecheck / build、两端非测试代码零错误，八项门禁全过。未做运行验证，未提交。

## user

「`packages/core\src\internal\domain\manager\message-checkpoint` 重写吧，也是参考 queryByParam 的风格，`nm-tmp-rule` 的 getter、if 括号之类别忘记了。」

## assistant

- 派子代理重写，主代理抽查。目录从 12 个文件 1343 行收成 4 个文件 713 行：
  - `MessageCheckpointManager`（`capture` / `release` / `isVfsDegradable`；原 `CheckpointCapture` 并进 `capture`）。
  - `MessageRollbackManager`（行 `messageRollbackManager`，对外只有 `rollbackToMessage`；并进原 `RollbackFlow`、`MissingRevisions`、`RollbackTargetTree`、`RestorePathOps`、`DirectoryChain` 与 `DefaultMessageRollbackService` 的提交后收尾）。
  - `SessionFilesManager`（行 `sessionFiles` → `sessionFilesManager`）、`TruncateTailManager`（行 `truncateTail` → `truncateTailManager`），各有两个以上外部调用方，保留。
- 删除的登记行：`checkpointCapture`、`missingRevisions`、`rollbackTargetTree`、`directoryChain`、`rollbackFlow`、`restorePathOps`、`messageRollbackService`。`IntegrityRepairRegistry` 生产零引用，整条链删除（`model/message-checkpoint/integrity-repair-operation.ts` 留着）。`CheckpointRepoDeps`、`RestorePathParams` 等类型文件删除。
- 仓储 `MessageCheckpointPort` 收成：`queryByParams({ sessionId?, messageIds? })`（锚点行）、`insert`、`insertBatch`、`queryRecordsByParams({ recordHashes })`（记录行）、`deleteByParams({ sessionId, messageIds? })`；形状确实不同的保留 `listAliveRecordHashes`、`findCheckpointMessageIdAtOrBefore`（与消息表 JOIN）、`deleteRecordsNotReferenced`（NOT IN 子查询）。`hasCheckpoint` / `hasAnyCheckpointForSession` / `countCheckpointsForMessages` 的生产调用为零，并入的 `countByParams` 主代理复核时也删了（SQL 源 `resources/sql/mapper/message-checkpoint.mapper.xml`，`npm run gen:sql-mapper` 重新生成）。记录 payload 的解码从仓储挪到管理器（`loadRecordTree`、`VersionCleanup`）。
- 消息仓储与会话 KKV 仓储没有具名行，`TruncateTailManager`、`MessageRollbackManager` 仍经 `repositoryManager` 按类取（取值属性形态）。`truncate` 的取消哨兵仍 `throw AbortError.create()`（调用方是 Result 通道的事务回调）。
- 行为变化很小：回滚 rewind 分支少一次重复读记录；`queryByParams` 显式按主键排序；`insertBatch` 支持多条不同记录；`RestorePathOutcome` 去掉生产从未返回的两个 skipped 值。
- 门禁基线只摘了被删文件的条目。`nm-style check` 对这个目录 PASS（`capture`、`rollbackToMessage` 是登记行的对外入口，写了带理由的 keep-public）。
- 验证：核心 typecheck / build、两端非测试代码零错误，八项门禁全过。旧测试欠账：核心测试里 34 个文件、桌面测试里 28 个文件引用旧接口或本分支其它未提交改动，未修。未做运行验证，未提交。

## user

「【消息仓储和会话 KKV 仓储还是经 repositoryManager 按类取的】也进行收敛吧」

## assistant

- 按类取仓储的地方一共 12 个仓储类、约 110 处、18 个管理器，所以把 `repositoryManager` 整个收掉（派子代理执行，主代理核事务语义）。
- 新增六个具名仓储行并进 `CORE_SCOPE_KEYS`：`messageRepository`（显式行工厂，构造带 `yieldFn` 可选条目）、`sessionKkvRepository`、`kkvRepository`、`dbMaintenanceRepository`、`usageStatsRepository`、`usageRecordRepository`。其余 8 个类本来就有行，调用点直接改用。
- 删除：`RepositoryManager` 类、登记行 `repositoryManager`、`Repositories.on`、`RepositoryManagerPort`、`TxRepositories`、`TxScope`（`Transactional.execute` 回调收窄成 `Pickup`）、`TxScopeImpl.byName` 的特判。迁移脚本 `vfs-unified-path-v1` 的 agent-materializer / skill-renamer 改成按具名仓储行在迁移事务里取。
- `lazy-registry.ts` 的 `openScoped`：带 `repository` 标记的行工厂改成经事务范围取件器调（原来直接 `new Cls(container.get("tdbcTemplate"))`），其余仓储行行为等价。
- 事务语义核对：事务回调里全部改成 `self.xxxRepository`（绑事务连接）；非 `BaseManager` 的类仍用 `CoreContainer.get("xxxRepository")`（根容器，与改造前一致）。没有「原来绕过事务、现在绑上事务」的点。
- **行为变化（待负责人定）**：`messageRepository` 行统一带 `yieldFn`。原来 truncate-tail、message-deletion-chain、fork-copy-seeder、rollback-with-draft 和 `message.manager` 事务内的几处是不带 `yieldFn` 的（事务里不让步）；现在手机端装了 `yieldFn` 时这些地方读大结果集、批量写也会分片让步，事务持锁时间略长。桌面端没装 `yieldFn`，等价。要保住原来的区分得拆成两个行。
- `WorkplaceMaterializeEngine` 从对象字面量改成类静态方法 + 私有静态取值属性（公开调用面不变）。
- 验证：核心 typecheck / build、两端非测试代码零错误，八项门禁全过。旧测试另有 25 个文件引用 `repositoryManager` 等已删符号，未修。未做运行验证，未提交。
