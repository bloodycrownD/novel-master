# 技能列表交互改造技术方案（行点击进编辑页 / 行加载开关 / 多选导出 / 编辑页就地提交）

> 负责人需求 R1–R9 已拍板，本方案只负责忠实落地；执行者照第 4 章的文件清单与签名级变更编码即可。
> **基线声明（第 3 版，2026-12-07）**：现状基线 = 分支 ui-tuning 的 HEAD `1c4c01109`。工作区里 `screens/skills/` 下的文件已包含「技能名称放开可编辑——展示名生成建议值、手改后不覆盖、编辑时走核心层改名并如实报失败」与「项目卡片卡头改版（换 `PreferenceGroupHeader`）」两次提交（分别随 `e67187a18`、`09553e25d` 带入，其后至本 HEAD `screens/skills/` 零改动，§2 行号已复核仍准）。**R7 的 create/import 名称放开与 edit 改名已落地**（`SkillFormScreen.tsx` 现 462 行，名称行可编辑、`nameTouched` 跟随、`submitEdit` 已传 `newName`）——本方案把它们当现状，不再当改造点；本方案的 R7 增量只剩「edit 三行 commit 化（随 R3）」与「失败只弹提示的去向调整（随 R3）」。第 0 版 spec 引用的「426 行旧表单页基线」已失效，勿再对照。
> 路径说明：第二、三波搬迁均已提交（`09553e25d`、`a85e6b94c`）：`ui/preference-row/preference-value.ts` 已落位 `lib/logic/preference/`、`usePreferenceSource.ts` 已落位 `lib/hooks/preference/`，其余引用的组件文件仍在 `ui/`。本方案 §2.6 引用的落点已按 HEAD `1c4c01109` 工作区核对；此前「搬迁在途」期间记录的加载期模块解析瞬态红随提交消失，执行时以实际跑测为准。
> 硬约束：本方案不含任何 git 写操作、gradle / adb / Metro 操作；执行者也一样。

---

## 1. 需求原文（已拍板，不翻案）

- **R1** 行「更多」菜单（查看/编辑/导出/删除）整体移除；点击技能行改为进入技能编辑页（SkillFormScreen 编辑模式）。技能文件页（SkillDetailScreen）保留，作为编辑页右上角的跳转目标。**（2026-12-07 负责人补充拍板：仅有效技能行可点进编辑页；无效技能行整行不可点，行上显示「有效 / 无效」状态徽标，做法照 MCP 配置列表的 Badge——见 §3.1/§6.1/§9.2。）**
- **R2** 编辑页右上角两个动作：跳转技能文件页、删除（红色，参照采样配置页顶栏红色删除按钮；点击走统一确认弹窗，确认后删除并返回上一页）。
- **R3** 编辑页去掉底部保存按钮，改动就地即时提交（项目表单页规矩）；新建 / 导入模式仍保留底部「创建 / 导入」按钮。
- **R4** 行「更多」位置换成开关，控制技能是否被加载；复用会话技能面板（SkillPanelScreen）的现成链路（同一状态来源、同一条读写链路）；开关交互参照模型管理页启用开关（写库成功后只翻转本行本地状态、不重拉列表）；多选态该位置照旧是勾选圈。
- **R5** 多选态底部胶囊增加「导出」，与「删除」并列；不支持多包导出，恰好选中 1 个才可用，走现有单技能导出流程。**（2026-12-07 拍板：导出仅在恰好选中 1 个有效技能时可用。）**
- **R6** 「查看」菜单项随「更多」移除；看技能文件走「编辑页 → 跳转技能文件页」；技能文件页本身行为不变。
- **R7** 技能名称允许修改：新建模式展示名填写后仍自动生成名称作为建议值，用户手动改过之后不再被展示名覆盖，清空后恢复跟随；编辑模式改名走核心层已有的改名能力（updateSkillInfo 的 newName）；校验沿用现有名称校验（非法名、保留名、重名），失败在名称行下方就地报红字；展示名纯中文生成不出名称时留空让用户自己填，不再直接报错。**（create/import 的名称放开已由 HEAD `e67187a18` 落地，见 §2.2；本方案承接其口径。2026-12-07 负责人改口：失败只弹提示、不加行下红字——输入弹窗内的校验提示保留；另拍板 create/import 成功后返回上一页（管理页入口回技能列表页、会话面板入口回面板，口径补全见 §9.9）、不再进技能文件页。见 §4.3/§9.3/§9.9。）**
- **R8** 全局页签的技能行与「项目技能」页签项目卡片内的技能行，行为一致。
- **R9** 界面文案一律走核心层 i18n 键（zh-CN 与 en-US 都要有），界面上不许加解释性小字，占位符可以。

---

## 2. 现状基线（事实；行号取自 `e67187a18` 快照、已在 HEAD `1c4c01109` 复核——`screens/skills/` 其间零改动，行号仍准）

### 2.1 设置·技能管理页 `apps/mobile/src/screens/skills/SkillsSettingsScreen.tsx`（478 行）

| 事实 | 位置 |
|---|---|
| 双 tab（`'global' \| 'project'`），页签行悬浮钉在 `SettingsPage` 的 `topOverlay`，切 tab 自动 `batch.exit()` | `:50`、`:357-366`、`:362` |
| 行模型 `SkillRow = {domain, name, projectId?, projectName?, item: SkillListItem}`，**没有 disabled 字段** | `:53-59` |
| 三份列表打包 `SkillsPayload {projects, globalSkills: SkillListItem[], projectSkills: SkillRow[]}`，经 `useFocusListReload` 拉取（未传 `focusSilent`，聚焦返回拉加载指示器）；解构只取 `rows/loading/reload`，**没解构 `setRows`** | `:62-66`、`:100-141`；`useFocusListReload.ts:9`、`:33-34` |
| `rowKey`：global 行 `global:{name}`、项目行 `{projectId}:{name}` | `:159` |
| `openDetail(row)` → `navigate('SkillDetail', {domain, name, projectId?})`，是两页签行点击（非多选态）的唯一目标 | `:161-167` |
| 项目页签行 `ListRow`：trailing 普通态 = `PopoverMenu` 包 `IconButton line="dots"`（⋮），多选态 = `BatchCheckbox`；onPress 非多选态走 `openDetail` | `:394-419`（trailing `:404-408`、onPress `:409-416`） |
| 全局页签行 `ListCard`：trailing / onPress 结构同上，另一份实现 | `:430-457`（trailing `:450-454`、onPress `:440-446`） |
| 项目卡片卡头是表单分组头 `PreferenceGroupHeader`（项目名做分组标题、无图标、`status` 放「N 个技能」小字）——HEAD `e67187a18` 由 `PreferenceRow`（folder 图标 + `value`）换型 | `:383-388` |
| 行菜单四项 `rowMenuItems`：查看（`ui.skills.view`，invalid 也可用）/ 编辑信息（`ui.skills.edit_info`，invalid 置灰）/ 导出 ZIP（`ui.skills.export_zip`）/ 删除（danger） | `:318-333`（注释 `:320-321`） |
| 菜单动作 `handleMenuAction`：view 拼 `Path.join(VfsRoots.skillRoot(...), name, SKILL_ENTRY_FILE)` 进 `FileEditor`；edit-info 进 `SkillForm {mode:'edit'}`（注释已更新为「展示名/技能名称/描述可改」）；export 走 `runSkillZipExport`；delete 走 `confirmDeleteRows([target])` | `:286-316`（view `:288-298`、edit-info `:300-307`） |
| 单技能导出 `runSkillZipExport(skill)`：`zipBusy` 防重入；路径 `Path.join(VfsRoots.skillRoot(domain, projectId), name)`；`Services.get().skills.exportZip(dir, {fileName: `${name}.zip`})`；`'saved'` toast `ui.common.zip_saved`，失败 toast `ui.common.export_failed`，`'cancelled'` 静默 | `:258-283` |
| 删除确认 `useBatchDeleteConfirm`（AppConfirm cancel+danger，逐条 `deleteSkill`，全成才 `onDone`=exit+toast `ui.common.deleted`+reload）；删除文案按含全局/单项目/泛化分化 | `:169-200`（onDone `:195-199`，文案 `:171-184`） |
| 多选顶栏与胶囊由 `BatchMode top="stack-header"` 唯一承担；底部胶囊 actions **只有删除一颗**（danger，无自定义 disabled，吃 BatchMode 默认「没选中置灰」） | `:215-255`（actions `:251`）；`BatchMode.tsx:79` |
| 顶栏 menuIcon `HelpIcon`（AppConfirm 单按钮说明弹窗）+ 动作位「新建」浮窗菜单（新建技能 / 导入 ZIP） | `:204-210`、`:222-248` |
| `SKILL_ENTRY_FILE` 只被 view 分支使用 | import `:20`、消费 `:291-292` |
| `Path` / `VfsRoots` 同时被 view 分支与 `runSkillZipExport` 使用 | `:265` |

### 2.2 技能表单页 `apps/mobile/src/screens/skills/SkillFormScreen.tsx`（462 行，HEAD `e67187a18` 版）

| 事实 | 位置 |
|---|---|
| 路由参数 `{mode, fromTab?, defaultProjectId?, domain?, name?, projectId?}`；edit 用 domain/name/projectId 定位 | `SkillFormScreen.tsx:67`；`lib/hooks/common/types.ts:110-118` |
| edit 挂载 `listSkills` 找目标，找不到 toast `ui.skills.missing_toast` 后 goBack；找到后 `displayName/description` 入 state | `:114-149` |
| **名称已是 state + 跟随开关**：`skillName`（edit 初值 `editName`，否则空串）+ `nameTouched`；`mode !== 'edit' && !nameTouched` 时 useEffect 随展示名重填 `suggestSkillName(displayName)`——手改过不覆盖、清空（`onChange` 空串 → `nameTouched=false`）恢复跟随 | `:161-167`、`:442` |
| `reimport` 换 zip 后 `setNameTouched(false)`（名称恢复随新包建议） | `:203` |
| `nameInvalid = skillName !== '' && SkillName.validate(skillName) != null`——**空串豁免**（留空待填）；`nameMissing = skillName === ''` | `:171-172` |
| `dirty`（edit：含 `skillName !== editName`）；`canSubmit` 含 `dirty` 门 | `:178-179` |
| `inlineError`：名称非法展示 `SkillName.validate` 文案，否则展示提交期 `error`；渲染为**表单底部**一行红字 `Text testID="skill-form-error"` | `:182-187`、`:452`、样式 `:461` |
| `submitCreate`：域内 `listSkills` 查重（同名拒）→ import 分支先过 `assertSkillNameNotReservedForCreate` 再 `skills.vfsIo.import`（有解包）→ 表单值与包元数据不一致时 `SkillFrontMatterValues.rewrite` + `writeSkillFile` → 纯新建 `NewSkillDoc.build` + `writeSkillFile` → 成功 toast `ui.common.created` + `replace('SkillDetail')`。名称/保留名失败 `setError`（单一通道）。**现状缺陷（如实记录）**：`writeSkillFile` 两处调用（`:256`、`:264`）`await` 不解包 Result——core 全部失败分支 `return Result.err` 不 throw（`impl/skills.service.ts:333-360`，含 `:346-349` 内置保留名门），失败时静默继续 toast「已创建」+ replace（假成功）；纯新建分支没有 import 分支的前置保留名门（`:232`），保留名可达该门（名称行弹窗 validate 只拦字符集），缺陷真实可达——§4.3 真增量三修复 | `:208-277`（查重 `:224-227`、保留名门 `:232-236`、import `:242`、rewrite `:250-257`、纯新建 `:258-264`、replace `:267-271`） |
| **`submitEdit` 已传 `newName`**：`nameChanged = skillName !== editName`；`updateSkillInfo(targetRef, {newName?, displayName?, description?})`；`updated.ok` 解包，失败 `setError(updated.error.message)`（核心层文案就地报错）；成功 toast `ui.skills.info_saved` + goBack | `:280-313`（调用 `:296-300`、解包 `:301-305`） |
| `submit` / `submitAction`：edit=`保存/check`、import=`导入/import`、create=`创建/plus`，均 `disabled: !canSubmit` | `:315-324`、`:343-350`（save 分支 `:344-345`） |
| 底部胶囊 `BatchActionCapsule` 三模式都渲染；`capsuleInset = useBatchModeBottomInset(true)` | `:454`、`:70` |
| 顶栏 override 只写 `{title}`（edit=展示名，回落 `editName`），无动作位 | `:326-340`（title 分支 `:327-334`，syncHeader `:336-340`） |
| 名称行已是**可编辑** `PreferenceTextRow testID="skill-form-skill-name"`：`placeholder = ui.skills.name_placeholder`（「例如 weekly-report」）、`validate` **空串放行、非法字符集弹窗内拦**（`:434-441`）、draft `onChange` 接 `setSkillName + setNameTouched`（`:442`） | `:427-443` |
| 展示名 `PreferenceTextRow`（draft，无 validate）；描述 `PreferenceLongTextBoxRow`（draft） | `:418-426`、`:444-450` |
| edit 的 loading 早退分支（`item == null && loading` 渲染 `ListStateView`） | `:356-362` |

### 2.3 会话技能面板 `apps/mobile/src/screens/skills/SkillPanelScreen.tsx`（R4 的复用源，HEAD 未改动）

- 入口：会话详情页 `SessionDetailScreen.tsx:408-409`（`navigate('SkillPanel', {projectId})`）；路由参数 `{projectId: string}`（`types.ts:77`）。
- 数据：`useFocusListReload<EffectiveSkill[]>` 且 `focusSilent: true`（聚焦静默刷新），fetcher = `Services.get().skills.service().effectiveSkills(projectId)`，`VFS_NOT_FOUND` 收口空列表（`SkillPanelScreen.tsx:44-70`）。
- 行：`ListCard` trailing = `PreferenceSwitch value={!item.disabled} disabled={!item.valid}`（`:154`）；关闭/失效行点击不进详情（`:148-153`）。
- 开关链路 `toggleDisabled`（`:89-113`）：`togglingRef` 防连点（`:72`）→ **先乐观翻本行**（`flip`，`:96-102`）→ `await setDisabled(projectId, skill.name, !nextEnabled)`（`:104`，**不解包 Result**、**不分域恒写 project 行**）→ 仅 Promise reject 时 catch 回滚 + toast（`:106-107`）。**现状行为**：compute 按名不分域（`effective-skills.ts:63`）套用到所有条目，面板拨 global 条目（写 project 行）对本项目禁用**生效**——该现状行为按负责人裁决保留（§3.5：面板拨 global 条目写 project 行、只在本项目关掉；唯一例外是「因全局关闭而关闭」的条目开关不可拨，§3.5 补充拍板）。**现状缺陷（如实记录）**：core 的业务失败沿 `Result.err` **resolve** 返回（`impl/skills.service.ts:363-373` 不 throw），mobile 出口直接转发 core 实例（`lib/service/skills/skills.service.ts:38`，无 IPC reject 桥）——业务失败不进 catch，**不回滚、不 toast，乐观态滞留**；面板测试 mock 恰用 reject 模拟失败（`skill-panel-screen.test.tsx:162-163`），只覆盖 reject 通道（假绿）。本方案 §4.4 顺手修复（解包形态对齐管理页）。
- 「新建」顶栏动作位写法（`useStackOverrideSetter` + cleanup）：`:80-87`。

### 2.4 技能文件页 `apps/mobile/src/screens/skills/SkillDetailScreen.tsx`（R6 不改它）

- 路由参数 `{domain, name, projectId?}`（`types.ts:100-104`）。现有三个入口：管理页 `openDetail`（改后由编辑页顶栏跳转替代）、面板 `openDetail`（`SkillPanelScreen.tsx:115-122`）、表单创建成功 `replace`（`SkillFormScreen.tsx:267-271`）。页面本体 `VfsPathCard` + `VfsFileManager`（actionsInHost）+ `BatchMode stack-header`（`SkillDetailScreen.tsx:83-90`）。**本方案零改动**；入口集合变化 = 管理页 `openDetail` 消失（改由编辑页顶栏跳转，§4.2）+ 表单创建成功 `replace` 改为返回上一页（§4.3）；面板入口不动。

### 2.5 交互参照样板

- **模型管理页启用开关（R4 交互口径）** `ProviderDetailScreen.tsx:219-234`：`PreferenceSwitch onChange` → async IIFE：先 `setEnabled` 写库 → `if (!updated.ok) throw updated.error`（`nm-throw: keep` 解包边界）→ **成功才** `setRows` 翻本行；注释明说「不重载列表（重载会拉起加载指示，被开关本身挡住）」；`.catch` toast。
- **顶栏红色删除按钮（R2 参照）** `ModelSamplingScreen.tsx:177-199`：`handleDelete` → `AppConfirm.confirm({title, message, cancel: {ui.common.cancel}, confirm: {label: ui.common.delete, danger: true}})` → 非 `'confirm'` 直接 return → `deleteSaved` 失败 toast `ui.common.delete_failed` → 成功 `navigation.goBack()`。顶栏写入：`setStackOverride({action: saved ? <IconButton line="trash" tone="danger" .../> : undefined})` + cleanup `setStackOverride(undefined)` + `useFocusEffect`。
- **确认弹窗** `lib/app-confirm.ts`：`AppConfirm.confirm(request): Promise<'confirm'|'middle'|'cancel'|null>`（`:62-75`）；`danger: true` 确认钮危险色（`:9-13`）；null 按「没确认」处理。
- **就地表单先例**：服务商详情页 `ProviderConfigForm mode="commit"`（`ProviderDetailScreen.tsx:314-334`）。

### 2.6 组件与 hook 能力

> 搬迁已随 `a85e6b94c` 提交；下表「位置」列为 HEAD `1c4c01109` 的实际路径（已核对）。

| 能力 | 事实 | 位置 |
|---|---|---|
| `PreferenceSwitch` | `value` 是当前显示值、`onChange` 只上抛；`disabled` 只禁开关不禁行；自带 `role="switch"` + `accessibilityState` + `hitSlop` | `ui/preference-row/PreferenceSwitch.tsx:20-51` |
| `ListRow.trailing` | 尾部内联控件，传了不再画箭头；**`ListRow.disabled` 是整行压暗连 onPress 一起禁**——禁用开关不要用行级 disabled | `ui/list-card/ListRow.tsx:30-31`、`:35`、`:81` |
| `ListCard.trailing` | 行尾槽固定 40 高居中，`slot` 自带 `gap: 12` | `ui/list-card/ListCard.tsx:38`、`:84`、`:107` |
| `BatchCapsuleAction.disabled` | 胶囊操作项自带 disabled（disabled 时卸掉 onPress、灰化、上报 accessibilityState）；`BatchMode` 对没给 disabled 的项默认「没选中置灰」 | `ui/batch/BatchActionCapsule.tsx:23-33`、`:54-72`；`components/batch/BatchMode.tsx:79` |
| `useFocusListReload.setRows` | 行集 setter，供行内就地更新（开关翻转）直接修改 rows | `lib/hooks/common/useFocusListReload.ts:33-34` |
| `HeaderOverride.action` | 单个 `ReactNode`（`useStackOverrideSetter` 自动附加 ownerRouteKey；每屏各存一份） | `components/context/HeaderContext.tsx:8-26`、`:109-123` |
| `AppHeader` 动作位渲染 | `actionSlot` 是无 flexDirection 的 `View`——**action 内要放两个按钮必须自己包 row View**；动作位与菜单按钮并排时另有 `actionGroup` | `components/chrome/AppHeader.tsx:124`、`:167-172`、`:201-203` |
| `PreferenceTextRow` | 点行弹输入框，确定后 `if (next !== value)` 才 apply（**行组件自己拦同值提交**）；commit 模式成功自动 toast `ui.common.field_saved`；`validate` 在弹窗内拦（返回文案即拒绝提交）；`preference: undefined` 时行禁用显示「未填」 | `ui/preference-row/PreferenceTextRow.tsx:28`、`:57-58`、`:12-13` |
| `PreferenceLongTextBoxRow` | commit 语义同 TextRow（`:97`）；弹窗 validate 同款；HEAD `e67187a18` 后禁用态值文字取灰 token | `ui/preference-row/PreferenceLongTextBoxRow.tsx:97` |
| `usePreferenceCommit` | commit 失败必弹「设置失败：原因」toast 并调 `preference.onFailed(error)`（页面不要在 onFailed 里再 toast）；写入期间连点排队、最后一次为准；**成功靠「父级 value 追上」清乐观值**——onCommit 成功后页面必须 setState 更新父级 value，否则乐观值滞留 | `ui/preference-row/usePreferenceCommit.ts:53-60`、`:30-38`、`:47-102` |
| `CommitPreference` | `{mode:'commit', value, onCommit: (next) => Promise<Result<void, Error>>, onFailed?}`；AppError 是 Error 子类可直接接 | `lib/logic/preference/preference-value.ts:10`（`a85e6b94c` 已落位） |
| `PreferenceGroup` | children 直接排列、相邻子节点之间画 hairline 分隔线——条件渲染节点进组内会多一条极淡分隔线 | `ui/preference-row/PreferenceGroup.tsx:19-45` |

### 2.7 core 层（`packages/core`）

> 本节是**现状**事实盘点。core 层的目标契约——注册表 `skill_register(scope_key, skill_name, enabled)`（主键 = 范围 + 技能目录名，替代下表的旧表）、`setDisabled(scope: SkillListScope, ...)`、`listSkills` 条目带 `enabled`、`effectiveSkills` 按范围分流、迁移与 core 测试——以《`docs/Iterations/skill-register/spec.md`》为准；**本方案不改任何 core 接口**（§4.1），下表旧口径仅用于陈述现状。

| 事实 | 位置 |
|---|---|
| `SkillService.setDisabled(projectId: string, name: string, disabled: boolean)`：scopeKey 固定 `project:{pid}`（`disabledScopeKeyOfProject`），disabled=true 落行、false 删行，**只影响当前项目** | `service/skills/port/skills.port.ts:83-88`；`service/skills/impl/skills.service.ts:92-94`、`:363-373` |
| `effectiveSkills(projectId)`：并行 `listSkills("global")` + `listSkills({projectId})` + `disabledRules.listDisabledNames("project:{pid}")`，喂纯函数 `EffectiveSkills.compute`——**只读 project 行** | `impl/skills.service.ts:270-277` |
| 负清单仓储 `SkillDisabledRuleRepository.listDisabledNames(scopeKey): Promise<string[]>`；`removeAllScopesByName`（global 技能删除清所有域行）；`renameByName(scopeKey \| null, from, to)`——**null scope 迁移所有域的行已实现**（global 改名连带现成）（现状；该仓储随旧表由注册表方案退役重建） | `domain/repo/skills/port/skill-disabled-rule.port.ts:10`、`:22`、`:24-36`；impl 调用 `impl/skills.service.ts:402-404`、`:534-537` |
| `skill_disabled_rule` 表：`scope_key TEXT NOT NULL, skill_name TEXT NOT NULL, PRIMARY KEY(scope_key, skill_name)`；建表注释明说「当前约定为 project:{pid}，**全局域预留**」（现状；注册表方案将其退役为 `skill_register`） | `generated/schema/schema.generated.ts:195-201`（注释 `:196`） |
| `EffectiveSkillsInput` 注释：「本期负清单只有 project 域写入路径（全局域行预留、无 UI 写入）」 | `domain/component/effective-skills/effective-skills.ts:16-22` |
| `EffectiveSkills.compute`：global ∪ project、同名项目覆盖、`disabled.has(s.name)` **按名不分域**标 disabled（`:63`，global 条目与 project 条目同一套集合）、`effective = valid && !disabled`（纯函数；按范围分流的口径由注册表方案实现，本方案不参与） | `effective-skills.ts:55-78` |
| `compute` 的直接调用方仅两处：`impl/skills.service.ts:276`（effectiveSkills）与 `:457`（updateSkillInfo 展示名查重域，不传负清单）；面板/索引/`$` 候选/desktop `effective` IPC（`handlers/skills.ts:79`）/`prompt-preview.service.ts:63` 都经 `effectiveSkills` 服务方法间接消费 | grep 盘点 |
| `SkillListItem extends SkillSummary`：只有 `files` 附加字段，**无 disabled** | `domain/model/skills/skill-service-types.ts:13-16` |
| `updateSkillInfo(location, changes)`：单事务「校验门 → 目录迁移（entry_id/revision 历史跟随）→ front matter 同步 → 负清单行迁移」；`SkillInfoChanges = {newName?, description?, displayName?}`；校验门含 newName 窄正则、global 域内置不可改名（SKILL_BUILTIN_RENAME）、保留名拒（SKILL_BUILTIN_NAME_RESERVED）、域内撞目录拒（SKILL_ALREADY_EXISTS）、displayName 字符校验与查重（SKILL_INVALID_NAME / SKILL_DISPLAY_NAME_DUPLICATE）；**front matter 解析成功才重写，invalid 技能跳过重写** | `skills.port.ts:95-112`；`skill-service-types.ts:29-34`、`:52-63` |
| `SkillName.validate(name)`：空串 `error.skill.invalid_name.empty`、非 `[a-z0-9-]{1,64}` 报 `error.skill.invalid_name.pattern`；`SkillName.validateDisplayName`：空/`.`开头/空白/`/` 报 `error.skill.invalid_display_name` | `domain/model/skills/skill-name.ts:39-47`、`:55-60` |
| `suggestSkillName(displayName)`：窄字符集滑杆；纯中文产出空串；文件头口径已是「调用方按『留空待填』处理（占位符引导，不就地报错）」（HEAD `e67187a18` 更新） | `apps/mobile/src/lib/logic/skills/skill-name-suggest.ts:1-19` |
| mobile 出口 `SkillsService.service(): SkillService`（惰性工厂转发）——core 契约加方法后 mobile **无需改 service 文件**即可用 | `apps/mobile/src/lib/service/skills/impl/skills.service.ts` |
| **desktop 也在消费同一契约**：`Skills.toggle` IPC handler 调 `rt.skills().setDisabled(req.projectId, req.name, req.disabled)`——`setDisabled` 签名参数化后**此处编译必挂**，必须同步 | `apps/desktop/src/main/ipc/handlers/skills.ts:121-129`（调用 `:127`） |
| 导出链（R5 复用，不改）：`exportZip` → `Repositories.get().vfsIo.exportBytes` → 系统「另存为」，`'saved'|'cancelled'` | `lib/service/skills/skills.service.ts:31`、`:43` |

### 2.8 i18n 真源与生成链

- `ui.skills.*` 键真源：`packages/core/resources/i18n/ui/zh-CN/agent.yaml`（skills 块 `:145` 起）与 `packages/core/resources/i18n/ui/en-US/agent.yaml`。mobile 经 `coreT({key})` 消费。
- 现成可复用键（均已核实存在）：`ui.skills.name_placeholder`（zh `:173`「例如 weekly-report」/ en `:172`「e.g. weekly-report」，HEAD `e67187a18` 引入，**取代了已删除的 `name_generated_hint`**——该键全仓已不存在，勿再引用）、`ui.skills.export_zip`、`ui.skills.skill_aria`（zh `:212`）、`ui.skills.enable_failed/disable_failed`（zh `:246-247`）、`ui.skills.delete_title/delete_confirm_frame/scope_hint_global/scope_hint_project`（zh `:190`、`:259`、`:202`、`:204`）、`ui.skills.skill_name_label`（zh `:172`）、`ui.common.deleted/delete_failed/zip_saved/export_failed/cancel/delete/field_saved/set_failed`（均在用）。
- 拟删键 `ui.skills.view`（zh `:187`/en `:186`；keys.ts `:1195`）、`ui.skills.menu_aria`（zh `:211`/en `:210`；keys.ts `:1219`）与 `ui.skills.info_saved`（zh `:213`/en `:212`；keys.ts `:1221`）：生产引用分别只有 mobile 管理页（前两者）与表单页 `submitEdit` toast（后者，R3 删除），`apps/desktop` 全部 grep 零命中（命中仅在生成物 `generated-catalog.ts` 与手写契约 `keys.ts`）。删除时 YAML 与 keys.ts 同步删（§4.5 两步流程）。
- catalog 生成：`node packages/core/scripts/gen-i18n-catalog.mjs`（脚本用 `import.meta.url` 定位，任意 cwd 可跑；`packages/core/scripts/gen-i18n-catalog.mjs:1-13`）；悬空键守卫 `node scripts/check-dangling-keys.mjs`（repo 根执行，零消费键会红，`scripts/check-dangling-keys.mjs:1-3`）。

### 2.9 受影响的测试锁定点（均已回读；实跑声明见 §7 口径说明——「39 tests 全绿」是 2026-12-07 快照的时点结果，两波搬迁均已提交、在途瞬态已消除，执行时以实际跑测为准）

| 文件 | 锁定内容 | 位置 |
|---|---|---|
| `apps/mobile/__tests__/skill-form-screen-contract.test.ts` | 已是**新语义**：it「技能名称可编辑：建议值随展示名生成（suggestSkillName），用户手改后不再跟随（nameTouched）」断言 `toMatch(/nameTouched/)`；it「编辑模式改名走 updateSkillInfo 的 newName」断言 `\{newName: skillName\}` 与 `if (!updated.ok)` 解包顺序 | `:65-70`、`:72-78` |
| `apps/mobile/__tests__/skill-form-screen.test.tsx` | create 侧已测：建议值/纯中文留空待填（`:198-225`）、手改不覆盖/清空恢复跟随（`:227-249`）、**名称弹窗校验（`validate('Big Name')` 返回 `error.skill.invalid_name.pattern` 文案、空串放行）**（`:251-258`）、手改名称参与创建落盘（`:260-275`）。edit 侧六条 it（`:391-485`）：保存语义四条——只改名称走 newName `:405`、改名+改描述同提交 `:423`、核心层拒绝就地报错 `:438`、无改动置灰 `:455`——**R3 commit 化后这四条改写**；`:391`（只读范围卡/名称行初值/标题=展示名）与 `:476`（只读所属项目行/projectId 定位）的非保存断言保留，仅 `:391` 删「`skill-form-save` 存在」断言行（承接见 F1） | 上述行号 |
| `apps/mobile/__tests__/skills-settings-screen.test.tsx` | 「点行进技能详情」（`SkillDetail` navigate 断言）、行菜单顺序/查看/编辑信息四条用例、批量态「菜单换勾选圈」、mock 表（现状无 setDisabled——开关用例改写时需补 mock） | `:184-192`、`:367-412`、`:296-298`、`:31-39` |
| `apps/mobile/__tests__/skill-panel-screen.test.tsx` | 「开关乐观翻转，写入失败回滚并提示」——setDisabled 调用形态随签名参数化要同步 mock 断言 | 用例清单 `:159` |
| `packages/core/test/skills/skills.service.test.ts` / `effective-skills.test.ts` | core 服务与合并视图测试，global scope 扩展后补用例 | `packages/core/test/skills/` |

---

## 3. 目标交互（逐入口写清点击后发生什么）

### 3.1 设置·技能管理页（全局页签，`SkillsSettingsScreen`）

| 入口 | 点击后发生 |
|---|---|
| 有效技能行（普通态） | 进入技能编辑页：`navigate('SkillForm', {mode:'edit', domain:'global', name: row.name})`（R1/R8） |
| 无效技能行（普通态） | **整行不可点**（非多选分支不设 onPress，2026-12-07 拍板，§6.1/§9.2）；行尾启用开关与多选勾选圈不受影响 |
| 状态徽标 | 行上常显「有效 / 无效」：无效行沿用现状「无效 · 原因」徽标（`rowDecorations` 现状档位，error）；其余有效行新增「有效」徽标（新键 `ui.skills.valid_tag`，Badge soft + primary——MCP 配置列表「已连接」同款做法）。实现仍在 `rowDecorations`（`:336`）单徽标位收敛，被覆盖档（neutral）优先级不变——被覆盖行仍显示「被项目副本覆盖」（主代理确定的落地解释，已向负责人报备，§9.10） |
| 技能行行尾开关（普通态） | 拨动 = 切换该**全局**技能是否加载：写库 `setDisabled('global', name, disabled)`（core 既有 `SkillListScope`）；开关初值直读 `item.enabled`；成功只翻转本行开关，无加载圈；失败 toast「启用失败/关闭失败」，`value` 保持原值（不做乐观翻转）。判定按范围分流（口径归注册表方案，§4.1/§9.1）：global 行只作用于全局条目——**有同名项目副本的项目里副本不受影响**（副本由该项目开关/面板管，拨得开）。无效行的开关照常可拨（重新启用的唯一入口，R4/R8） |
| 技能行长按 | 进多选（现状不变）；多选态行尾是勾选圈（R4） |
| 多选胶囊「删除」 | 现状不变：`confirmDeleteRows(选中行)` |
| 多选胶囊「导出」（新增） | 恰好选中 1 个**有效**技能时可用：对选中行走 `runSkillZipExport`（系统另存为，成功 toast `ui.common.zip_saved`）；0 个、≥2 个、或选中的那 1 个是无效技能，置灰（R5 + 2026-12-07 拍板，§9.2） |
| 顶栏「新建」浮窗 | 现状不变（新建技能 / 导入 ZIP） |
| 顶栏「?」 | 现状不变（页签说明弹窗） |

### 3.2 设置·技能管理页（项目技能页签）

| 入口 | 点击后发生 |
|---|---|
| 有效技能行（普通态） | `navigate('SkillForm', {mode:'edit', domain:'project', name, projectId})`（R1/R8）；无效行整行不可点、徽标同 §3.1 |
| 技能行行尾开关（普通态） | 写库 `setDisabled({projectId: row.projectId}, name, disabled)`——只影响该项目（与 SkillPanel 同一份启用数据）；开关初值直读 `item.enabled`；成功只翻本行；无效行开关照常可拨；其余同全局行口径（R4/R8） |
| 长按 / 勾选圈 / 胶囊删除 / 胶囊导出 | 同 3.1 |
| 项目卡片卡头（`PreferenceGroupHeader`） | 不可点、不进多选（现状不变） |

### 3.3 技能编辑页（`SkillFormScreen` mode='edit'）

| 入口 | 点击后发生 |
|---|---|
| 顶栏返回键 | `goBack()` 回列表（现状） |
| 右上角动作 1：「技能文件」 | `navigate('SkillDetail', {domain, name: skillName, projectId?})`——`skillName` 是改名后的最新目录名（R1/R2/R6） |
| 右上角动作 2：「删除」（红色） | `AppConfirm.confirm({title: ui.skills.delete_title, message: <范围提示 + delete_confirm_frame>, cancel: {ui.common.cancel}, confirm: {label: ui.common.delete, danger: true}})`；确认后 `deleteSkill(targetRef)`，成功 toast `ui.common.deleted` + `goBack()`；失败 toast `ui.common.delete_failed` 留在本页；取消/无选择不动（R2） |
| 展示名行 | 点行弹输入框（弹窗内 `validateDisplayName` 拦空/空白/`/`/`.`开头），确定**就地提交**：`updateSkillInfo(targetRef, {displayName})`；成功行组件自动 toast「已保存」；失败只弹「设置失败」toast（`usePreferenceCommit` 内建，含核心层原因），无行下红字（R3/R7） |
| 技能名称行 | 点行弹输入框（弹窗内 `SkillName.validate` 拦非法名与空串——edit 模式空串没有「留空待填」语义，名称必填）；确定就地提交 `updateSkillInfo(targetRef, {newName})`——目录迁移、注册表启用行迁移、history 跟随全部由 core 单事务完成；成功后页面 `setSkillName(next)`（跳文件页/顶栏标题都以它为准）；失败只弹「设置失败」toast，`skillName` 不变（R7） |
| 描述行 | 点行弹多行输入框，确定就地提交 `updateSkillInfo(targetRef, {description})`（R3） |
| 底部 | 无胶囊按钮（R3） |

### 3.4 技能编辑页（mode='create' / 'import'，保留胶囊；名称行为 HEAD 已落地，保持不动）

| 入口 | 点击后发生 |
|---|---|
| 展示名行（draft） | 现状不变：草稿回写 `displayName`；`nameTouched=false` 时名称随 `suggestSkillName` 重填，`nameTouched=true` 后不覆盖 |
| 技能名称行（draft） | 现状不变：弹窗内 `validate` 拦非法字符集（空串放行 = 留空待填/恢复跟随）；占位符 `ui.skills.name_placeholder` 引导手填；纯中文展示名 → 建议值空串 → **无红字**，按钮置灰直到名称非空 |
| 范围分段 / 所属项目 | 现状不变（现状 `error` state 与各处清错接线随 §4.3 红字通道删除一并消失） |
| 底部「创建 / 导入」 | 名称跟随/手填流程与「创建」按钮不变（R3）；**成功后返回上一页**：`replace('SkillDetail')` 改 `goBack()`——本页有三个推入入口（管理页新建浮窗 `SkillsSettingsScreen.tsx:224`、管理页空态按钮 `:372`、会话面板「新建」`SkillPanelScreen.tsx:75-77` 与空态 `:128`），从管理页进入回到技能列表页（新技能出现在列表里），从会话面板进入回到面板（面板聚焦时静默刷新，带出新技能）；两者都只返回一步（goBack），不跳栈（2026-12-07 拍板，§9.9）；失败只弹核心层错误 toast、停在表单（无红字）；`writeSkillFile` 两处调用补解包（§4.3 真增量三），修复现状「失败静默 toast 已创建 + 进详情」的假成功 |

### 3.5 会话技能面板（`SkillPanelScreen`）——面板其余交互不动：签名同步 + 回滚修复 + 「因全局关闭」条目开关不可拨（2026-12-07 拍板，§9.1）

- **其余交互零改动**：乐观翻转、关闭/失效行点击不进详情、`valid:false` 的开关禁用——保持现状。面板里对全局技能拨开关，写的仍然是当前项目的行（只在本项目关掉）。
- **「因全局关闭而关闭」的条目，开关置不可拨（`disabled`，2026-12-07 补充拍板）**：全局技能被全局页签关闭后，面板条目显示关闭；此时拨「开」只会写当前项目的行、条目仍然关闭，开关会弹回（写库成功无 toast 的死角）。处理：判断依据 = 条目来自全局范围、且它在全局范围那一行是关闭——核心层在 `effectiveSkills` 条目上多带一个标记，字段名已定：`EffectiveSkill.disabledByGlobal: boolean`（注册表方案 §4.3；项目范围的条目恒为 false），手机端只消费该标记：这类条目行尾开关 `disabled`（不可拨、状态可见），其余条目开关照旧可拨。全局启停入口在管理页全局页签。
- 唯一签名同步：`setDisabled` 调用从 `setDisabled(projectId, ...)` 改 `setDisabled({projectId}, ...)`（§4.4）。
- 回滚通道修复：调用点改与管理页 `toggleLoad` 一致的解包形态（`const r = await ...; if (!r.ok) throw r.error`），业务失败（`Result.err`）与 reject 都真正回滚 + toast（§2.3 缺陷修复）。
- 同步机制不变：管理页与会话面板靠「聚焦重载」同步同一份启用数据（面板 `focusSilent: true`，管理页聚焦 reload）。

---

## 4. 改动清单（文件 × 签名级变更）

### 4.1 core：零改动（契约以《技能注册表》方案为准）

本方案**不改任何 core 接口与实现**，改动清单与测试计划里也不列核心层的实现工作。核心层的相关内容——旧表 `skill_disabled_rule` 退役、注册表 `skill_register(scope_key, skill_name, enabled)`（主键 = 范围 + 技能目录名，表内只有「是否启用」真数据）、`listSkills(scope)` 条目新增 `enabled: boolean`、`setDisabled(scope: SkillListScope, name: string, disabled: boolean)` 签名（复用既有 `SkillListScope` = `"global" | {projectId: string}`）、`effectiveSkills` 按范围分流（global 条目被全局行关闭、或本项目存在同名关闭行时关闭；project 条目只看项目行——「全局关闭 X，项目里同名的那份 X 照常生效」）、SCHEMA_BOOT_VERSION 迁移与 core 测试——**全部归《`docs/Iterations/skill-register/spec.md`》**。本方案只消费其成果：

- **开关初值**：直接取 `listSkills` 条目的 `item.enabled`，不新增任何读出口。
- **开关写通道**：`setDisabled(scope, name, disabled)`——全局页签行传 `'global'`，项目行传 `{projectId}`；不另造新的 scope 类型。
- **调用点适配**（本方案唯一涉及 core 签名改动的部分）：全仓两处生产调用（mobile 面板 + desktop handler），见 §4.4。

### 4.2 mobile：`SkillsSettingsScreen.tsx`（R1/R4/R5/R6/R8）

**类型与数据**：

- `SkillRow` **不加字段**：开关初值直接读 `row.item.enabled`（注册表方案随 `listSkills` 条目下发）；`SkillsPayload`、`EMPTY_PAYLOAD` 与 fetcher（`:62-141`）零改动。
- `useFocusListReload` 解构增加 `setRows`（`:100-104`），供开关写库成功后翻本行的 `item.enabled`。

**R1 + R8 行点击**：

- `openDetail`（`:161-167`）改名为 `openEditor`，目标改为：

```ts
navigation.navigate('SkillForm', {mode: 'edit', domain: row.domain, name: row.name, ...(row.domain === 'project' && row.projectId != null ? {projectId: row.projectId} : {})});
```

- 两页签行 onPress（`:409-416`、`:440-446`）非多选分支 `openDetail(row)` → **仅 `row.item.valid` 时** `openEditor(row)`；无效行在非多选分支传 no-op `onPress={() => undefined}`（`ListRow`/`ListCard` 的 `onPress` 是必填 prop），**禁用行级的 `disabled`**——行级 disabled 会整行压暗 0.45，且 `ListRow` 连 `onLongPress` 一起禁掉，无效行就进不了多选；行尾开关与勾选圈嵌在行的内层，照常接收点击。行上徽标同 §3.1。

**前置依赖**：本方案消费的 `SkillListItem.enabled`、`EffectiveSkill.disabledByGlobal`、`setDisabled(scope, …)` 签名今天都还不存在，由《技能注册表》方案（`docs/Iterations/skill-register/spec.md`）落地。**执行顺序：注册表先开发并提交，本方案在其之后开发。**

**R4 行开关**：

- 新增 `togglingRef = useRef(false)` 与 `toggleLoad(row: SkillRow, nextEnabled: boolean)`（照模型页口径，样板 `ProviderDetailScreen.tsx:225-231`；防连点照 SkillPanel `:91-94`）：

```ts
const toggleLoad = async (row: SkillRow, nextEnabled: boolean) => {
    if (togglingRef.current) return;
    togglingRef.current = true;
    try {
        const scope = row.domain === 'global' ? ('global' as const) : ({projectId: row.projectId!} as const);
        const r = await Services.get().skills.service().setDisabled(scope, row.name, !nextEnabled);
        if (!r.ok) throw r.error; // nm-throw: keep — UI 回调解包边界
        setRows(prev => (row.domain === 'global'
            ? {...prev, globalSkills: prev.globalSkills.map(s => (s.name === row.name ? {...s, enabled: nextEnabled} : s))}
            : {...prev, projectSkills: prev.projectSkills.map(t => (t.projectId === row.projectId && t.name === row.name ? {...t, item: {...t.item, enabled: nextEnabled}} : t))}));
    } catch (cause) {
        showToast(ToastMessage.toast(coreT({key: nextEnabled ? 'ui.skills.enable_failed' : 'ui.skills.disable_failed'}), cause), {kind: 'error'});
    } finally {
        togglingRef.current = false;
    }
};
```

> `setRows` 翻转作用在 `SkillsPayload` 对应列表条目的 `item.enabled` 上（`nextEnabled` = 用户想让它变成的启用状态，正极性：`true` = 启用，与 `item.enabled` 同向）；不调 `reload`（不拉加载圈）。失败时是受控组件，开关的 `value` 保持原值、不翻。失败 toast 复用 `ui.skills.enable_failed` / `disable_failed`。

- 两页签 trailing（`:404-408`、`:450-454`）普通态分支改为（`value` 正极性直读 `item.enabled`，**不要照搬面板的 `!item.disabled`——那是因为面板条目的字段叫 `disabled`**）：

```tsx
<PreferenceSwitch
    value={row.item.enabled}
    onChange={next => { void toggleLoad(row, next); }}
    accessibilityLabel={coreT({key: row.domain === 'global' ? 'ui.skills.load_switch_aria_global' : 'ui.skills.load_switch_aria', params: {name: row.name}})}
    testID={`${rowTestID}-switch`}
/>
```

  多选态分支保持 `BatchCheckbox`（R4）。行级 `disabled` 不要加（`ListRow.disabled` 会连 onPress 一起禁）；开关**不设 `disabled` 属性**——无效行的开关照常可拨（重新启用唯一入口，R4/R8；与 SkillPanel `:154` 的「valid 即禁开关」不同：面板不改，管理页按负责人裁决放开）。
- 新 import：`PreferenceSwitch`（`@/ui/preference-row/PreferenceSwitch`）。

**R5 胶囊导出**：

- `BatchMode` 的 `actions`（`:251`）从一项改两项（顺序：删除在前、导出在后——已确认，§9.4；跟随会话/文件胶囊「danger 在前」惯例）：

```tsx
actions={[
    {key: 'delete', label: coreT({key: 'ui.common.delete'}), line: 'trash', danger: true, onPress: () => confirmDeleteRows(rows.filter(r => batch.isSelected(rowKey(r))))},
    {key: 'export', label: coreT({key: 'ui.skills.export_zip'}), line: 'export',
     disabled: batch.selectedCount !== 1 || !rows.some(r => batch.isSelected(rowKey(r)) && r.item.valid),
     onPress: () => { const targets = rows.filter(r => batch.isSelected(rowKey(r)) && r.item.valid); if (targets.length === 1) void runSkillZipExport(targets[0]!); }},
]}
```

- 导出仅对**有效**技能可用（R5 + 2026-12-07 拍板）：选中组合含无效技能即置灰，onPress 内再以 valid 过滤兜底。
- `runSkillZipExport`（`:258-283`）**原样复用**，零改动（单技能导出流程，R5 明确）。

**R6 移除行菜单**：

- 删 `rowMenuItems`（`:318-333`）、`handleMenuAction`（`:286-316`）、`menuKey`/`setMenuKey` state（`:92`）。
- 删两处 trailing 普通态的 `PopoverMenu` + `IconButton line="dots"`（随 R4 被开关替换，自然消失）。
- 删 import：`SKILL_ENTRY_FILE`（`:20`）、`PopoverMenu`/`PopoverMenuItem`（`:35`）；`Path`/`VfsRoots` 保留（`runSkillZipExport` 仍用，`:265`）。
- view 分支独有的 `FileEditor` 跳转逻辑随 `handleMenuAction` 删除（看技能文件的新路径 = 编辑页顶栏动作）。
- 徽标接线（主代理确定的落地解释，已向负责人报备，§9.10）：`rowDecorations`（`:336-349`）在 invalid / overridden 两档之后补一档——其余有效行 `badge = coreT({key: 'ui.skills.valid_tag'})`、`badgeTone = 'primary'`；两页签的徽标渲染（ListRow `badge/badgeTone` `:392`、ListCard `badges` `:428`）现成，零新增接线。

### 4.3 mobile：`SkillFormScreen.tsx`（R2/R3；R7 只剩增量）

**现状保留、本方案不动的部分（HEAD `e67187a18` 已落地，执行者勿重做）**：

- `skillName` state + `nameTouched` 跟随状态机 + 跟随 `useEffect`（`:161-167`）——契约测试 `:65-70` 锁定，**状态机沿用 `nameTouched` 命名，不另造 `nameEdited/manualName`**。
- 名称行 draft 形态、`name_placeholder` 占位、`validate` 空串放行/非法弹窗内拦（`:427-443`）——行为测试 `:251-258` 锁定（2026-12-07 实跑绿），**create/import 保留弹窗拦截口径，非法名不进草稿**；「非法名写入草稿 + 行下红字」的路径不存在也不做。
- `nameInvalid` 空串豁免、`nameMissing`（`:171-172`）；`reimport` 重置 `nameTouched`（`:203`）。

**真增量一：R3 三行 commit 化 + 胶囊移除（仅 edit 模式）**：

- 删 `dirty`（`:178`）、`submitEdit`（`:280-313`）、`submit`（`:315-324`）、`submitAction` 的 save 分支（`:344-345`）。**`submit` 删除后接线替换**：`submitAction` 的 import/create 分支（`:347`/`:349`）原 `onPress: submit` 改为直接接 `submitCreate` 并保留 canSubmit 门——`onPress: () => { if (!canSubmit) return; void submitCreate(); }`（submit 的 mode 分流随 edit 下线消失，胶囊的 `disabled: !canSubmit` 与门内守卫双保险不变）。
- `canSubmit`（`:179`）改 create/import 口径：`!creating && !picking && displayNameFilled && !nameMissing && !nameInvalid && !projectMissing && !descriptionMissing && !importMissing`（去掉 dirty）。
- 胶囊挂载（`:454`）改条件：`{mode !== 'edit' ? <BatchActionCapsule testIDPrefix="skill-form" actions={[submitAction]} insetsBottom={insets.bottom} /> : null}`；`capsuleInset`（`:70`）改 `useBatchModeBottomInset(mode !== 'edit')`（edit 时 0，内容不被胶囊占位）。
- 增 `editLoaded = mode !== 'edit' || item != null`（edit 三行的 preference 在 `item == null` 的边界帧传 `undefined`，行禁用）。**动机说明**：正常加载中整页走 `:356-362` 早退分支（只渲染 `skill-form-state`，表单行不在树上），`editLoaded` 防的是「loading 已置 false 但 item 仍 null」的防御帧（effect 中断分支 `:125-127` / goBack 在途等）——在这些帧上让行禁用，而不是拿空串初值当有效值渲染。
- **展示名行**（`:418-426`）：edit 改 `preference={editLoaded ? {mode: 'commit', value: displayName, onCommit: commitDisplayName} : undefined}`（不接 `onFailed`——失败只 toast，见真增量二），并加 `validate={mode === 'edit' ? displayNameValidate : undefined}`（`displayNameValidate = next => { const v = SkillName.validateDisplayName(next); return v != null ? coreT(v) : undefined; }`——空串/空白/`/`/`.`开头在弹窗内拦，复用 core 单源；create 模式保持无 validate 不变）。
- **描述行**（`:444-450`）：edit 改 `preference={editLoaded ? {mode: 'commit', value: description, onCommit: commitDescription} : undefined}`。
- **名称行**（`:427-443`）：edit 分支 commit 化，create/import 保持现状 draft：

```tsx
validate={value => {
    if (value === '') return mode === 'edit' ? coreT({key: 'error.skill.invalid_name.empty'}) : undefined; // edit 空串拦（必填）；create 空串放行（留空待填）
    const invalid = SkillName.validate(value);
    return invalid != null ? coreT(invalid) : undefined;
}}
preference={mode === 'edit'
    ? (editLoaded ? {mode: 'commit', value: skillName, onCommit: commitSkillName} : undefined)
    : {mode: 'draft', value: skillName, onChange: next => { setSkillName(next); setNameTouched(next !== ''); }}}
```

- 三个 commit 回调（**无等值短路**——行组件 `PreferenceTextRow.tsx:58` 已拦「与当前显示值相同」的提交，onCommit 内再短路会把「改回原值」静默吞掉：不写库但弹「已保存」、界面停在乐观值而库里是旧值，刷新后修改丢失。`usePreferenceCommit` 成功靠父级 value 追上清乐观值（`:30-38`），所以成功分支必须 setState）：

```ts
const commitSkillName = useCallback(async (next: string): Promise<Result<void, Error>> => {
    const r = await Services.get().skills.service().updateSkillInfo({domain: editDomain as SkillDomain, name: skillName, ...(editDomain === 'project' && editProjectId != null ? {projectId: editProjectId} : {})}, {newName: next});
    if (!r.ok) return Result.err(r.error);
    setSkillName(next); // 当前名跟进：跳文件页 / 顶栏标题都以它为准
    return Result.ok(undefined);
}, [skillName, editDomain, editProjectId]);

const commitDisplayName = useCallback(async (next: string): Promise<Result<void, Error>> => {
    const r = await Services.get().skills.service().updateSkillInfo(editTarget, {displayName: next});
    if (!r.ok) return Result.err(r.error);
    setDisplayName(next);
    return Result.ok(undefined);
}, [editTarget]);

const commitDescription = useCallback(async (next: string): Promise<Result<void, Error>> => {
    const r = await Services.get().skills.service().updateSkillInfo(editTarget, {description: next});
    if (!r.ok) return Result.err(r.error);
    setDescription(next);
    return Result.ok(undefined);
}, [editTarget]);
```

  其中 `editTarget = useMemo(() => ({domain: editDomain as SkillDomain, name: skillName, ...(editDomain === 'project' && editProjectId != null ? {projectId: editProjectId} : {})}), [editDomain, skillName, editProjectId])`——`location.name` 取**当前名** `skillName`（改名成功即跟进，不会拿过期旧名定位）。不新设 `currentName` state：`skillName` 本身就是 edit 的当前名。
  失败时 `usePreferenceCommit` 只弹「设置失败：原因」toast（`usePreferenceCommit.ts:53-60`，含核心层错误）——失败 = 只弹提示，无行下红字（2026-12-07 拍板，§9.3）；`onFailed` 不接线。

**真增量二：删除现状红字通道，失败反馈统一只弹提示（2026-12-07 拍板，§9.3）**：

- 删 `error` state（`:76`）、`inlineError`（`:182-187`）、表单底部红字渲染（`:452`）与 `styles.error`（`:461`）——界面上不设任何行下/表单底红字。
- 现状 4 处 `setError(undefined)` 清错调用随 state 一并消失：范围分段 onChange（`:401`）、所属项目 onChange（`:410`）、`reimport` 成功尾部（`:204`）、`submitCreate` 开头（`:210`）。
- `canSubmit` 的 `nameInvalid` / `nameMissing` 门保留（`:171-172`）——只管胶囊按钮置灰，不再产生任何红字；名称/展示名的唯一前端校验面是**输入弹窗内的 `validate`**（弹窗既有，保留：校验不过不落库、不关弹窗）。
- 落库失败一律只弹核心层返回的错误信息：edit 三行由 `usePreferenceCommit` 内建 toast 承担（真增量一）；create/import 的提交失败见真增量三。

**真增量三：submitCreate 失败改 toast + `writeSkillFile` 解包修复 + 成功返回上一页（`:208-277`）**：

- `:216-219` listSkills 查重请求失败 → 同口径 toast（弹核心层返回的错误）并 return，停在表单；`:221-223` 的中断分支维持静默 return。
- 查重失败（`:224-227`）→ toast `coreT({key: 'ui.skills.domain_name_conflict', params: {name: skillName}})`（error kind）后 return，停在表单。
- 保留名门失败（`:233-236`）→ toast `FormatError.format(reserved.error)` 后 return。
- **`writeSkillFile` 两处调用（`:256`、`:264`）补解包**（core 全部失败分支 `return Result.err` 不 throw，`impl/skills.service.ts:333-360`；现状不解包 = 失败静默假成功，§2.2 缺陷记录）——两处形态一致，收敛为一个局部 helper 避免重复；失败统一 toast 核心层错误（不再按类别落红字）：

```ts
const writeSkillDoc = useCallback(async (p: {domain: SkillDomain; name: string; projectId?: string; content: string}): Promise<boolean> => {
    const w = await Services.get().skills.service().writeSkillFile(p);
    if (!w.ok) {
        showToast(ToastMessage.toast(FormatError.format(w.error), w.error), {kind: 'error'}); // 核心层错误原文进提示
        return false;
    }
    return true;
}, []);
```

  两处调用点改为 `if (!(await writeSkillDoc({...}))) return;`——失败即中止，不再 toast created、不再跳转。
- `vfsIo.import` 失败、路径 join 失败、`reimport` 失败、catch 兜底 → 同口径 toast（含错误信息），不再 setState。
- 成功 `replace('SkillDetail')`（`:267-271`）**改为 `navigation.goBack()`**：新建/导入成功返回上一页——本页有三个推入入口（管理页新建浮窗 `SkillsSettingsScreen.tsx:224`、管理页空态按钮 `:372`、会话面板「新建」`SkillPanelScreen.tsx:75-77` 与空态 `:128`）：从管理页进入回到技能列表页（列表聚焦 reload 自动带出新行），从会话面板进入回到面板（面板 `focusSilent: true`，聚焦静默刷新带出新技能）；两者都只返回一步（goBack），不跳栈（2026-12-07 拍板，§9.9）。

**真增量四：R2 顶栏动作位**：

- 增 `handleDelete`（照 ModelSampling `:177-191`；删除目标用当前名 `skillName`）：

```tsx
const handleDelete = useCallback(async () => {
    const picked = await AppConfirm.confirm({
        title: coreT({key: 'ui.skills.delete_title'}),
        message: `${coreT({key: editDomain === 'global' ? 'ui.skills.scope_hint_global' : 'ui.skills.scope_hint_project'})}${coreT({key: 'ui.skills.delete_confirm_frame', params: {names: `「${skillName}」`}})}`,
        cancel: {label: coreT({key: 'ui.common.cancel'})},
        confirm: {label: coreT({key: 'ui.common.delete'}), danger: true},
    });
    if (picked !== 'confirm') return;
    const r = await Services.get().skills.service().deleteSkill({domain: editDomain as SkillDomain, name: skillName, ...(editDomain === 'project' && editProjectId != null ? {projectId: editProjectId} : {})});
    if (!r.ok) { showToast(ToastMessage.toast(coreT({key: 'ui.common.delete_failed'}), r.error), {kind: 'error'}); return; }
    showToast(coreT({key: 'ui.common.deleted'}), {kind: 'success'});
    navigation.goBack();
}, [editDomain, skillName, editProjectId, navigation, showToast]);
```

- `syncHeader`（`:336-340`）在 edit 模式追加 `action`（editLoaded 才给，照 ModelSampling 的「读到后才出现」口径）；title 回落值 `editName`（`:333`）改 `skillName`（改名后标题跟随）：

```tsx
const syncHeader = useCallback(() => {
    const actions = mode === 'edit' && editLoaded ? (
        <View style={styles.headerActions}>
            <IconButton line="doc" tone="primary" accessibilityLabel={coreT({key: 'ui.skills.open_files'})} testID="skill-form-open-files"
                onPress={() => navigation.navigate('SkillDetail', {domain: editDomain!, name: skillName, ...(editDomain === 'project' && editProjectId != null ? {projectId: editProjectId} : {})})} />
            <IconButton line="trash" tone="danger" accessibilityLabel={coreT({key: 'ui.common.delete'})} testID="skill-form-delete" onPress={() => void handleDelete()} />
        </View>
    ) : undefined;
    setStackOverride({title, action: actions});
    return () => setStackOverride(undefined);
}, [setStackOverride, title, mode, editLoaded, editDomain, editProjectId, skillName, navigation, handleDelete]);
useFocusEffect(syncHeader);
```

  - 两按钮必须自己包 row `View`（`AppHeader.actionSlot` 无 flexDirection，`AppHeader.tsx:124`）；`styles.headerActions = {flexDirection: 'row', alignItems: 'center'}`。
  - 「跳技能文件页」图标 `doc`（原「查看」菜单项同款 LineIcon）；删除按钮 `trash` + `tone="danger"`（ModelSampling 同款）。
- 新 import：`AppConfirm`（`@/lib/app-confirm`）、`IconButton`（`@/ui/button/IconButton`）、`Result`（`@novel-master/core/errors`）、`FormatError`（`@/lib/errors/format-error`）；`View` 已在。

### 4.4 调用点适配（本方案唯一涉及 core 签名改动的部分，共两处；签名本体归注册表方案）

| 文件 | 变更 |
|---|---|
| `apps/mobile/src/screens/skills/SkillPanelScreen.tsx:104` | 调用形态随签名改：`setDisabled({projectId}, skill.name, !nextEnabled)`；**同时修复回滚通道**——现状 `await setDisabled(...)` 不解包，业务失败（`Result.err` resolve）不进 catch、不回滚不 toast（§2.3 缺陷）。改为与管理页 `toggleLoad` 同款解包形态：`const r = await Services.get().skills.service().setDisabled({projectId}, skill.name, !nextEnabled); if (!r.ok) throw r.error; // nm-throw: keep — UI 回调解包边界`。乐观翻转 + 失败回滚 + toast 的交互口径不变，只是业务失败从此真正进 catch。**「因全局关闭而关闭」的条目开关置不可拨（§3.5 补充拍板）**：行尾开关改 `disabled={!item.valid \|\| <核心层的「是否被全局关闭」标记>}`（标记由 `effectiveSkills` 条目携带、字段名归核心层/注册表方案定，手机端只消费）；其余条目开关照旧可拨（写 project 行）。文件头注释同步该规则与「全局启停入口在管理页全局页签」 |
| `apps/desktop/src/main/ipc/handlers/skills.ts:127`（`Skills.toggle`） | `rt.skills().setDisabled(req.projectId, req.name, req.disabled)` → `rt.skills().setDisabled({projectId: req.projectId}, req.name, req.disabled)`。desktop 的开关只有 per-project 语义（`SkillsToggleRequest` 必带 `projectId`），IPC 契约（`shared/ipc-types` 的 `SkillsToggleRequest`）**不变**，只改 core 调用形态；若负责人后续要在桌面端做全局开关，再扩 IPC 请求字段（超出本方案范围） |

> 全仓 `setDisabled` 生产调用点仅此两处（`grep -rn "setDisabled" apps/desktop/src --include=*.ts` 命中 `skills.ts:127`；mobile 命中 `SkillPanelScreen.tsx:104`）。

### 4.5 i18n（R9，两份 YAML 与 keys.ts 三处同步改）

`packages/core/resources/i18n/ui/{zh-CN,en-US}/agent.yaml` 的 `skills:` 块：

| 键 | zh-CN | en-US | 用途 |
|---|---|---|---|
| `open_files`（新增） | 技能文件 | Skill files | 编辑页顶栏「跳技能文件页」按钮 aria |
| `load_switch_aria`（新增） | 技能 {name} 加载开关 | Toggle loading of skill {name} | 管理页项目行开关 aria |
| `load_switch_aria_global`（新增） | 全局技能 {name} 加载开关 | Toggle loading of global skill {name} | 管理页全局行开关 aria |
| `valid_tag`（新增） | 有效 | Valid | 管理页有效行的状态徽标（Badge soft + primary，MCP「已连接」同款；无效行沿用现成 `invalid_tag`） |
| `view`（删除，zh `:187`/en `:186`；keys.ts `:1195`） | — | — | R6 移除唯一消费点（§2.8） |
| `menu_aria`（删除，zh `:211`/en `:210`；keys.ts `:1219`） | — | — | 同上（⋮ 按钮不复存在） |
| `info_saved`（删除，zh `:213`/en `:212`；keys.ts `:1221`） | — | — | R3 删 `submitEdit` 后全端零生产消费（唯一消费点是被删的 `SkillFormScreen.tsx:306` toast，desktop 零引用已 grep 核实，§9.8） |

**删除流程（两步缺一不可）**：
1. 删两份 YAML 的键 + **同步删 `packages/core/src/api/common/i18n/keys.ts` 的 `CORE_MESSAGE_KEYS` 数组对应行**（手写契约文件，`gen-i18n-catalog.mjs` 不生成它——脚本 `:138-142` 只写三个 generated-*.ts）；新增键**同样要同步往 keys.ts 数组加行**（否则 `ZH_CN: MessageCatalog<CoreMessageKey>` 的全集 Record 断言多键，typecheck 同样红）。
2. 执行 `node packages/core/scripts/gen-i18n-catalog.mjs` 重建 catalog（catalog 头注释「zh-CN 全量（satisfies 即全集断言）」，`generated-catalog.ts:8` + `api/common/i18n.ts:29` `MessageCatalog = Readonly<Record<K,...>>`——YAML 与 keys.ts 不同步直接 core typecheck 红），跑 core typecheck + `node scripts/check-dangling-keys.mjs`（防其他键漏；注意该守卫把 keys.ts 字面量算消费，对 keys.ts 残留不红——同步删除靠第 1 步与 typecheck 保证）。

- 名称行占位符**沿用现成键 `ui.skills.name_placeholder`**（zh `:173`/en `:172`），不新增 `name_generated_hint`（该键已随 HEAD `e67187a18` 删除，全仓不存在）。其余文案（删除确认、toast、失败提示）全部复用现成键（§2.8 清单），零新增。
- 界面上不加任何解释性小字（开关语义靠 aria，R9）。

### 4.6 明确不动的东西

- `SkillDetailScreen.tsx`：零改动（R6）。
- `lib/logic/skills/skill-name-suggest.ts`、`skill-ui.ts`、`lib/hooks/skills/*`、`lib/service/skills/skills.service.ts`：零改动。
- core 层全部零改动：注册表迁移、`setDisabled` 签名、`listSkills` 的 `enabled`、「是否被全局关闭」标记、`effectiveSkills` 分流与配套 core 测试均归《技能注册表》方案（§4.1）；本方案只做 §4.4 两处调用点适配。
- `SkillPanelScreen` 交互零改动（仅 §4.4 三处：签名同步、回滚修复、「因全局关闭」条目开关 disabled）。
- 表单页 create/import 的名称行行为（跟随/手填/弹窗校验/占位符）与 `submitCreate` 主流程：零改动（HEAD 已落地；仅两处变化——失败改 toast、成功返回上一页，§4.3 真增量三）。
- 管理页顶栏「新建/导入 ZIP」浮窗、「?」说明弹窗、`useBatchDeleteConfirm`、下拉刷新、`focusSilent` 现状。

---

## 5. 与现成能力的复用关系（R4 明确「不要另造」的对照表）

| 需求点 | 复用的现有实现 | 不新造的东西 |
|---|---|---|
| 行开关组件 | `PreferenceSwitch`（`ui/preference-row/PreferenceSwitch.tsx:20-51`，SkillPanel `:154` 同款用法） | 不写新开关组件 |
| 开关状态来源 | 注册表启用数据（core 契约归注册表方案）：读 = `listSkills(scope)` 条目的 `enabled` 字段；写 = `setDisabled(scope, ...)`（复用 `SkillListScope`）；「因全局关闭」标记由 `effectiveSkills` 条目携带（§3.5） | 不另造状态/第二张表/第二套读写/新读出口 |
| 开关交互口径 | 模型管理页 `ProviderDetailScreen.tsx:225-231`（写库成功才 `setRows` 翻本行、不 reload）+ SkillPanel 的 `togglingRef` 防连点（`:91-94`） | 不写新 hook（`useFocusListReload.setRows` 够用） |
| 失败文案 | `ui.skills.enable_failed` / `disable_failed`（现成键） | 不加新 toast 键 |
| 编辑页顶栏删除 | `ModelSamplingScreen.tsx:177-199` 的 `handleDelete` + 顶栏写法照抄；确认弹窗 `AppConfirm.confirm`（`lib/app-confirm.ts:62-75`） | 不新写弹窗体系 |
| 删除执行 | core `deleteSkill`（连带清启用行——现状实现 `impl/skills.service.ts:395-405`，注册表方案同等承接） | 不绕开 core |
| 跳技能文件页 | `navigate('SkillDetail', ...)`（路由参数形态 `types.ts:100-104`，管理页/面板现成同款） | 不加新路由 |
| 多选导出 | `runSkillZipExport`（`SkillsSettingsScreen.tsx:258-283`）+ `Services.get().skills.exportZip`（系统另存为链） | 不写第二条导出链 |
| 胶囊置灰 | `BatchCapsuleAction.disabled`（`BatchActionCapsule.tsx:30`、`:54-72`） | 不改 BatchMode |
| 就地提交 | `PreferenceTextRow` / `PreferenceLongTextBoxRow` 的 `mode:'commit'` + `usePreferenceCommit`（ProviderDetail 先例；含失败 toast 与连点排队——失败只 toast，本方案不接 `onFailed`） | 不自写提交队列 |
| 名称校验 | `SkillName.validate` / `validateDisplayName`（core 单源）+ `updateSkillInfo` 校验门（保留名/重名/内置不可改名）+ 现状名称行弹窗 `validate` | 不复制正则、不在 mobile 预判保留名 |
| 改名 | `updateSkillInfo({newName})`（目录迁移 + 负清单行迁移 + history 跟随单事务；HEAD 已接线，本方案只把它从「保存按钮」挪到「就地 commit」） | 不手写目录迁移 |
| 名称跟随状态机 | HEAD 已落地的 `nameTouched`/`skillName`（契约测试 `:65-70` 锁定） | 不另造 `nameEdited/manualName` 第二套 state |

---

## 6. 边界情况

1. **invalid 技能行点击（2026-12-07 拍板，§9.2）**：**整行不可点**——非多选分支不设 onPress，进不了编辑页；行上徽标显示「无效 · 原因」（现状 `rowDecorations` 档位不动）。行尾启用开关照常可拨（否则无效技能无法被重新启用）；多选态勾选圈照常可用（可批量删除无效技能）；导出侧选中组合含无效技能即置灰（§4.2 R5）。原「invalid 进编辑页改展示名 toast 已保存但 front matter 未写入」的问题（core 对 invalid「front matter 解析成功才重写」，`skills.port.ts:98-99`）随「不可点」不复存在。
2. **开关落盘中连点**：`togglingRef` 互斥（第二次拨动直接忽略，无灰态抖动——ref 不驱动渲染，同 SkillPanel `:71-72` 注释口径）。写库成功前行值不变（模型页口径），连点不会产生错序写入。
3. **改名失败**：前端非法名/空串在弹窗内被 `validate` 拦（不落库、不关弹窗；edit 模式空串也拦，§4.3）；服务端失败（SKILL_BUILTIN_RENAME / SKILL_BUILTIN_NAME_RESERVED / SKILL_ALREADY_EXISTS）只弹「设置失败」toast（`usePreferenceCommit` 内建，含核心层原因），`skillName` 不更新（跳文件页仍用旧名，正确）。`usePreferenceCommit` 写入期间连点排队、最后一次为准（`:47-102`），不会写丢。
4. **「改回原值」不被吞**：三路 commit 回调**不做等值短路**（§4.3 已注明原因）——行组件只拦「与当前显示值相同」，改回原值会真实写库，库里与界面始终一致。
5. **改名成功后的过期引用**：`skillName` 同步更新后，顶栏标题（回落 `skillName`）、跳文件页参数、`editTarget`、`handleDelete` 的删除目标都用新名；列表页聚焦 reload 拿新目录名；注册表启用行由 core 迁移（改名前关闭的技能改名后仍关闭）。
6. **改名 commit 在途时点删除**：commit 模式下 `skillName` 要等写库成功才更新（乐观显示由 `usePreferenceCommit` 内部 override 承担）——在途窗口内点删除会用旧名删旧目录（目录还在，改名未落库），删除成功后挂起的改名 commit 会因技能不存在而失败 toast。窗口极窄（一次 IPC），行为可接受，不特判。
7. **删除目标已被并行删除**：`deleteSkill` 返回 `SKILL_NOT_FOUND` 类 err → toast `ui.common.delete_failed` 留在本页（与 ModelSampling 同口径，不特判）。
8. **编辑页挂载时技能已不存在**：现状 toast `ui.skills.missing_toast` + goBack（`:121-136`），保留。
9. **禁用技能在两处列表的同步**：管理页与会话面板共用注册表里同一份启用数据；单页面的开关翻转只翻本页行（不触发对端），对端靠聚焦重载同步（面板 `focusSilent: true`、管理页聚焦 reload）。按范围分流的判定（口径归注册表方案）下的连锁：全局行关闭的全局技能——**无同名副本**的项目里面板条目显示关闭且开关不可拨（「因全局关闭而关闭」，§3.5 补充拍板；全局启停入口在管理页全局页签）；本项目行单独关闭的面板条目开关可拨（拨开即写 project 行）；**有同名副本**的项目里副本是 project 条目、只看项目行，显示开启且可拨；全局版在有副本项目本来就不生效（被副本覆盖），全局开关不影响副本。多选/删除/改名的启用行连带全部由 core 既有事务承担（注册表方案）。
10. **纯中文展示名（R7 的关键分支，HEAD 已落地）**：`suggestSkillName` 产出空串 → `nameInvalid` 不命中（空串豁免）→ 无红字；名称行占位符 `ui.skills.name_placeholder` 引导手填；`canSubmit=false`（`nameMissing`）；用户手填后走正常校验。行为测试 `:198-225` 已锁定。
11. **create/import 名称行的非法名**：弹窗内 `validate` 拦（空串放行），非法值进不了草稿——弹窗校验是唯一的前端拦截面（suggest 只产出合法值、手填被弹窗拦）；提交期失败（查重/保留名/`writeSkillFile`）只 toast 核心层错误。口径与现状测试 `:251-258` 一致。
12. **开关初值时序**：初值随 `listSkills` 条目的 `enabled` 一次返回，无额外读请求；fetcher 失败按现有契约 `throw` 进 error 态（toast + rows 不动），不会渲染半份数据。
12a. **`writeSkillFile` 失败静默假成功（现状缺陷，随 §4.3 真增量三修复）**：core `writeSkillFile` 全部失败分支 `return Result.err` 不 throw（`impl/skills.service.ts:333-360`），表单两处调用（`:256`、`:264`）现状 `await` 不解包——保留名（纯新建分支可达，import 分支有前置门 `:232` 拦）、名称非法、VFS 写失败等都会静默继续「已创建」toast + replace 进详情，实际目录没写成。修复后失败只 toast 核心层错误并中止提交流程（无红字）；F10 用例钉住（§7.2）。
13. **`usePreferenceCommit` 的 commit 成功 toast**：edit 三行提交成功自动 toast `ui.common.field_saved`（`PreferenceTextRow.tsx:58`）；原 `ui.skills.info_saved` 随 `submitEdit` 删除而全端零消费，键按 §9.8 删除。
14. **顶栏动作位宽度**：编辑页顶栏 `showMenu: false`，统一顶栏 AppHeader 的居中补偿在此形态不生效（`AppHeader.tsx:122-124`、`:203`），右侧两颗按钮比左侧返回键宽约 50dp，标题偏移明显——量级真机实测后定补偿值（§8.12），补偿加在 `headerActions` 上，不改 AppHeader。

---

## 7. 测试计划

> 口径说明：表单页 create 侧行为（跟随/清空/弹窗校验/手填落盘）与契约测试（nameTouched）**HEAD 已覆盖**；「3 suites / 39 tests passed」是 2026-12-07 快照的时点结果，两波搬迁均已提交（在途瞬态已消除），执行时以实际跑测为准。本计划只列**本方案新增/改写**的用例，现状已绿的标注出处不重复设计。

### 7.1 `apps/mobile/__tests__/skills-settings-screen.test.tsx`（新增/改写）

| # | 断言 | 对应 |
|---|---|---|
| S1 | 全局页签点行（非多选）：`mockNavigate` 收到 `('SkillForm', {mode:'edit', domain:'global', name})`（改写现 `:184-192` 用例） | R1/R8 |
| S2 | 项目页签点行：`('SkillForm', {mode:'edit', domain:'project', name, projectId})` | R1/R8 |
| S3 | 全局行普通态：行内存在 `skills-settings-row-<name>-switch` 且不存在 `skills-settings-menu-<name>`；`PreferenceSwitch` 的 `value` 等于 `item.enabled`（正极性直读，不取反）；有效行渲染「有效」徽标文本 | R4/R8 |
| S4 | 项目行普通态：同 S3，`value` 等于 `item.enabled` | R4/R8 |
| S5 | 拨项目行开关：`setDisabled` 收到 `({projectId:'p1'}, name, true)`；resolve 后行 `value` 翻转且 `mockListSkills` 调用次数不增（无 reload、无加载圈） | R4 |
| S6 | 拨全局行开关：`setDisabled` 收到 `('global', name, true)`；成功只翻本行 | R4 |
| S7 | `setDisabled` resolve err：toast 收到 `ui.skills.enable_failed/disable_failed`，行 `value` 保持原值（不做乐观翻转），无 reload | R4 |
| S8 | 失效行（`valid:false`）：行不可点（无 navigate）、徽标显示「无效」、开关未设 `disabled`（可拨）、多选态勾选圈可用 | R1 补充/边界 6.1 |
| S9 | 多选态：`-switch` 消失、`-check` 出现（改写现 `:296-298`） | R4 |
| S10 | 长按进多选后胶囊两颗（删除在前、导出在后）：`skills-settings-batch-delete` 与 `skills-settings-batch-export`；export 在 0 选中 `accessibilityState={disabled:true}`、勾 1 个**有效**行 `{disabled:false}`、勾 2 行或勾 1 个无效行 `{disabled:true}` | R5 |
| S11 | 勾 1 个有效行点 export：`exportZip` 收到 `/meta/skills/<name>` 与 `fileName: '<name>.zip'`（service mock 层断言） | R5 |
| S12 | 行菜单相关旧用例（菜单顺序/查看/编辑信息菜单入口，现 `:367-412`）删除 | R6 |
| S13 | 全局与项目页签的开关/点击行为一致：S3–S5 与 S6/S2 成对出现（同一 describe 两 tab 各跑一遍） | R8 |

### 7.2 `apps/mobile/__tests__/skill-form-screen.test.tsx`

**改写（edit 保存按钮语义 → 就地提交语义）与新增。范围收窄：现状 edit describe 六条 it（`:391-485`）中只有四条锁保存提交语义——`:405`（只改名称走 newName）、`:423`（改名+改描述同提交/同名不算改动）、`:438`（核心层拒绝就地报错）、`:455`（无改动置灰/只提交变更字段）——随 R3 改写为 commit 形态（改写时保留各自的业务断言：单字段提交、`updated.ok` 解包、失败不退出不假成功）；`:391` 与 `:476` 的非保存断言（只读范围卡、名称行初值=原目录名、顶栏标题=展示名、只读所属项目行与值、`mockListSkills` 带 `{projectId}` 定位）**保留**，`:391` 仅删「`skill-form-save` 存在」一行断言（该语义由 F1「无胶囊」承接）**：

| # | 断言 | 对应 |
|---|---|---|
| F1 | edit 模式：树里不存在 `skill-form-capsule`（无保存按钮）；create/import 仍存在 `skill-form-create` / `skill-form-import` | R3 |
| F2 | edit 三行 `preference.mode === 'commit'`（`rowPropsOf` 断言）；加载中（`mockListSkills` pending）整页走早退分支：树里只有 `skill-form-state` 加载视图、无任何表单行（`rowPropsOf` 此时无断言对象，不要按「行禁用」断言） | R3 |
| F3 | edit 展示名 commit：`onCommit('新展示名')` → `updateSkillInfo` 收到 `(targetRef, {displayName:'新展示名'})`；描述 commit 同构 `{description}`；成功后行 `value` 追上（`setDisplayName` 接线） | R3 |
| F4 | edit 顶栏 override `action` 含 `skill-form-open-files` 与 `skill-form-delete` 两颗 `IconButton`（元素断言，照 `headerOverrides` 既有手法）；create/import 模式 action 为 undefined | R2 |
| F5 | 点 `skill-form-open-files`：`navigate('SkillDetail', {domain, name: skillName, projectId?})` | R2/R6 |
| F6 | 点 `skill-form-delete`：`AppConfirm.confirm` 收到 `cancel` + `confirm:{danger:true}`；mock 回 `'cancel'` 时 `deleteSkill` 不被调；回 `'confirm'` 时 `deleteSkill` 被调 + `goBack` + 成功 toast `ui.common.deleted`；err 时 toast `ui.common.delete_failed` 且不 goBack | R2 |
| F7 | edit 名称 commit：`onCommit('new-name')` → `updateSkillInfo` 收到 `(location{name:旧名}, {newName:'new-name'})`；成功后再次 commit 展示名时 location 的 name 是新名（`skillName` 跟进）；再点 open-files 的 navigate 参数是新名 | R7 |
| F8 | edit 名称 commit 失败（mock err）：toast「设置失败」（含核心层错误），`skill-form-name-error` **不**出现（无红字），`skillName` 不变 | R7 |
| F9 | edit 展示名 commit 失败：toast「设置失败」，`skill-form-display-name-error` **不**出现 | R7 |
| F10 | create 提交失败只 toast：查重命中 → toast `ui.skills.domain_name_conflict`、停在表单；**`mockWriteSkillFile` resolve err**（`SKILL_BUILTIN_NAME_RESERVED` / 普通 Error 两分支）→ toast 核心层错误；各失败分支都断言**不** toast `ui.common.created`、**不** `goBack`（钉 §6.12a 假成功修复——不解包的旧实现该用例必红）。**成功分支**：mock 全绿 → `goBack()` 返回上一页（管理页进入 → 技能列表页；面板进入 → 会话面板），不 `replace('SkillDetail')`（§9.9） | R7 |
| F11 | edit 名称弹窗 validate：空串返回 `error.skill.invalid_name.empty` 文案（拦），非法字符集返回 pattern 文案（弹窗内拦）——与 create 的空串放行（现状 `:251-258`）分流 | R7 |
| F12 | edit 展示名弹窗 validate：空串/含空白返回 `error.skill.invalid_display_name` 文案（弹窗内拦）；create 模式无 validate | R7 |
| F13 | **契约测试改写**（`skill-form-screen-contract.test.ts:72-78`）：三条断言锁的全是被删的 `submitEdit` 实现形态（`\{newName: skillName\}`、`indexOf('const updated = await ...updateSkillInfo(')`、`indexOf('if (!updated.ok)')`），commit 化后全 miss 必红；随 R3 改写为 commit 形态——`toMatch(/\{newName: next\}/)` + `const r = await ...updateSkillInfo(` 与 `if (!r.ok)` 的先后 `indexOf` 断言（详见 §7.3） | R3 |
| F14 | **契约测试改写第二条**（`skill-form-screen-contract.test.ts:36-48`）：「重写分支存在 writeSkillFile 直写」it 的 segment 断言（`indexOf('imported.preview.name !== skillName')` 之后找 `writeSkillFile(`）在 `writeSkillDoc` helper 方案下必 miss（helper 前置定义，调用点只剩 `writeSkillDoc(`）；改写为全文含 `writeSkillFile(` + 锁 helper 定义/调用形态与 `if (!w.ok)` 分流（详见 §7.3） | R3/R7 |

**现状已绿、本方案不改的用例**（回归基线）：建议值/纯中文留空待填（`:198-225`）、手改不覆盖/清空恢复跟随（`:227-249`）、名称弹窗校验 create 口径（`:251-258`）、手改名称参与创建落盘（`:260-275`）、创建/导入主流程（`:277-388`）、契约测试 nameTouched 断言（contract `:65-70`；`:72-78` 见 F13 改写）。

### 7.3 `apps/mobile/__tests__/skill-form-screen-contract.test.ts`

- **`:65-70`（nameTouched）无改动**：断言 `import {suggestSkillName}`、`suggestSkillName(displayName)` 调用形态与 `toMatch(/nameTouched/)`——执行者**沿用 `nameTouched`/`skillName` 命名**（§4.3 现状保留清单）即保持成立；改状态机命名会打红这条。
- **`:72-78` 随 R3 改写（必改，不是无改动）**：现状三条断言 `toMatch(/\{newName: skillName\}/)`、`indexOf('const updated = await Services.get().skills.service().updateSkillInfo(')`、`indexOf('if (!updated.ok)')` 锁的全是被 §4.3 删除的 `submitEdit` 实现形态（现命中点 `SkillFormScreen.tsx:296-301`）；commit 化后的 `commitSkillName` 用 `const r` / `if (!r.ok)` / `{newName: next}`，三条全 miss、套件必红。改写为 commit 形态：`toMatch(/\{newName: next\}/)` + `const r = await Services.get().skills.service().updateSkillInfo(` 与 `if (!r.ok)` 的先后 `indexOf` 顺序断言（it 描述同步改为「就地提交形态」）。执行者若照旧文「无改动」理解，会撞红后误判为实现写错——以本条为准。
- **`:36-48`（重写分支 writeSkillFile 直写）随 `writeSkillDoc` helper 方案改写（必改）**：现状 `const segment = src.slice(src.indexOf('imported.preview.name !== skillName'))` 后断言 `segment.indexOf('writeSkillFile(') >= 0`（`:39-42`）——helper 定义在组件体前部（branchIdx 之前），两处调用点只剩 `writeSkillDoc({...})`，`writeSkillFile(` 字面量移出 segment，断言必 miss。改写为全文级断言：`expect(src).toContain('writeSkillFile(')`（helper 定义体内仍在）+ 锁 helper 定义与调用形态（如 `toMatch(/writeSkillDoc\(/)` 出现两次、解包 `if (!w.ok)` 与分流判断在 helper 体内）。执行者若漏改这条，改造后契约套件红在此处。

### 7.4 `apps/mobile/__tests__/skill-panel-screen.test.tsx`

- 「开关乐观翻转，写入失败回滚并提示」（`:159`）：mock 断言同步为 `setDisabled({projectId}, name, disabled)`；**失败通道改真**——现 mock 用 `Promise.reject` 模拟失败（`:162-163`），只覆盖 reject 通道（对应 §2.3 缺陷的假绿）；改为 `mockSetDisabled.mockResolvedValue(Result.err(new Error('disk full')))`（业务失败通道），断言回滚 + toast 仍成立。可另补一条 reject 通道用例（infra 失败回滚），两通道都进 catch。
- **新增用例（「因全局关闭而关闭」开关不可拨，§3.5 补充拍板）**：mock `effectiveSkills` 返回带核心层「是否被全局关闭」标记的 global 条目（`disabled: true`）→ 行开关 `disabled=true`（`accessibilityState`），且拨动无 `setDisabled` 调用；未被全局关闭的 global 条目（仅本项目行关闭，`disabled: true`）开关可拨、拨动发出 `setDisabled({projectId}, name, ...)`（写 project 行）。
- 面板 `valid:false` 的开关禁用现状保留（现有用例覆盖）。

### 7.5 core 测试——归《技能注册表》方案

core 的实现与测试（注册表迁移、`setDisabled` 签名、`listSkills` 条目的 `enabled`、「是否被全局关闭」标记、`effectiveSkills` 按范围分流、`deleteSkill`/`rename` 的启用行连带）全部归《`docs/Iterations/skill-register/spec.md`》，本方案不列 core 测试条目、不重复设计。本方案相关的验证 = §4.4 两处调用点的编译/typecheck、§4.5 键变更后的 core typecheck 与 §7.4 面板用例。

### 7.6 全量回归口径

- mobile：`cd apps/mobile && npx jest __tests__/skills-settings-screen.test.tsx __tests__/skill-form-screen.test.tsx __tests__/skill-form-screen-contract.test.ts __tests__/skill-panel-screen.test.tsx __tests__/skills.service.test.ts __tests__/skill-detail-screen.test.tsx __tests__/skill-name-suggest.test.ts`（红先降并发复跑，nm-code-style §7）；随后全量 mobile jest。
- core（仅 i18n 面）：§4.5 键变更后执行 `node packages/core/scripts/gen-i18n-catalog.mjs` + core typecheck（`npm run build`）；core 技能服务/实现的测试归《技能注册表》方案，本方案不列。
- **desktop**：core 签名变更后跑 `apps/desktop` 的 typecheck（`setDisabled` 调用点 `src/main/ipc/handlers/skills.ts` 在破坏面内）。
- 改动文件 lint；catalog 重建后 `node scripts/check-dangling-keys.mjs`。

---

## 8. 真机人工核对清单

1. 管理页全局页签：关闭某全局技能 → 无同名副本的项目，会话面板该技能显示关闭且**开关不可拨**（「因全局关闭而关闭」，§3.5 补充拍板）；**有同名副本的项目里副本仍显示开启**（按范围分流，§6.9），面板开关能把副本拨开（写 project 行，不弹回）；回管理页全局页签拨开全局行后，面板条目聚焦重载后恢复可拨；`$` 选择器（SkillPicker）该行带「已关闭」标且压暗但可选（显式引用优先，既有设计）。
2. 管理页项目页签：关闭某项目技能 → 仅该项目面板关闭，其他项目不受影响。
3. 开关快速连拨：无灰态抖动、无重复写库、无加载圈；断网/停库模拟失败 → toast「启用失败/关闭失败」、开关 `value` 保持原值（不做乐观翻转）。
4. 有效行点击进编辑页（标题 = 展示名）；无效行点击无反应（整行不可点），行上徽标「无效」、有效行徽标「有效」；返回回列表。
5. 编辑页右上角「技能文件」跳文件页（路径卡片根一级 = 技能名）；「删除」红色；确认弹窗取消/确认两分支；确认后回列表且行消失（列表自动刷新）。
6. 编辑页就地改名称：行组件弹「已保存」；返回列表名称已更新；再进编辑页名称行是新名；跳文件页根一级是新名；改名前关闭过的技能改名后仍关闭（负清单行迁移）。
7. 编辑页「改回原值」：改成 B 再改回 A，两界面值与库里一致（无「假保存」）。
8. 新建：英文展示名自动生成建议值 → 手改名称 → 再改展示名名称不被覆盖 → 清空名称恢复跟随；纯中文展示名无红字、占位符「例如 weekly-report」引导手填、填后可创建；非法名弹窗内拦截；创建成功返回上一页——从管理页进入回技能列表页（新技能出现在列表），从会话面板「新建」进入回面板（面板带出新技能）；都只退一步，不再进技能文件页。
9. 导入 ZIP：名称跟随/手填逻辑同新建；换 zip 后名称恢复跟随新包建议；导入成功同样返回上一页（管理页入口回列表、面板入口回面板，同 §8.8 口径）。
10. 多选态：长按进入、行尾勾选圈（开关让位）、切页签自动退出；胶囊「删除 / 导出」两颗（删除在前）；导出在 0 / 2+ 选中、或选中的 1 个是无效技能时置灰；恰 1 个有效行可点走系统另存为、取消静默。
11. invalid 技能：行不可点、徽标「无效」；行尾开关可拨（拨后行值保持）；多选态勾选圈可用、勾中它时导出置灰。
12. 编辑页顶栏标题偏移实测（§6.14：`showMenu: false` 下 AppHeader 居中补偿不生效，右侧两按钮比返回键宽约 50dp，偏移明显）：记录实际量级、在 `headerActions` 上定补偿值（不改 AppHeader），两按钮不与标题挤压遮挡；深色主题下 danger 色可辨；TalkBack 朗读开关 aria（「技能 xxx 加载开关」/「全局技能 xxx 加载开关」）。
13. 会话面板（SkillPanel）回归：开关乐观翻转、失败回滚 toast（业务失败 `Result.err` 与 reject 两通道都回滚，§4.4 修复后）、关闭/失效行点击不进详情、「因全局关闭而关闭」的条目开关不可拨（§3.5）——其余交互口径不变，回滚覆盖面修复。
14. 全局页签技能行（`ListCard`）：行尾从窄的「更多」按钮换成 46×28 的开关后，核对标题、徽标、开关是否挤压（「被项目副本覆盖」这类较长徽标与开关同行的最挤）；必要时该行改用 `badgesOnSubtitle` 把徽标挪到副标题行首（`ListCard.tsx:32-36` 注释；MCP 列表 `McpServersScreen.tsx:190` 先例）。

---

## 9. 已确认的取舍（记录在案）

1. **全局开关语义与面板规则**：core 契约归《技能注册表》方案——判定按范围分流（global 条目被全局行关闭、或本项目存在同名关闭行时关闭；project 条目只看项目行，「全局关闭 X，项目里同名的那份 X 照常生效」），本方案零 core 改动（§4.1）。面板其余交互不动，唯二改动 = `setDisabled` 传 `{projectId}` 的签名同步 + 回滚通道修复（§4.4）。**补充裁定（弹回死角的处理）**：面板里「因全局关闭而关闭」的条目（条目来自全局范围、且全局范围那一行是关闭）开关置不可拨（`disabled`）——否则拨「开」只写 project 行、重载仍显示关闭，开关弹回且写库成功无 toast；判断依据由核心层在 `effectiveSkills` 条目上多带一个「是否被全局关闭」标记（字段名归核心层定），手机端只消费。全局启停入口在管理页全局页签。曾在早版方案出现的「面板 global 条目开关一律只读」「手机端按来源自行推导标记」两种早版做法按本次拍板废弃（现行做法消费核心层的 `EffectiveSkill.disabledByGlobal` 字段，见 §3.5），以本条为准。
2. **无效技能行**：整行不可点（原「invalid 也可进编辑页」口径作废，随之不存在「改展示名提交成功但 front matter 跳过重写」的问题）；行上显示「有效 / 无效」状态徽标，做法照 MCP 配置列表 Badge 的现成实现（Badge soft；invalid 档沿用现成 `invalid_tag`，有效档新键 `valid_tag`）；行尾启用开关仍可拨（否则无效技能无法重新启用）、多选勾选圈仍可用（可批量删除无效技能）；导出仅在恰好选中 1 个**有效**技能时可用（原「恰 1 个」规则加上有效限定）。
3. **失败反馈只弹提示**：各字段在输入弹窗里点确定即落库；校验不过由弹窗自己的校验拦住（不落库、不关弹窗，弹窗校验保留）；落库失败只弹核心层返回的错误信息（edit 三行由 `usePreferenceCommit` 内建 toast；create/import 提交失败同口径 toast）。R7 原文「名称行下方就地报红字」条款作废——不设任何行下/表单底红字。
4. **多选胶囊顺序**：删除在前、导出在后（跟随 danger 在前惯例），不再待定。
5. **core 读出口**：不新增任何读出口——开关初值直接取 `listSkills` 条目的 `enabled`（注册表方案随条目下发）；「因全局关闭」判定同样由核心层在 `effectiveSkills` 条目带标记、手机端只消费（§9.1），本方案不碰 core port。
6. **名称行占位符沿用 `ui.skills.name_placeholder`**（审查项闭合记录）：HEAD `e67187a18` 已把旧 `name_generated_hint` 键删除并换成 `name_placeholder`（「例如 weekly-report」，格式示例语义，符合 R9 占位符许可），现状代码（`SkillFormScreen.tsx:431`）与测试（`:205`）都已接它。本方案沿用现成键、不新增 `name_generated_hint`；「填好展示名后自动生成」的引导语义由行为本身承担（跟随 useEffect），不再需要文案。备案。
7. **删除 i18n 键 `ui.skills.view` / `ui.skills.menu_aria`（含 keys.ts 同步）**：mobile 移除唯一消费点后全端零生产引用（desktop 零命中已核实，§2.8）。删除动机 = 死键清理 + catalog 全集断言的硬约束——`gen-i18n-catalog.mjs` 不生成 `keys.ts`（脚本 `:138-142` 只写三个 generated-*.ts），YAML 删键后 `keys.ts` 的 `CORE_MESSAGE_KEYS` 残留键名会让 `ZH_CN: MessageCatalog<CoreMessageKey>`（全集 `Readonly<Record>` 断言，`generated-catalog.ts:8` + `api/common/i18n.ts:29`）缺属性、core typecheck 红，所以必须 YAML 与 keys.ts 同步删（§4.5 两步流程）。`check-dangling-keys.mjs` 把 keys.ts 字面量算消费、对残留不红——它是防漏网的第二道，不是删键的强制力。
8. **`ui.skills.info_saved` 键改判删除（第 2 轮表述订正）**：上一版写「桌面端仍在用」不实——grep 核实（排除生成物）全仓生产消费只有 `SkillFormScreen.tsx:306`（`submitEdit` 成功 toast，R3 删除对象），`apps/desktop/src` 零命中。R3 后全端零消费，与 view/menu_aria 同处境：按 §4.5 同一口径删除（YAML zh `:213`/en `:212` + keys.ts `:1221`）。edit 的成功反馈由行组件内建 `ui.common.field_saved` 承担，无键缺失。
9. **create/import 成功后返回上一页**：`replace('SkillDetail')` 改 `goBack()`，只退一步、不跳栈。入口共三处——管理页新建浮窗（`SkillsSettingsScreen.tsx:224`）、管理页空态按钮（`:372`）、会话面板「新建」（顶栏动作 `SkillPanelScreen.tsx:75-77` 与空态入口 `:128`）：从管理页进入回到技能列表页（新技能出现在列表里，列表聚焦 reload 自动带出）；从会话面板进入回到面板（面板 `focusSilent: true`，聚焦静默刷新带出新技能）。新建态页面底部保留「创建」按钮。选它的理由 = 新建/导入的心智终点是回到入口页就能看到新技能，进文件页是旧路径的残留。
10. **被覆盖行的徽标优先级（出处备案）**：`rowDecorations` 单徽标位下，overridden 档（neutral「被项目副本覆盖」）优先于新增的「有效」档——被项目副本覆盖的行仍显示「被项目副本覆盖」、不显示「有效」（§3.1/§4.2）。此条不是负责人原文拍板，是主代理按单徽标位现状确定的落地解释，已向负责人报备。

---

## 10. R1–R9 覆盖对照

| 需求 | 实现步骤 | 测试条目 |
|---|---|---|
| R1 | §4.2 行点击改 `openEditor`（两页签，仅有效行可点）+ 无效行不可点 + `rowDecorations` 补「有效」徽标档；§4.3 顶栏动作 1；§4.4/§2.4 文件页不动 | S1、S2、S3（徽标）、S8、F5 |
| R2 | §4.3 `syncHeader` 两按钮 + `handleDelete`（AppConfirm + deleteSkill + goBack） | F4、F6 |
| R3 | §4.3 删 save 分支/`submit`（onPress 接线替换）/胶囊条件渲染/`capsuleInset`；三行 commit 化（无等值短路）；删红字通道、失败只 toast；create/import 保留胶囊且成功返回上一页（goBack，§9.9） | F1、F2、F3、F10、F13（契约 :72-78）、F14（契约 :36-48）——契约两条改写详见 §7.3 |
| R4 | core 契约归注册表方案（§4.1 零改动）；§4.4 面板调用点签名同步 + 回滚通道修复 + desktop 适配 + 「因全局关闭」条目开关不可拨；§4.2 开关读 `item.enabled`、`toggleLoad`、trailing 换开关（无效行开关可拨） | S3–S9、面板用例（mock 改 `Result.err`、「因全局关闭」不可拨用例，§7.4） |
| R5 | §4.2 胶囊 actions 增 export（恰 1 个**有效**技能才可用），复用 `runSkillZipExport` | S10、S11 |
| R6 | §4.2 删行菜单四件套 + `SKILL_ENTRY_FILE` import；§4.5 删键；文件页零改动 | S12（删除旧用例）、F5 |
| R7 | 现状保留（§4.3 首段：nameTouched/skillName、弹窗校验、submitEdit 已传 newName）；增量 = edit 名称 commit 化（`commitSkillName({newName})` + 空串拦）、失败只 toast 无红字（§4.3 真增量二/三）、create/import 成功返回上一页（§9.9）、`name_placeholder` 占位沿用 | F7–F12；现状基线 = `:198-258` 与契约 `:65-78`（已绿） |
| R8 | §4.2 所有行级改动均标注两处（ListCard + ListRow）同步；S13 成对断言 | S1–S9 成对、S13 |
| R9 | §4.5 新增 4 键（open_files、load_switch_aria、load_switch_aria_global、valid_tag；zh+en+keys.ts）、删除 3 键（YAML+keys.ts 同步）、catalog 重建 + core typecheck + 悬空键守卫；界面无解释小字（占位符 = 现成 `name_placeholder`） | §7.6 守卫命令 |
