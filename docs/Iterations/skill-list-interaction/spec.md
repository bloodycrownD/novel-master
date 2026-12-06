# 技能列表交互改造技术方案（行点击进编辑页 / 行加载开关 / 多选导出 / 名称放开）

> 负责人需求 R1–R9 已拍板，本方案只负责忠实落地；执行者照第 4 章的文件清单与签名级变更编码即可。
> 所有现状引用的 `文件:行` 取自 2026-12-07 的 ui-tuning 分支工作区（另一子代理正在搬迁 `components/` 与 `lib/hooks/` 下文件；本方案涉及的技能 screens、`lib/logic/skills`、`lib/service/skills`、`lib/hooks/common`、`lib/hooks/skills`、`lib/hooks/vfs` 均在原位核实过。若执行时 `components/batch/BatchMode`、`components/context/HeaderContext` 已搬家，import 路径以届时工作区为准，改动内容不变）。
> 硬约束：本方案不含任何 git 写操作、gradle / adb / Metro 操作；执行者也一样。

---

## 1. 需求原文（已拍板，不翻案）

- **R1** 行「更多」菜单（查看/编辑/导出/删除）整体移除；点击技能行改为进入技能编辑页（SkillFormScreen 编辑模式）。技能文件页（SkillDetailScreen）保留，作为编辑页右上角的跳转目标。
- **R2** 编辑页右上角两个动作：跳转技能文件页、删除（红色，参照采样配置页顶栏红色删除按钮；点击走统一确认弹窗，确认后删除并返回上一页）。
- **R3** 编辑页去掉底部保存按钮，改动就地即时提交（项目表单页规矩）；新建 / 导入模式仍保留底部「创建 / 导入」按钮。
- **R4** 行「更多」位置换成开关，控制技能是否被加载；复用会话技能面板（SkillPanelScreen）的现成链路（同一状态来源、同一条读写链路）；开关交互参照模型管理页启用开关（写库成功后只翻转本行本地状态、不重拉列表）；多选态该位置照旧是勾选圈。
- **R5** 多选态底部胶囊增加「导出」，与「删除」并列；不支持多包导出，恰好选中 1 个才可用，走现有单技能导出流程。
- **R6** 「查看」菜单项随「更多」移除；看技能文件走「编辑页 → 跳转技能文件页」；技能文件页本身行为不变。
- **R7** 技能名称允许修改：新建模式展示名填写后仍自动生成名称作为建议值，用户手动改过之后不再被展示名覆盖，清空后恢复跟随；编辑模式改名走核心层已有的改名能力（updateSkillInfo 的 newName）；校验沿用现有名称校验（非法名、保留名、重名），失败在名称行下方就地报红字；展示名纯中文生成不出名称时留空让用户自己填，不再直接报错。
- **R8** 全局页签的技能行与「项目技能」页签项目卡片内的技能行，行为一致。
- **R9** 界面文案一律走核心层 i18n 键（zh-CN 与 en-US 都要有），界面上不许加解释性小字，占位符可以。

---

## 2. 现状基线（执行者动工前的事实，均已回读核实）

### 2.1 设置·技能管理页 `apps/mobile/src/screens/skills/SkillsSettingsScreen.tsx`（478 行）

| 事实 | 位置 |
|---|---|
| 双 tab（`'global' \| 'project'`），页签行悬浮钉在 `SettingsPage` 的 `topOverlay`，切 tab 自动 `batch.exit()` | `SkillsSettingsScreen.tsx:49`、`:356-365`、`:361` |
| 行模型 `SkillRow = {domain, name, projectId?, projectName?, item: SkillListItem}`，**没有 disabled 字段** | `:52-58` |
| 三份列表打包 `SkillsPayload {projects, globalSkills, projectSkills}`，经 `useFocusListReload` 拉取（未传 `focusSilent`，聚焦返回拉加载指示器）；解构只取 `rows/loading/reload`，**没解构 `setRows`** | `:61-65`、`:99-140`；`useFocusListReload.ts:9`、`:33-34` |
| `rowKey`：global 行 `global:{name}`、项目行 `{projectId}:{name}` | `:158` |
| `openDetail(row)` → `navigate('SkillDetail', {domain, name, projectId?})`，是两页签行点击（非多选态）的唯一目标 | `:160-166` |
| 项目页签行 `ListRow`：trailing 普通态 = `PopoverMenu` 包 `IconButton line="dots"`（⋮），多选态 = `BatchCheckbox`；onPress 非多选态走 `openDetail` | `:394-418`（trailing `:404-408`、onPress `:409-415`） |
| 全局页签行 `ListCard`：trailing / onPress 结构同上，另一份实现 | `:430-456`（trailing `:450-454`、onPress `:440-446`） |
| 行菜单四项 `rowMenuItems`：查看（`ui.skills.view`，invalid 也可用）/ 编辑信息（`ui.skills.edit_info`，invalid 置灰）/ 导出 ZIP（`ui.skills.export_zip`）/ 删除（danger） | `:317-332`（注释 `:319-320`） |
| 菜单动作 `handleMenuAction`：view 拼 `Path.join(VfsRoots.skillRoot(...), name, SKILL_ENTRY_FILE)` 进 `FileEditor`；edit-info 进 `SkillForm {mode:'edit'}`；export 走 `runSkillZipExport`；delete 走 `confirmDeleteRows([target])` | `:285-315`（view `:287-297`、edit-info `:299-307`） |
| 单技能导出 `runSkillZipExport(skill)`：`zipBusy` 防重入；路径 `Path.join(VfsRoots.skillRoot(domain, projectId), name)`；`Services.get().skills.exportZip(dir, {fileName: `${name}.zip`})`；`'saved'` toast `ui.common.zip_saved`，失败 toast `ui.common.export_failed`，`'cancelled'` 静默 | `:257-282` |
| 删除确认 `useBatchDeleteConfirm`（AppConfirm cancel+danger，逐条 `deleteSkill`，全成才 `onDone`=exit+toast `ui.common.deleted`+reload）；删除文案按含全局/单项目/泛化分化 | `:168-199`（onDone `:194-198`，文案 `:170-183`） |
| 多选顶栏与胶囊由 `BatchMode top="stack-header"` 唯一承担；底部胶囊 actions **只有删除一颗**（danger，无自定义 disabled，吃 BatchMode 默认「没选中置灰」） | `:214-254`（actions `:250`）；`BatchMode.tsx:79` |
| 顶栏 menuIcon `HelpIcon`（AppConfirm 单按钮说明弹窗）+ 动作位「新建」浮窗菜单（新建技能 / 导入 ZIP） | `:203-209`、`:221-247` |
| `SKILL_ENTRY_FILE` 只被 view 分支使用 | import `:19`、消费 `:290-291` |
| `Path` / `VfsRoots` 同时被 view 分支与 `runSkillZipExport` 使用 | `:264` |

### 2.2 技能表单页 `apps/mobile/src/screens/skills/SkillFormScreen.tsx`（426 行）

| 事实 | 位置 |
|---|---|
| 路由参数 `{mode, fromTab?, defaultProjectId?, domain?, name?, projectId?}`；edit 用 domain/name/projectId 定位 | `SkillFormScreen.tsx:60`；`lib/hooks/common/types.ts:110-118` |
| edit 挂载 `listSkills` 找目标，找不到 toast `ui.skills.missing_toast` 后 goBack；找到后 `displayName/description` 入 state | `:107-142` |
| `skillName = mode === 'edit' ? editName ?? '' : suggestSkillName(displayName)`——edit 锁死原目录名，create/import 纯派生 | `:152` |
| `nameInvalid = mode !== 'edit' && displayNameFilled && SkillName.validate(skillName) != null`——**纯中文展示名 → suggestSkillName 空串 → validate 命中 `invalid_name.empty`，直接报错**（R7 要改的就是这条） | `:154-155` |
| `dirty` 只在 edit 有意义；`canSubmit` 含 `dirty` 门 | `:160-161` |
| `inlineError`：名称非法展示 `SkillName.validate` 文案，否则展示提交期 `error`；渲染为表单底部一行红字 `Text testID="skill-form-error"` | `:163-169`、`:415`、样式 `:424` |
| `submitCreate`：域内 `listSkills` 查重（同名拒）→ import 分支先过 `assertSkillNameNotReservedForCreate` 再 `skills.vfsIo.import` → 表单值与包元数据不一致时 `SkillFrontMatterValues.rewrite` + `writeSkillFile` → 纯新建 `NewSkillDoc.build` + `writeSkillFile` → 成功 toast `ui.common.created` + `replace('SkillDetail')`。失败一律 `setError(err.message)` | `:188-257`（查重 `:194-207`、保留名门 `:212`、import `:222`、rewrite `:227-237`、纯新建 `:238-245`、replace `:246-251`） |
| `submitEdit`：只提交变更字段，调 `updateSkillInfo(targetRef, {displayName?, description?})`，**没传 `newName`**；成功 toast `ui.skills.info_saved` + goBack，失败 `setError` | `:260-286`（updateSkillInfo 调用 `:275-278`） |
| `submit` / `submitAction`：edit=`保存/check`、import=`导入/import`、create=`创建/plus`，均 `disabled: !canSubmit` | `:288-297`、`:316-323` |
| 底部胶囊 `BatchActionCapsule` 三模式都渲染；`capsuleInset = useBatchModeBottomInset(true)` | `:417`、`:63` |
| 顶栏 override 只写 `{title}`（edit=展示名），无动作位 | `:299-313`（title 分支 `:300-307`，syncHeader `:308-313`） |
| 名称行是**只读** `PreferenceRow testID="skill-form-skill-name"`（无 onChange）；展示名 `PreferenceTextRow`（draft）；描述 `PreferenceLongTextBoxRow`（draft） | `:400-406`、`:391-399`、`:407-413` |
| edit 的 loading 早退分支（`item == null && loading` 渲染 `ListStateView`） | `:329-335` |

### 2.3 会话技能面板 `apps/mobile/src/screens/skills/SkillPanelScreen.tsx`（173 行，R4 的复用源）

- 入口：会话详情页 `SessionDetailScreen.tsx:408-409`（`navigate('SkillPanel', {projectId})`）；路由参数 `{projectId: string}`（`types.ts:77`）。
- 数据：`useFocusListReload<EffectiveSkill[]>` 且 `focusSilent: true`（聚焦静默刷新），fetcher = `Services.get().skills.service().effectiveSkills(projectId)`，`VFS_NOT_FOUND` 收口空列表（`SkillPanelScreen.tsx:44-70`）。
- 行：`ListCard` trailing = `PreferenceSwitch value={!item.disabled} disabled={!item.valid}`（`:154`）；关闭/失效行点击不进详情（`:148-153`）。
- 开关链路 `toggleDisabled`（`:89-113`）：`togglingRef` 防连点（`:72`）→ **先乐观翻本行**（`flip`，`:96-102`）→ `setDisabled(projectId, skill.name, !nextEnabled)`（`:104`）→ 失败回滚 + toast `ui.skills.enable_failed/disable_failed`（`:106-107`）。注意：面板是「先乐观、失败回滚」，与管理页要参照的模型页口径相反（见 2.5）。
- 「新建」顶栏动作位写法（`useStackOverrideSetter` + cleanup）：`:80-87`。

### 2.4 技能文件页 `apps/mobile/src/screens/skills/SkillDetailScreen.tsx`（239 行）

- 路由参数 `{domain, name, projectId?}`（`types.ts:100-104`）。现有三个入口：管理页 `openDetail`（改后由编辑页顶栏跳转替代）、面板 `openDetail`（`SkillPanelScreen.tsx:115-122`）、表单创建成功 `replace`（`SkillFormScreen.tsx:247-251`）。
- 页面本体 `VfsPathCard` + `VfsFileManager`（actionsInHost）+ `BatchMode stack-header`（`SkillDetailScreen.tsx:83-90`）。**本方案不改它任何行为（R6）**；仅入口集合变化。

### 2.5 交互参照样板

- **模型管理页启用开关（R4 交互口径）** `ProviderDetailScreen.tsx:219-234`：`PreferenceSwitch onChange` → async IIFE：先 `setEnabled` 写库 → `if (!updated.ok) throw updated.error`（`nm-throw: keep` 解包边界）→ **成功才** `setRows` 翻本行；注释明说「不重载列表（重载会拉起加载指示，被开关本身挡住）」；`.catch` toast。
- **顶栏红色删除按钮（R2 参照）** `ModelSamplingScreen.tsx:177-199`：`handleDelete` → `AppConfirm.confirm({title, message, cancel: {ui.common.cancel}, confirm: {label: ui.common.delete, danger: true}})` → 非 `'confirm'` 直接 return → `deleteSaved` 失败 toast `ui.common.delete_failed` → 成功 `navigation.goBack()`。顶栏写入：`setStackOverride({action: saved ? <IconButton line="trash" tone="danger" accessibilityLabel testID="model-sampling-delete" onPress/> : undefined})` + cleanup `setStackOverride(undefined)` + `useFocusEffect`。
- **确认弹窗** `lib/app-confirm.ts`：`AppConfirm.confirm(request): Promise<'confirm'|'middle'|'cancel'|null>`（`:62-75`）；`danger: true` 确认钮危险色（`:9-13`）；null 按「没确认」处理。

### 2.6 组件与 hook 能力

| 能力 | 事实 | 位置 |
|---|---|---|
| `PreferenceSwitch` | `value` 是当前显示值、`onChange` 只上抛；`disabled` 只禁开关不禁行；自带 `role="switch"` + `accessibilityState` + `hitSlop` | `ui/preference-row/PreferenceSwitch.tsx:20-51` |
| `ListRow.trailing` | 尾部内联控件，传了不再画箭头；**`ListRow.disabled` 是整行压暗连 onPress 一起禁**——禁用开关不要用行级 disabled | `ui/list-card/ListRow.tsx:30-31`、`:35`、`:81` |
| `ListCard.trailing` | 行尾槽固定 40 高居中，`slot` 自带 `gap: 12` | `ui/list-card/ListCard.tsx:38`、`:84`、`:107` |
| `BatchCapsuleAction.disabled` | 胶囊操作项自带 disabled（disabled 时卸掉 onPress、灰化、上报 accessibilityState）；`BatchMode` 对没给 disabled 的项默认「没选中置灰」 | `ui/batch/BatchActionCapsule.tsx:23-33`、`:54-72`；`components/batch/BatchMode.tsx:79` |
| `useFocusListReload.setRows` | 行集 setter，供行内就地更新（开关翻转）直接修改 rows | `lib/hooks/common/useFocusListReload.ts:33-34` |
| `HeaderOverride.action` | 单个 `ReactNode`（`useStackOverrideSetter` 自动附加 ownerRouteKey；每屏各存一份） | `components/context/HeaderContext.tsx:8-26`、`:109-123` |
| `AppHeader` 动作位渲染 | `actionSlot` 是无 flexDirection 的 `View`——**action 内要放两个按钮必须自己包 row View**；动作位与菜单按钮并排时另有 `actionGroup` | `components/chrome/AppHeader.tsx:124`、`:167-172`、`:201-203` |
| `PreferenceTextRow` | 点行弹输入框，确定后 `if (next !== value)` 才 apply；commit 模式成功自动 toast `ui.common.field_saved`；`validate` 在弹窗内拦（返回文案即拒绝提交）；`preference: undefined` 时行禁用显示「未填」 | `ui/preference-row/PreferenceTextRow.tsx:28`、`:57-58`、`:12-13` |
| `usePreferenceCommit` | commit 失败必弹「设置失败：原因」toast 并调 `preference.onFailed(error)`（页面不要在 onFailed 里再 toast）；写入期间连点排队、最后一次为准 | `ui/preference-row/usePreferenceCommit.ts:53-60`、`:47-102` |
| `CommitPreference` | `{mode:'commit', value, onCommit: (next) => Promise<Result<void, Error>>, onFailed?}`；AppError 是 Error 子类可直接接 | `ui/preference-row/preference-value.ts:10` |
| `PreferenceLongTextBoxRow` | commit 语义同 TextRow（`:91`）；弹窗 validate 同款 | `ui/preference-row/PreferenceLongTextBoxRow.tsx:91` |

### 2.7 core 层（`packages/core`）

| 事实 | 位置 |
|---|---|
| `SkillService.setDisabled(projectId: string, name: string, disabled: boolean)`：scopeKey 固定 `project:{pid}`（`disabledScopeKeyOfProject`），disabled=true 落行、false 删行，**只影响当前项目** | `service/skills/port/skills.port.ts:83-88`；`service/skills/impl/skills.service.ts:92-94`、`:363-373` |
| `effectiveSkills(projectId)`：并行 `listSkills("global")` + `listSkills({projectId})` + `disabledRules.listDisabledNames("project:{pid}")`，喂纯函数 `EffectiveSkills.compute`——**只读 project 行** | `impl/skills.service.ts:270-277` |
| 负清单仓储 `SkillDisabledRuleRepository.listDisabledNames(scopeKey): Promise<string[]>`；`removeAllScopesByName`（global 技能删除清所有域行）；`renameByName(scopeKey \| null, from, to)`——**null scope 迁移所有域的行已实现**（global 改名连带现成） | `domain/repo/skills/port/skill-disabled-rule.port.ts:10`、`:22`、`:24-36`；impl 调用 `impl/skills.service.ts:402-404`、`:534-537` |
| `skill_disabled_rule` 表：`scope_key TEXT NOT NULL, skill_name TEXT NOT NULL, PRIMARY KEY(scope_key, skill_name)`；建表注释明说「当前约定为 project:{pid}，**全局域预留**」 | `generated/schema/schema.generated.ts:195-201`（注释 `:196`） |
| `EffectiveSkillsInput` 注释：「本期负清单只有 project 域写入路径（全局域行预留、无 UI 写入）」 | `domain/component/effective-skills/effective-skills.ts:16-22` |
| `EffectiveSkills.compute`：global ∪ project、同名项目覆盖、`disabled.has(s.name)` 按名标 disabled、`effective = valid && !disabled`（纯函数，本方案不改） | `effective-skills.ts:55-78` |
| `SkillListItem extends SkillSummary`：只有 `files` 附加字段，**无 disabled** | `domain/model/skills/skill-service-types.ts:13-16` |
| `updateSkillInfo(location, changes)`：单事务「校验门 → 目录迁移（entry_id/revision 历史跟随）→ front matter 同步 → 负清单行迁移」；`SkillInfoChanges = {newName?, description?, displayName?}`；校验门含 newName 窄正则、global 域内置不可改名（SKILL_BUILTIN_RENAME）、保留名拒（SKILL_BUILTIN_NAME_RESERVED）、域内撞目录拒（SKILL_ALREADY_EXISTS）、displayName 字符校验与查重（SKILL_INVALID_NAME / SKILL_DISPLAY_NAME_DUPLICATE）；**front matter 解析成功才重写，invalid 技能跳过重写** | `skills.port.ts:95-112`（注释）；`skill-service-types.ts:29-34`、`:52-63` |
| `SkillName.validate(name)`：空串 `error.skill.invalid_name.empty`、非 `[a-z0-9-]{1,64}` 报 `error.skill.invalid_name.pattern`；`SkillName.validateDisplayName`：空/`.`开头/空白/`/` 报 `error.skill.invalid_display_name` | `domain/model/skills/skill-name.ts:39-47`、`:55-60` |
| `suggestSkillName(displayName)`：窄字符集滑杆；**纯中文产出空串**（mobile 专用，文件头明说「调用方按 SkillName.validate 的失败文案就地报错」——R7 要改调用方行为，不改本函数） | `apps/mobile/src/lib/logic/skills/skill-name-suggest.ts:6-8`、`:14-18` |
| mobile 出口 `SkillsService.service(): SkillService`（惰性工厂转发）——core 契约加方法后 mobile **无需改 service 文件**即可用 | `apps/mobile/src/lib/service/skills/skills.service.ts:23-45` |
| 导出链（R5 复用，不改）：`exportZip` → `Repositories.get().vfsIo.exportBytes` → 系统「另存为」，`'saved'|'cancelled'` | `lib/service/skills/skills.service.ts:31`、`:43` |

### 2.8 i18n 真源与生成链

- `ui.skills.*` 键真源：`packages/core/resources/i18n/ui/zh-CN/agent.yaml`（skills 块 `:145-259`）与 `packages/core/resources/i18n/ui/en-US/agent.yaml`（skills 块 `:131` 起）。mobile 经 `coreT({key})` 消费。
- 现成可复用键：`ui.skills.export_zip`（zh `:186`/en `:185`）、`ui.skills.skill_aria`（zh `:212`）、`ui.skills.enable_failed/disable_failed`（zh `:246-247`）、`ui.skills.delete_title/delete_confirm_frame/scope_hint_global/scope_hint_project`（zh `:190`、`:259`、`:202`、`:204`）、`ui.skills.name_generated_hint`（zh `:173`）、`ui.skills.skill_name_label`（zh `:172`）、`ui.common.deleted/delete_failed/zip_saved/export_failed/cancel/delete/field_saved/set_failed`（均在用）。
- 拟删键 `ui.skills.view`（zh `:187`/en `:186`）与 `ui.skills.menu_aria`（zh `:211`/en `:210`）：全仓生产引用只有 mobile 管理页（`apps/desktop`、`packages/core/src` 均 grep 零命中，命中仅在生成物 `generated-catalog.ts` / `keys.ts`）。
- catalog 生成：`node packages/core/scripts/gen-i18n-catalog.mjs`（脚本用 `import.meta.url` 定位，任意 cwd 可跑；`packages/core/scripts/gen-i18n-catalog.mjs:1-13`）；悬空键守卫 `node scripts/check-dangling-keys.mjs`（repo 根执行，零消费键会红，`scripts/check-dangling-keys.mjs:1-3`）。

### 2.9 受影响的测试锁定点（均已读）

| 文件 | 锁定内容 | 位置 |
|---|---|---|
| `apps/mobile/__tests__/skill-form-screen-contract.test.ts` | D-1 保留名门在 `vfsIo.import` 之前；重写分支直写；「技能名称随展示名自动生成（suggestSkillName），**编辑模式锁死原目录名**」的 it（锁 import 与 `suggestSkillName(displayName)` 调用形态——改动后断言本体仍成立，但 it 描述需更新） | `:25-34`、`:36-48`、`:64-67` |
| `apps/mobile/__tests__/skill-form-screen.test.tsx` | edit 名称行只读值断言（`skill-form-skill-name`）、`skill-form-save` 按钮断言、`updateSkillInfo` 调用断言（无 newName）、纯中文报错断言、mock 表（无 deleteSkill / AppConfirm / setDisabled） | `:196-222`、`:338-371`、`:24-45` |
| `apps/mobile/__tests__/skills-settings-screen.test.tsx` | 「点行进技能详情」（`SkillDetail` navigate 断言）、行菜单顺序/查看/编辑信息四条用例、批量态「菜单换勾选圈」、mock 表（无 setDisabled/disabledNames） | `:184-192`、`:367-412`、`:296-298`、`:31-39` |
| `apps/mobile/__tests__/skill-panel-screen.test.tsx` | 「开关乐观翻转，写入失败回滚并提示」——setDisabled 调用形态随签名参数化要同步 mock 断言 | 用例清单 `:159` |
| `packages/core/test/skills/skills.service.test.ts` / `effective-skills.test.ts` | core 服务与合并视图测试，global scope 扩展后补用例 | 文件在 `packages/core/test/skills/` |

---

## 3. 目标交互（逐入口写清点击后发生什么）

### 3.1 设置·技能管理页（全局页签，`SkillsSettingsScreen`）

| 入口 | 点击后发生 |
|---|---|
| 技能行（普通态，含 invalid） | 进入技能编辑页：`navigate('SkillForm', {mode:'edit', domain:'global', name: row.name})`（R1/R8） |
| 技能行行尾开关（普通态） | 拨动 = 切换该**全局**技能是否加载：写库 `setDisabled({global: true}, name, disabled)`；成功只翻转本行开关，无加载圈；失败 toast「启用失败/关闭失败」开关回弹。失效（invalid）技能的开关自身禁用（R4/R8，全局 scope 语义见待确认 §9.1） |
| 技能行长按 | 进多选（现状不变）；多选态行尾是勾选圈（R4） |
| 多选胶囊「删除」 | 现状不变：`confirmDeleteRows(选中行)` |
| 多选胶囊「导出」（新增） | 恰好选中 1 个时可用：对选中行走 `runSkillZipExport`（系统另存为，成功 toast `ui.common.zip_saved`）；0 个或 ≥2 个置灰（R5） |
| 顶栏「新建」浮窗 | 现状不变（新建技能 / 导入 ZIP） |
| 顶栏「?」 | 现状不变（页签说明弹窗） |

### 3.2 设置·技能管理页（项目技能页签）

| 入口 | 点击后发生 |
|---|---|
| 项目卡片内技能行（普通态，含 invalid） | `navigate('SkillForm', {mode:'edit', domain:'project', name, projectId})`（R1/R8） |
| 技能行行尾开关（普通态） | 写库 `setDisabled({projectId: row.projectId}, name, disabled)`——只影响该项目（与 SkillPanel 完全同一张负清单）；成功只翻本行；其余同全局行口径（R4/R8） |
| 长按 / 勾选圈 / 胶囊删除 / 胶囊导出 | 同 3.1 |
| 项目卡片卡头 | 不可点、不进多选（现状不变） |

### 3.3 技能编辑页（`SkillFormScreen` mode='edit'）

| 入口 | 点击后发生 |
|---|---|
| 顶栏返回键 | `goBack()` 回列表（现状） |
| 右上角动作 1：「技能文件」 | `navigate('SkillDetail', {domain, name: currentName, projectId?})`——`currentName` 是改名后的最新目录名（R1/R2/R6） |
| 右上角动作 2：「删除」（红色） | `AppConfirm.confirm({title: ui.skills.delete_title, message: <范围提示 + delete_confirm_frame>, cancel: {ui.common.cancel}, confirm: {label: ui.common.delete, danger: true}})`；确认后 `deleteSkill(targetRef)`，成功 toast `ui.common.deleted` + `goBack()`；失败 toast `ui.common.delete_failed` 留在本页；取消/无选择不动（R2） |
| 展示名行 | 点行弹输入框，确定**就地提交**：`updateSkillInfo(targetRef, {displayName})`（值没变行组件不提交）；成功行组件自动 toast「已保存」；失败 toast「设置失败」+ 展示名行下方红字（R3/R7） |
| 技能名称行 | 点行弹输入框（弹窗内 `SkillName.validate` 拦非法名，红字不关窗）；确定就地提交 `updateSkillInfo(targetRef, {newName})`——目录迁移、负清单行迁移、history 跟随全部由 core 单事务完成；成功后页面记录新名（后续跳文件页/再改名以它为准）+ 行下红字清空；失败 toast「设置失败」+ 名称行下方红字（R7） |
| 描述行 | 点行弹多行输入框，确定就地提交 `updateSkillInfo(targetRef, {description})`（R3） |
| 底部 | 无胶囊按钮（R3） |

### 3.4 技能编辑页（mode='create' / 'import'，保留胶囊）

| 入口 | 点击后发生 |
|---|---|
| 展示名行（draft） | 草稿回写 `displayName`；`skillName` 派生：用户**没手动改过名称**时跟随 `suggestSkillName(displayName)`，**手动改过后不再被覆盖**（R7） |
| 技能名称行（draft，新增可编辑） | 点行弹输入框，初始值 = 当前生效名（自动生成值或手动值）；提交非空 → 记「已手动改过」，名称固定为手填值；提交空串 → 清除「已手动改过」，恢复跟随展示名生成；非法名（非空且 `SkillName.validate` 失败）→ 名称行下方红字 + 创建/导入按钮置灰；**纯中文展示名生成空串 → 不报错**，名称行显示占位「填好展示名后自动生成」等待手填，按钮置灰直到名称非空（R7） |
| 范围分段 / 所属项目 | 现状不变 |
| 底部「创建 / 导入」 | 现状流程不变（查重 → import 先过保留名门 → 落盘 → replace 进技能文件页）；错误就地分流：名称类（查重、保留名）报在名称行下方，其余（zip 落盘等）保持表单底部红字（R3/R7） |

### 3.5 会话技能面板（`SkillPanelScreen`）——只同步签名，不改交互

- 开关交互保持现状（乐观翻转 + 失败回滚）；仅因 core `setDisabled` 签名参数化，调用点改为 `setDisabled({projectId}, name, disabled)`（§9.5 待确认项不影响本条，签名形态见 §4.1）。管理页与管理页之外的两处列表靠「聚焦重载」同步同一张负清单（面板 `focusSilent: true`，管理页聚焦 reload）。

---

## 4. 改动清单（文件 × 签名级变更）

### 4.1 core：`packages/core/src/service/skills/port/skills.port.ts` + `impl/skills.service.ts`

**新增类型（port 文件）**：

```ts
/** 负清单语境：项目域（只影响该项目）或全局域（对所有项目生效）。 */
export type SkillDisableScope = {readonly projectId: string} | {readonly global: true};
```

**签名变更（破坏性，调用点同步改）**：

```ts
// 旧：setDisabled(projectId: string, name: string, disabled: boolean)
setDisabled(scope: SkillDisableScope, name: string, disabled: boolean): Promise<Result<void, AppError>>;

// 新增读出口（mobile 管理页开关初值的数据源；同一张负清单表的读窗口，不是新状态）
disabledNames(scope: SkillDisableScope): Promise<Result<ReadonlySet<string>, AppError>>;
```

**impl 变更（`impl/skills.service.ts`）**：

1. `disabledScopeKeyOfProject`（`:92-94`）旁收敛一个 `skillDisableScopeKeyOf(scope): string`：`'projectId' in scope ? \`project:${scope.projectId}\` : 'global'`（`disabledScopeKeyOfProject` 内联进它，不留两个 mapper）。
2. `setDisabled`（`:363-373`）：`const scopeKey = skillDisableScopeKeyOf(scope)`，其余逻辑不动。
3. 新增 `disabledNames(scope)`：`Result.ok(new Set(await this.disabledRules.listDisabledNames(skillDisableScopeKeyOf(scope))))`。
4. `effectiveSkills`（`:270-277`）：`disabledNames` 改为并集 `[...listDisabledNames(\`project:${projectId}\`), ...listDisabledNames('global')]` 后传 `EffectiveSkills.compute`（compute 本体与 `EffectiveSkillsInput` 类型不动；port 注释「只影响当前项目」与 `effective-skills.ts:16-22` 的「本期只有 project 域写入路径」注释同步更新为「global 行使技能对所有项目禁用」）。
5. 连带已有行为复核（不改码，写测试钉住）：global 技能删除 `removeAllScopesByName` 会清掉 global 行与所有 project 行（`:404`）；改名 `renameByName(null, ...)` 迁移所有域的行（`:534-537`）——global 行的删除/改名连带**现成**，零新增。

> ⚠️ 本步是「待确认 §9.1（全局开关语义）」的实现前提；若负责人选备选语义，本步改为「不动 core，全局页签开关按备选实现」，§4.3/§4.4 的行数据组装随之调整。

### 4.2 mobile：`SkillsSettingsScreen.tsx`（R1/R4/R5/R6/R8）

**类型与数据**：

- `SkillRow` 增加 `disabled: boolean`（`:52-58`）。
- `SkillsPayload.globalSkills` 从 `SkillListItem[]` 改为 `globalRows: SkillRow[]`（`disabled` 必须落在 `SkillRow` 层——`SkillListItem` 是 core 类型、无 disabled 字段；`:61-65`、`:67-71` 的 `EMPTY_PAYLOAD`、`:141` 的解构同步改）。
- `useFocusListReload` 解构增加 `setRows`（`:99-103`）。
- fetcher（`:104-132`）：并行增加 `Services.get().skills.service().disabledNames({global: true})`（失败 `throw error` 同现有口径）；global 行在 fetcher 内组装 `disabled: globalDisabledNames.has(item.name)`（`:146-154` 的 `globalRows` useMemo 併入 fetcher，`rows` 选择处 `:156` 改读 `payload.globalRows`）；每个项目的组装分支并行增加 `disabledNames({projectId: p.id})`，行组装 `disabled: names.has(item.name)`。

**R1 + R8 行点击**：

- `openDetail`（`:160-166`）改名为 `openEditor`，目标改为：

```ts
navigation.navigate('SkillForm', {mode: 'edit', domain: row.domain, name: row.name, ...(row.domain === 'project' && row.projectId != null ? {projectId: row.projectId} : {})});
```

- 两页签行 onPress（`:409-415`、`:440-446`）非多选分支 `openDetail(row)` → `openEditor(row)`。invalid 行不拦（见边界 §6.1）。

**R4 行开关**：

- 新增 `togglingRef = useRef(false)` 与 `toggleLoad(row: SkillRow, nextEnabled: boolean)`（照模型页口径，样板 `ProviderDetailScreen.tsx:225-231`；防连点照 SkillPanel `:91-94`）：

```ts
const toggleLoad = async (row: SkillRow, nextEnabled: boolean) => {
    if (togglingRef.current) return;
    togglingRef.current = true;
    try {
        const scope = row.domain === 'global' ? ({global: true} as const) : ({projectId: row.projectId!} as const);
        const r = await Services.get().skills.service().setDisabled(scope, row.name, !nextEnabled);
        if (!r.ok) throw r.error; // nm-throw: keep — UI 回调解包边界
        setRows(prev => (row.domain === 'global'
            ? {...prev, globalRows: prev.globalRows.map(s => (s.name === row.name ? {...s, disabled: !nextEnabled} : s))}
            : {...prev, projectSkills: prev.projectSkills.map(t => (t.projectId === row.projectId && t.name === row.name ? {...t, disabled: !nextEnabled} : t))}));
    } catch (cause) {
        showToast(ToastMessage.toast(coreT({key: nextEnabled ? 'ui.skills.enable_failed' : 'ui.skills.disable_failed'}), cause), {kind: 'error'});
    } finally {
        togglingRef.current = false;
    }
};
```

> `setRows` 翻转作用在 `SkillsPayload` 的对应列表上；不调 `reload`（不拉加载圈）。
> 失败 toast 文案键复用 `ui.skills.enable_failed` / `ui.skills.disable_failed`（zh `agent.yaml:246-247`）。

- 两页签 trailing（`:404-408`、`:450-454`）普通态分支改为：

```tsx
<PreferenceSwitch
    value={!row.disabled}
    onChange={next => { void toggleLoad(row, next); }}
    disabled={!row.item.valid}
    accessibilityLabel={coreT({key: row.domain === 'global' ? 'ui.skills.load_switch_aria_global' : 'ui.skills.load_switch_aria', params: {name: row.name}})}
    testID={`${rowTestID}-switch`}
/>
```

  多选态分支保持 `BatchCheckbox`（R4）。行级 `disabled` 不要加（`ListRow.disabled` 会连 onPress 一起禁，`ListRow.tsx:35/:81`；「开关自身禁用、行仍可点」的语义同 SkillPanel `:154`）。
- 新 import：`PreferenceSwitch`（`@/ui/preference-row/PreferenceSwitch`）。

**R5 胶囊导出**：

- `BatchMode` 的 `actions`（`:250`）从一项改两项（顺序：删除在前、导出在后，跟随会话/文件胶囊「danger 在前」惯例——顺序见待确认 §9.4）：

```tsx
actions={[
    {key: 'delete', label: coreT({key: 'ui.common.delete'}), line: 'trash', danger: true, onPress: () => confirmDeleteRows(rows.filter(r => batch.isSelected(rowKey(r))))},
    {key: 'export', label: coreT({key: 'ui.skills.export_zip'}), line: 'export', disabled: batch.selectedCount !== 1,
     onPress: () => { const targets = rows.filter(r => batch.isSelected(rowKey(r))); if (targets.length === 1) void runSkillZipExport(targets[0]!); }},
]}
```

- `runSkillZipExport`（`:257-282`）**原样复用**，零改动（单技能导出流程，R5 明确）。

**R6 移除行菜单**：

- 删 `rowMenuItems`（`:317-332`）、`handleMenuAction`（`:285-315`）、`menuKey`/`setMenuKey` state（`:90-91`）。
- 删两处 trailing 普通态的 `PopoverMenu` + `IconButton line="dots"`（随 R4 被开关替换，自然消失）。
- 删 import：`SKILL_ENTRY_FILE`（`:19`）、`PopoverMenu`/`PopoverMenuItem`（`:34`）；`Path`/`VfsRoots` 保留（`runSkillZipExport` 仍用，`:264`）。
- view 分支独有的 `FileEditor` 跳转逻辑随 `handleMenuAction` 删除（看技能文件的新路径 = 编辑页顶栏动作）。

### 4.3 mobile：`SkillFormScreen.tsx`（R2/R3/R7）

**state 增删**：

- 删：`dirty`（`:160`）、`canSubmit` 里的 `dirty` 门、`submitEdit`（`:260-286`）、`submit`（`:288-297`）、`submitAction` 的 save 分支（`:317-318`）。
- `error` 拆三个：`nameError` / `displayNameError` / `formError`（均 `string | undefined`）；`setError` 全部调用点分流（见下）。
- 增 `nameEdited: boolean` + `manualName: string`（create/import 名称跟随逻辑）；增 `currentName: string`（edit 当前目录名，初始 `editName ?? ''`，改名成功后更新）。
- 增 `editLoaded = mode !== 'edit' || item != null`（edit 三行 commit preference 在加载完成前传 `undefined`，行禁用）。

**R7 名称派生（create/import）**：

```ts
const skillName = useMemo(
    () => (mode === 'edit' ? currentName : nameEdited ? manualName : suggestSkillName(displayName)),
    [mode, currentName, nameEdited, manualName, displayName],
);
const onNameChange = (next: string) => {
    const filled = next.trim().length > 0;
    setNameEdited(filled);
    setManualName(filled ? next : '');
    setNameError(undefined);
};
```

- `nameInvalid`（`:155`）改为：`mode !== 'edit' && skillName !== '' && SkillName.validate(skillName) != null`——**空串不再报 `invalid_name.empty`**（纯中文展示名留空让用户手填，R7）。
- `canSubmit`（`:161`）改为（create/import 用）：`!creating && !picking && displayNameFilled && skillName !== '' && !nameInvalid && !projectMissing && !descriptionMissing && !importMissing`（去掉 dirty）。
- `inlineError`（`:163-169`）拆分：`nameInvalid` → `nameError`；create/import 的提交期错误按名称类分流进 `nameError`，其余进 `formError`（见 submitCreate 分流）。

**R7 名称行与三行的行组件改造**：

- 名称行（`:400-406`）`PreferenceRow` → `PreferenceTextRow testID="skill-form-skill-name"`：
  - create/import：`preference={{mode: 'draft', value: skillName, onChange: onNameChange}}`；`placeholder={coreT({key: 'ui.skills.name_generated_hint'})}`（现成键，占位符 R9 允许）；`autoCapitalize="none" autoCorrect={false}`；**不传 validate**（非法名允许写入草稿，靠行下红字 + 按钮置灰，同现状口径）。
  - edit：`preference={editLoaded ? {mode: 'commit', value: currentName, onCommit: commitSkillName, onFailed: err => setNameError(FormatError.format(err))} : undefined}`；`validate={next => { const v = SkillName.validate(next); return v != null ? coreT(v) : undefined; }}`（非法名在弹窗内拦）。
- 展示名行（`:391-399`）：create/import 保持 draft 不动；edit 改 `preference={editLoaded ? {mode: 'commit', value: displayName, onCommit: commitDisplayName, onFailed: err => setDisplayNameError(FormatError.format(err))} : undefined}`，并加 `validate={next => { const v = SkillName.validateDisplayName(next); return v != null ? coreT(v) : undefined; }}`（空串/含空白/`/`/`.`开头在弹窗内拦，复用 core 单源）。
- 描述行（`:407-413`）：create/import 保持 draft；edit 改 `preference={editLoaded ? {mode: 'commit', value: description, onCommit: commitDescription, onFailed: err => setFormError(FormatError.format(err))} : undefined}`。
- edit 的三个 onCommit（复用 core `updateSkillInfo` 的 `newName` 能力，`skills.port.ts:109-112`）：

```ts
const commitSkillName = useCallback(async (next: string): Promise<Result<void, Error>> => {
    if (next === currentName) return Result.ok(undefined);
    const r = await Services.get().skills.service().updateSkillInfo(editTarget, {newName: next});
    if (!r.ok) return Result.err(r.error);
    setCurrentName(next); // 改名后：跳文件页与再次改名的基线跟新
    setNameError(undefined);
    return Result.ok(undefined);
}, [currentName, editTarget]);

const commitDisplayName = useCallback(async (next: string): Promise<Result<void, Error>> => {
    if (next === (item?.displayName ?? '')) return Result.ok(undefined);
    const r = await Services.get().skills.service().updateSkillInfo(editTarget, {displayName: next});
    if (!r.ok) return Result.err(r.error);
    setDisplayName(next);
    setDisplayNameError(undefined);
    return Result.ok(undefined);
}, [item, editTarget]);

const commitDescription = useCallback(async (next: string): Promise<Result<void, Error>> => { /* 同构：{description: next}，成功 setDescription */ }, [item, editTarget]);
```

  其中 `editTarget = useMemo(() => ({domain: editDomain as SkillDomain, name: currentName, ...(editDomain === 'project' && editProjectId != null ? {projectId: editProjectId} : {})}), [editDomain, currentName, editProjectId])`。
  注意：`onCommit` 返回 `Result.err(r.error)` 时 `usePreferenceCommit` 会弹「设置失败」toast + 回调 `onFailed`（`usePreferenceCommit.ts:53-60`）——即失败 = toast + 行下红字并存（待确认 §9.3）。

**R7 submitCreate 错误分流（`:188-257`）**：

- 查重失败（`:204-207`）→ `setNameError(coreT({key: 'ui.skills.domain_name_conflict', params: {name: skillName}}))`。
- 保留名门失败（`:213-216`）→ `setNameError(FormatError.format(reserved.error))`。
- `writeSkillFile` 失败（`:236`、`:244`）→ `AppErrorOps.is(err, 'SKILL_BUILTIN_NAME_RESERVED')` 时 `setNameError(FormatError.format(...))`，否则 `setFormError(...)`。
- `vfsIo.import` 失败、路径 join 失败、catch 兜底 → `setFormError`。
- 成功 `replace('SkillDetail')`（`:246-251`）不变。

**R3 底部胶囊**：

- `submitAction` 只剩 import/create 两分支（`:319-323`）。
- 胶囊挂载改条件：`{mode !== 'edit' ? <BatchActionCapsule testIDPrefix="skill-form" actions={[submitAction]} insetsBottom={insets.bottom} /> : null}`（`:417`）。
- `capsuleInset`（`:63`）改 `useBatchModeBottomInset(mode !== 'edit')`（edit 时 0，内容不被胶囊占位）。

**R2 顶栏动作位**：

- `syncHeader`（`:308-313`）在 edit 模式追加 `action`（editLoaded 才给，照 ModelSampling 的「读到后才出现」口径）：

```tsx
const syncHeader = useCallback(() => {
    const actions = mode === 'edit' && editLoaded ? (
        <View style={styles.headerActions}>
            <IconButton line="doc" tone="primary" accessibilityLabel={coreT({key: 'ui.skills.open_files'})} testID="skill-form-open-files"
                onPress={() => navigation.navigate('SkillDetail', {domain: editDomain!, name: currentName, ...(editDomain === 'project' && editProjectId != null ? {projectId: editProjectId} : {})})} />
            <IconButton line="trash" tone="danger" accessibilityLabel={coreT({key: 'ui.common.delete'})} testID="skill-form-delete" onPress={() => void handleDelete()} />
        </View>
    ) : undefined;
    setStackOverride({title, action: actions});
    return () => setStackOverride(undefined);
}, [setStackOverride, title, mode, editLoaded, editDomain, editProjectId, currentName, navigation, handleDelete]);
useFocusEffect(syncHeader);
```

  - 两按钮必须自己包 row `View`（`AppHeader.actionSlot` 无 flexDirection，`AppHeader.tsx:124`）；`styles.headerActions = {flexDirection: 'row', alignItems: 'center'}`。
  - `title` 分支（`:300-307`）的回落值 `editName` 改用 `currentName`（改名后标题跟随）。
  - `handleDelete`（照 ModelSampling `:177-191`）：

```tsx
const handleDelete = useCallback(async () => {
    const picked = await AppConfirm.confirm({
        title: coreT({key: 'ui.skills.delete_title'}),
        message: `${coreT({key: editDomain === 'global' ? 'ui.skills.scope_hint_global' : 'ui.skills.scope_hint_project'})}${coreT({key: 'ui.skills.delete_confirm_frame', params: {names: `「${currentName}」`}})}`,
        cancel: {label: coreT({key: 'ui.common.cancel'})},
        confirm: {label: coreT({key: 'ui.common.delete'}), danger: true},
    });
    if (picked !== 'confirm') return;
    const r = await Services.get().skills.service().deleteSkill(editTarget);
    if (!r.ok) { showToast(ToastMessage.toast(coreT({key: 'ui.common.delete_failed'}), r.error), {kind: 'error'}); return; }
    showToast(coreT({key: 'ui.common.deleted'}), {kind: 'success'});
    navigation.goBack();
}, [editDomain, currentName, editTarget, navigation, showToast]);
```

- 新 import：`AppConfirm`（`@/lib/app-confirm`）、`IconButton`（`@/ui/button/IconButton`）、`AppErrorOps`（`@novel-master/core/errors`）、`FormatError`（`@/lib/errors/format-error`）、`Result`（`@novel-master/core/errors`）；`View` 已在。

### 4.4 mobile：`SkillPanelScreen.tsx`（连带，一行）

- `:104` 调用形态随签名改：`setDisabled({projectId}, skill.name, !nextEnabled)`；交互口径（乐观翻转 + 失败回滚）**不动**。依赖数组不变。

### 4.5 i18n（R9，两份 YAML 同步改）

`packages/core/resources/i18n/ui/{zh-CN,en-US}/agent.yaml` 的 `skills:` 块：

| 键 | zh-CN | en-US | 用途 |
|---|---|---|---|
| `open_files`（新增） | 技能文件 | Skill files | 编辑页顶栏「跳技能文件页」按钮 aria |
| `load_switch_aria`（新增） | 技能 {name} 加载开关 | Toggle loading of skill {name} | 管理页项目行开关 aria |
| `load_switch_aria_global`（新增） | 全局技能 {name} 加载开关 | Toggle loading of global skill {name} | 管理页全局行开关 aria |
| `view`（删除，zh `:187`/en `:186`） | — | — | R6 移除唯一消费点；悬空键守卫要求删（§2.8） |
| `menu_aria`（删除，zh `:211`/en `:210`） | — | — | 同上（⋮ 按钮不复存在） |

改完执行 `node packages/core/scripts/gen-i18n-catalog.mjs` 重建 catalog，再 `node scripts/check-dangling-keys.mjs` 守零悬空。界面上不加任何解释性小字（开关语义靠 aria，R9）。

### 4.6 明确不动的东西

- `SkillDetailScreen.tsx`：零改动（R6）。
- `lib/logic/skills/skill-name-suggest.ts`、`skill-ui.ts`、`lib/hooks/skills/*`、`lib/service/skills/skills.service.ts`：零改动。
- `EffectiveSkills.compute`、负清单仓储、`skill_disabled_rule` 表结构：零改动（global scope 走预留的 scope_key 值 `'global'`）。
- 管理页顶栏「新建/导入 ZIP」浮窗、「?」说明弹窗、`useBatchDeleteConfirm`、下拉刷新、`focusSilent` 现状（管理页未传，聚焦拉指示器——开关不触发 reload，与本方案无冲突）。

---

## 5. 与现成能力的复用关系（R4 明确「不要另造」的对照表）

| 需求点 | 复用的现有实现 | 不新造的东西 |
|---|---|---|
| 行开关组件 | `PreferenceSwitch`（`ui/preference-row/PreferenceSwitch.tsx:20-51`，SkillPanel `:154` 同款用法） | 不写新开关组件 |
| 开关状态来源 | 同一张 `skill_disabled_rule` 负清单表；读 = `disabledNames(scope)`（§4.1 新增的读窗口）+ `effectiveSkills` 的合并视图；写 = `setDisabled(scope, ...)`（同一方法，仅 scope 参数化） | 不另造状态/第二张表/第二套读写 |
| 开关交互口径 | 模型管理页 `ProviderDetailScreen.tsx:225-231`（写库成功才 `setRows` 翻本行、不 reload）+ SkillPanel 的 `togglingRef` 防连点（`:91-94`） | 不写新 hook（`useFocusListReload.setRows` 够用，`useFocusListReload.ts:33-34`） |
| 失败文案 | `ui.skills.enable_failed` / `disable_failed`（现成键） | 不加新 toast 键 |
| 编辑页顶栏删除 | `ModelSamplingScreen.tsx:177-199` 的 `handleDelete` + 顶栏写法照抄；确认弹窗 `AppConfirm.confirm`（`lib/app-confirm.ts:62-75`） | 不新写弹窗体系 |
| 删除执行 | core `deleteSkill`（连带清负清单行，`impl/skills.service.ts:395-405`） | 不绕开 core |
| 跳技能文件页 | `navigate('SkillDetail', ...)`（路由参数形态 `types.ts:100-104`，管理页/面板现成同款） | 不加新路由 |
| 多选导出 | `runSkillZipExport`（`SkillsSettingsScreen.tsx:257-282`）+ `Services.get().skills.exportZip`（系统另存为链） | 不写第二条导出链 |
| 胶囊置灰 | `BatchCapsuleAction.disabled`（`BatchActionCapsule.tsx:30`、`:54-72`） | 不改 BatchMode |
| 就地提交 | `PreferenceTextRow` / `PreferenceLongTextBoxRow` 的 `mode:'commit'` + `usePreferenceCommit`（ProviderDetail 先例 `ProviderDetailScreen.tsx:314-334`） | 不自写提交队列 |
| 名称校验 | `SkillName.validate` / `validateDisplayName`（core 单源，`skill-name.ts:39-60`）+ `updateSkillInfo` 校验门（保留名/重名/内置不可改名） | 不复制正则、不在 mobile 预判保留名 |
| 改名 | `updateSkillInfo({newName})`（目录迁移 + 负清单行迁移 + history 跟随单事务，`skills.port.ts:95-112`） | 不手写目录迁移 |

---

## 6. 边界情况

1. **invalid 技能行点击**：不拦（现状行点击也不拦）。能正常进编辑页（`listSkills` 含 invalid 条目，`SkillFormScreen.tsx:115-121` 找得到）。但 core 对 invalid 技能「front matter 解析成功才重写，invalid 跳过重写」（`skills.port.ts:98-99`）——invalid 技能在编辑页改展示名/描述会 toast「已保存」而 front matter 实际未写入；改名（目录迁移）仍生效。原「先修 SKILL.md 再改信息」的置灰语义随菜单一起消失，修复通道 = 编辑页右上角「技能文件」。是否要在页面拦/提示见待确认 §9.2。
2. **开关落盘中连点**：`togglingRef` 互斥（第二次拨动直接忽略，无灰态抖动——ref 不驱动渲染，同 SkillPanel `:71-72` 注释口径）。写库成功前行值不变（模型页口径），连点不会产生错序写入。
3. **改名失败**：前端非法名在弹窗内被 `validate` 拦（不关窗）；服务端失败（SKILL_BUILTIN_RENAME / SKILL_BUILTIN_NAME_RESERVED / SKILL_ALREADY_EXISTS）由 `usePreferenceCommit` 弹「设置失败」+ `onFailed` 落名称行下方红字，`currentName` 不更新（跳文件页仍用旧名，正确）。`usePreferenceCommit` 写入期间连点排队、最后一次为准（`:47-102`），不会写丢。
4. **改名成功后的过期引用**：`currentName` 同步更新后，顶栏标题（回落 `currentName`）、跳文件页参数、`editTarget` 都用新名；列表页聚焦 reload 拿新目录名；负清单行由 core 迁移（改名前关闭的技能改名后仍关闭）。
5. **删除目标已被并行删除**：`deleteSkill` 返回 `SKILL_NOT_FOUND` 类 err → toast `ui.common.delete_failed` 留在本页（与 ModelSampling 同口径，不特判）。
6. **编辑页挂载时技能已不存在**：现状 toast `ui.skills.missing_toast` + goBack（`:121-129`），保留。
7. **禁用技能在两处列表的同步**：管理页与会话面板共用同一张负清单；单页面的开关翻转只翻本页行（不触发对端），对端靠聚焦重载同步（面板 `focusSilent: true`、管理页聚焦 reload）。全局 scope 开关关闭的全局技能，在任意项目的 `effectiveSkills` 合并视图中都标 disabled（§4.1 第 4 步并集）。多选/删除/改名的负清单连带全部由 core 既有事务承担（§4.1 第 5 步）。
8. **纯中文展示名（R7 的关键分支）**：`suggestSkillName` 产出空串 → `nameInvalid` 不命中（新条件 `skillName !== ''`）→ 无红字；名称行显示占位 `ui.skills.name_generated_hint`；`canSubmit=false`（`skillName === ''`）；用户手填后走正常校验。create 模式展示名清空 → 派生名空串 → 占位 + 置灰（与现状一致）。
9. **手填名称与导入包元数据冲突**：import 分支的重写逻辑（`SkillFormScreen.tsx:227-237`）以 `skillName`（可能为手填值）为准重写 SKILL.md front matter 的 name——现有分支已覆盖（比较的就是 `skillName`），无新分支。
10. **全局行开关的初值时序**：fetcher 里 `disabledNames` 失败按现有 fetcher 契约 `throw` 进 error 态（toast + rows 不动，`SkillsSettingsScreen.tsx:134-139`），开关初值全 false 的半份数据不会渲染（走 error 态）。
11. **`usePreferenceCommit` 的 commit 成功 toast**：edit 三行提交成功自动 toast `ui.common.field_saved`（`PreferenceTextRow.tsx:58`），原 `ui.skills.info_saved` 不再被编辑页使用（键保留，桌面端在用，不在 mobile 删键范围）。
12. **顶栏动作位宽度**：两按钮包 row View 后 `AppHeader` 的 `actionSlot` 负 margin 只抵消一份按钮外边距（`AppHeader.tsx:122-124`、`:203`），标题居中可能偏 6dp——真机核对项（§8.12），如偏移明显在 `headerActions` 上补 `-6` 单侧 margin，不改 AppHeader。

---

## 7. 测试计划（每条行为一条可测断言）

> mobile 行为测试延续现有 TestRenderer + testID + 行组件 props 断言风格；mock 表同步补 `setDisabled` / `disabledNames` / `deleteSkill` / `AppConfirm`。

### 7.1 `apps/mobile/__tests__/skills-settings-screen.test.tsx`

| # | 断言 | 对应 |
|---|---|---|
| S1 | 全局页签点行（非多选）：`mockNavigate` 收到 `('SkillForm', {mode:'edit', domain:'global', name})`（改写现 `:184-192` 用例） | R1/R8 |
| S2 | 项目页签点行：`('SkillForm', {mode:'edit', domain:'project', name, projectId})` | R1/R8 |
| S3 | 全局行普通态：行内存在 `skills-settings-row-<name>-switch` 且不存在 `skills-settings-menu-<name>`；`PreferenceSwitch` 的 `value` = fetcher 里 `disabledNames({global:true})` 命中与否的翻转 | R4/R8 |
| S4 | 项目行普通态：同 S3，`value` 来自 `disabledNames({projectId})` | R4/R8 |
| S5 | 拨项目行开关：`setDisabled` 收到 `({projectId:'p1'}, name, true)`；resolve 后行 `value` 翻转且 `mockListSkills` 调用次数不增（无 reload、无加载圈） | R4 |
| S6 | 拨全局行开关：`setDisabled` 收到 `({global:true}, name, true)`；成功只翻本行 | R4 |
| S7 | `setDisabled` resolve err：toast 收到 `ui.skills.enable_failed/disable_failed` + `ToastMessage`，行 `value` 回弹，无 reload | R4 |
| S8 | 失效行（`valid:false`）：开关 `disabled=true`（`accessibilityState`），行本身仍可点进编辑页 | R4/边界 6.1 |
| S9 | 多选态：`-switch` 消失、`-check` 出现（改写现 `:296-298`） | R4 |
| S10 | 长按进多选后胶囊两颗：`skills-settings-batch-delete` 与 `skills-settings-batch-export`；export 在 0 选中 `accessibilityState={disabled:true}`、勾 1 行 `{disabled:false}`、勾 2 行 `{disabled:true}` | R5 |
| S11 | 勾 1 行点 export：`exportZip` 收到 `/meta/skills/<name>` 与 `fileName: '<name>.zip'`（exportBytes mock 或 service mock 层断言） | R5 |
| S12 | 行菜单相关旧用例（菜单顺序/查看/编辑信息菜单入口，现 `:367-412`）删除；「查看直达 SKILL.md」断言随删 | R6 |
| S13 | 全局与项目页签的开关/点击行为一致：S3–S5 与 S6/S2 成对出现（同一 describe 两 tab 各跑一遍） | R8 |

### 7.2 `apps/mobile/__tests__/skill-form-screen.test.tsx`

| # | 断言 | 对应 |
|---|---|---|
| F1 | edit 模式：树里不存在 `skill-form-capsule`（无保存按钮）；create/import 仍存在 `skill-form-create` / `skill-form-import` | R3 |
| F2 | edit 三行 `preference.mode === 'commit'`（`rowPropsOf` 断言）；加载完成前（`mockListSkills` pending）`preference === undefined`（行禁用） | R3 |
| F3 | edit 展示名 commit：`onCommit('新展示名')` → `updateSkillInfo` 收到 `(targetRef, {displayName:'新展示名'})`；描述 commit 同构 `{description}` | R3 |
| F4 | edit 顶栏 override `action` 含 `skill-form-open-files` 与 `skill-form-delete` 两颗 `IconButton`（元素断言，照 `headerOverrides` 既有手法）；create/import 模式 action 为 undefined | R2 |
| F5 | 点 `skill-form-open-files`：`navigate('SkillDetail', {domain, name: currentName, projectId?})` | R2/R6 |
| F6 | 点 `skill-form-delete`：`AppConfirm.confirm` 收到 `cancel` + `confirm:{danger:true}`；mock 回 `'cancel'` 时 `deleteSkill` 不被调；回 `'confirm'` 时 `deleteSkill(targetRef)` 被调 + `goBack` + 成功 toast `ui.common.deleted`；reject/err 时 toast `ui.common.delete_failed` 且不 goBack | R2 |
| F7 | create：填英文展示名 → 名称行 value = 生成值；弹窗手填 `my-name` → 名称行 value 变 `my-name`；再改展示名 → 名称仍 `my-name`（不被覆盖） | R7 |
| F8 | create：手填名称后清空提交 → 名称恢复跟随 `suggestSkillName(displayName)` | R7 |
| F9 | create：纯中文展示名 → **无** `skill-form-name-error`、无 `skill-form-error`，按钮置灰，名称行显示占位 `ui.skills.name_generated_hint`（改写现 `:196-222` 中「就地报错」断言） | R7 |
| F10 | create：手填非法名（如 `A_B`）→ `skill-form-name-error` 出现且文案 = `SkillName.validate` 文案，按钮置灰 | R7 |
| F11 | create：名称行 `preference.mode === 'draft'` 且 onChange 接线正确（`rowPropsOf` 断言） | R7 |
| F12 | edit 名称 commit：`onCommit('new-name')` → `updateSkillInfo` 收到 `(targetRef, {newName:'new-name'})`；成功后 `currentName` 更新（再点 open-files 的 navigate 参数是新名） | R7 |
| F13 | edit 名称 commit 失败（mock err）：`skill-form-name-error` 出现（FormatError 文案） | R7 |
| F14 | edit 展示名 commit 失败：`skill-form-display-name-error` 出现 | R7 |
| F15 | create 提交查重命中：红字落在 `skill-form-name-error`；zip 落盘失败：红字落在 `skill-form-error`（分流断言） | R7 |

### 7.3 `apps/mobile/__tests__/skill-form-screen-contract.test.ts`

- it 描述「编辑模式锁死原目录名」改为反映新语义（create/import 名称行可手填、跟随建议值），断言本体（`suggestSkillName` import + `suggestSkillName(displayName)` 调用形态）保持成立（现 `:64-67`）；D-1 与重写分支用例不动（`:25-48`）。

### 7.4 `apps/mobile/__tests__/skill-panel-screen.test.tsx`

- 「开关乐观翻转，写入失败回滚并提示」（`:159`）：mock 断言同步为 `setDisabled({projectId}, name, disabled)`（仅调用形态，交互口径不变）。

### 7.5 `packages/core/test/skills/skills.service.test.ts` + `effective-skills.test.ts`

| # | 断言 |
|---|---|
| C1 | `setDisabled({global:true}, name, true)` 落 `('global', name)` 行；false 删行 |
| C2 | `disabledNames({projectId})` / `disabledNames({global:true})` 各自返回对应 scope 的名单 |
| C3 | `effectiveSkills(pid)`：仅 global 行命中 → 该技能 `disabled=true`；仅 project 行命中 → 同；两行都没有 → false |
| C4 | global 技能改名：`(global, old)` 与各 project 行一起迁移到新名（钉 `renameByName(null)` 既有行为） |
| C5 | global 技能删除：global 行与所有 project 行一起被清（钉 `removeAllScopesByName` 既有行为） |

### 7.6 全量回归口径

- mobile：`cd apps/mobile && npx jest __tests__/skills-settings-screen.test.tsx __tests__/skill-form-screen.test.tsx __tests__/skill-form-screen-contract.test.ts __tests__/skill-panel-screen.test.tsx __tests__/skills.service.test.ts __tests__/skill-detail-screen.test.tsx __tests__/skill-name-suggest.test.ts`（红先降并发复跑，nm-code-style §7）；随后全量 mobile jest。
- core：`cd packages/core && npm test -- test/skills`（脚本形态按 `packages/core/package.json:162` 的 `run-tests.mjs`）。
- 改动文件 lint；catalog 重建后 `node scripts/check-dangling-keys.mjs`。

---

## 8. 真机人工核对清单

1. 管理页全局页签：关闭某全局技能 → 进入任一项目的会话详情·技能管理，该技能显示关闭；`$` 选择器（SkillPicker）该行带「已关闭」标且压暗但可选（显式引用优先，既有设计）。
2. 管理页项目页签：关闭某项目技能 → 仅该项目面板关闭，其他项目不受影响。
3. 开关快速连拨：无灰态抖动、无重复写库、无加载圈；断网/停库模拟失败 → toast「启用失败/关闭失败」、开关回弹。
4. 两页签行点击均进编辑页（标题 = 展示名）；返回回列表。
5. 编辑页右上角「技能文件」跳文件页（路径卡片根一级 = 技能名）；「删除」红色；确认弹窗取消/确认两分支；确认后回列表且行消失（列表自动刷新）。
6. 编辑页改名称：返回列表名称已更新；再进编辑页名称行是新名；跳文件页根一级是新名；改名前关闭过的技能改名后仍关闭（负清单行迁移）。
7. 新建：英文展示名自动生成名称 → 手改名称 → 再改展示名名称不被覆盖 → 清空名称再改展示名恢复跟随；纯中文展示名无红字、手填名称后可创建；非法名行下红字 + 按钮置灰。
8. 导入 ZIP：名称跟随/手填逻辑同新建；改名称后整包落新目录且 front matter name 被重写。
9. 多选态：长按进入、行尾勾选圈（开关让位）、切页签自动退出；胶囊「删除 / 导出」两颗；导出在 0 / 2+ 选中置灰、恰 1 个可点走系统另存为、取消静默。
10. invalid 技能：行点击进编辑页；改展示名提交后如实观察 front matter 是否写入（§6.1 现象）；右上角跳文件页修 SKILL.md，修复后信息修改恢复正常落盘。
11. 会话面板（SkillPanel）回归：开关乐观翻转、失败回滚 toast、关闭/失效行点击不进详情——口径与改造前一致。
12. 编辑页顶栏两按钮不与标题挤压偏移（§6.12），深色主题下 danger 色可辨；TalkBack 朗读开关 aria（「技能 xxx 加载开关」/「全局技能 xxx 加载开关」）。

---

## 9. 待确认事项（拿不准的产品/接口取舍，附建议）

1. **全局页签开关的语义（核心缺口）**：现成链路 `setDisabled` 只接受 projectId（负清单只有 project 域写入路径，全局域仅表结构预留，`schema.generated.ts:196`、`effective-skills.ts:16-22`）；全局页签的行没有项目语境，「直接复用同一套」在此处没有现成写入目标。**方案主体按推荐走法实现**：core 负清单 scope 扩展 `global`（§4.1，零 schema 变更，全局开关 = 对所有项目生效，`effectiveSkills` 取并集）。备选：a) 遍历所有项目逐个写行（不推荐：之后新建的项目里该全局技能又生效，语义漂移）；b) 全局页签不提供开关（与 R4「换成开关」+ R8「行为一致」矛盾，不推荐）。**请负责人确认全局开关 = 「对所有项目禁用」的语义。**
2. **invalid 技能的编辑页行为**：行点击进编辑页后，invalid 技能改展示名/描述会「提交成功但 front matter 跳过重写」（core 既有语义，`skills.port.ts:98-99`），界面无提示（R9 禁解释小字，只能 toast）。建议接受现状如实发生（方案主体），备选是 invalid 条目进入编辑页时 toast 一条「技能无效，请先修复 SKILL.md」（需新增 i18n 键）或拦截展示名/描述行。**请负责人拍板。**
3. **就地提交失败的双反馈**：`usePreferenceCommit` 失败必弹「设置失败」toast（`usePreferenceCommit.ts:53-60`，组件内建关不掉），与 R7 要求的「名称行下方就地报红字」并存 = 失败时 toast + 红字同时出现。方案主体接受双反馈（红字满足 R7 字面，toast 是复用行组件的固定行为）。备选（若负责人要「只红字不 toast」）需绕开 `usePreferenceCommit` 自写提交链，违背「复用现成」精神，不推荐。**请负责人确认。**
4. **多选胶囊「删除 / 导出」的排列顺序**：方案按现状惯例 danger 在前（会话胶囊 delete→copy、文件胶囊 delete→move）。若负责人要「导出在前」，调 `actions` 数组顺序即可（§4.2 R5 段），不影响其余。
5. **core 负清单读出口的形态**：方案主体新增 `SkillService.disabledNames(scope)`（约 5 行薄包装，读窗口语义）。备选：给 `SkillListItem` 加 `disabled` 字段（`listSkills` 组装时查负清单——global 域条目挂哪个项目的名单说不清，改动面更大）。若负责人不愿动 core port，备选 a 是 mobile fetcher 对每项目改调 `effectiveSkills(p.id)` 取 project 域条目（不动 core 但 global 清单被重复拉 N 次，且全局页签初值仍无解）。**推荐主方案。**
6. **删除 i18n 键 `ui.skills.view` / `ui.skills.menu_aria`**：mobile 移除唯一消费点后全端零引用（desktop 零命中已核实，§2.8），悬空键守卫 `scripts/check-dangling-keys.mjs` 要求删除。方案主体删键 + 重建 catalog；若负责人希望暂留，需在守卫侧登记豁免（不推荐，留死键）。
7. **`ui.skills.info_saved` 键**：编辑页改 commit 后 mobile 不再用（成功反馈走 `ui.common.field_saved`）；桌面端仍在用，**mobile 侧不删键**（全端未零引用，不触发守卫）。仅备案。

---

## 10. R1–R9 覆盖对照

| 需求 | 实现步骤 | 测试条目 |
|---|---|---|
| R1 | §4.2 行点击改 `openEditor`（两页签）；§4.3 顶栏动作 1；§4.4 文件页不动 | S1、S2、F5 |
| R2 | §4.3 `syncHeader` 两按钮 + `handleDelete`（AppConfirm + deleteSkill + goBack） | F4、F6 |
| R3 | §4.3 删 save 分支/胶囊条件渲染/`capsuleInset`；三行改 commit；create/import 保留胶囊 | F1、F2、F3 |
| R4 | §4.1 scope 参数化 + `disabledNames`；§4.2 `SkillRow.disabled`、fetcher、`toggleLoad`、trailing 换开关；§4.4 面板调用点同步 | S3–S9、C1–C3、面板用例同步 |
| R5 | §4.2 胶囊 actions 增 export（`selectedCount !== 1` 置灰），复用 `runSkillZipExport` | S10、S11 |
| R6 | §4.2 删行菜单四件套 + `SKILL_ENTRY_FILE` import；§4.5 删键；文件页零改动 | S12（删除旧用例）、F5 |
| R7 | §4.3 名称派生（nameEdited/manualName）、`nameInvalid` 空串豁免、名称行 TextRow（draft/commit）、`commitSkillName({newName})`、错误分流三路 | F7–F15、契约测试描述更新 |
| R8 | §4.2 所有行级改动均标注两处（ListCard + ListRow）同步；S13 成对断言 | S1–S9 成对、S13 |
| R9 | §4.5 新增 3 键（zh+en）、删除 2 键、catalog 重建 + 悬空键守卫；界面无解释小字（占位符沿用现成键） | §7.6 守卫命令 |
